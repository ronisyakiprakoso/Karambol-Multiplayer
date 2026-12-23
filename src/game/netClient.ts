import type {
  ClientToServerMsg,
  NetGameFrame,
  RoomLobbyState,
  RoomStatus,
  ServerToClientMsg,
} from './netTypes';
import type { BotDifficulty, CarromMode } from './types';

export interface NetClientCallbacks {
  onWelcome: (info: Extract<ServerToClientMsg, { type: 'welcome' }>) => void;
  onRoomState: (msg: Extract<ServerToClientMsg, { type: 'room_state' }>) => void;
  onGameFrame: (msg: Extract<ServerToClientMsg, { type: 'game_frame' }>) => void;
  onAimUpdate: (msg: Extract<ServerToClientMsg, { type: 'aim_update' }>) => void;
  onError: (message: string) => void;
  onLeftRoom: () => void;
  onConnectionChange: (connected: boolean) => void;
}

interface SessionState {
  roomCode: string;
  name: string;
  token: string;
  slotId: number;
  status: RoomStatus;
}

interface HttpRoomResponse {
  ok?: boolean;
  clientId?: string;
  roomCode?: string;
  slotId?: number;
  token?: string;
  isHost?: boolean;
  room?: RoomLobbyState;
  frame?: NetGameFrame | null;
  error?: string;
  left?: boolean;
  kicked?: boolean;
}

const HTTP_TIMEOUT_MS = 8000;

export class CarromNetClient {
  private ws: WebSocket | null = null;
  private wsOpen = false;
  private callbacks: NetClientCallbacks;
  private intentionalClose = false;
  private reconnectTimer: number | null = null;
  private pollTimer: number | null = null;
  private pollInFlight = false;
  private httpConnected = false;
  private session: SessionState | null = null;
  private wsReconnectAttempts = 0;

  constructor(callbacks: NetClientCallbacks) {
    this.callbacks = callbacks;
  }

  private getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }

  private notifyConnection(): void {
    this.callbacks.onConnectionChange(this.wsOpen || this.httpConnected);
  }

  private async fetchJson(url: string, init: RequestInit): Promise<{ status: number; data: HttpRoomResponse }> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(init.headers || {}),
        },
      });
      let data: HttpRoomResponse = {};
      try {
        data = (await res.json()) as HttpRoomResponse;
      } catch {
        data = {};
      }
      return { status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  public async createRoom(opts: {
    name: string;
    playerCount: number;
    mode: CarromMode;
    difficulty: BotDifficulty;
  }): Promise<boolean> {
    this.intentionalClose = false;
    try {
      const { status, data } = await this.fetchJson('/api/rooms', {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      if (status >= 400 || !data.roomCode || !data.token || !data.room || typeof data.slotId !== 'number') {
        this.callbacks.onError(data.error || 'Gagal membuat room. Coba lagi.');
        return false;
      }
      this.applyHttpEnterRoom(data, opts.name);
      return true;
    } catch {
      this.callbacks.onError('Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.');
      return false;
    }
  }

  public async joinRoom(code: string, name: string): Promise<boolean> {
    this.intentionalClose = false;
    const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (cleanCode.length < 4) {
      this.callbacks.onError('Kode room tidak valid.');
      return false;
    }
    try {
      const { status, data } = await this.fetchJson('/api/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ code: cleanCode, name }),
      });
      if (status >= 400 || !data.roomCode || !data.token || !data.room || typeof data.slotId !== 'number') {
        this.callbacks.onError(data.error || 'Gagal bergabung ke room.');
        return false;
      }
      this.applyHttpEnterRoom(data, name);
      return true;
    } catch {
      this.callbacks.onError('Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.');
      return false;
    }
  }

  private applyHttpEnterRoom(data: HttpRoomResponse, name: string): void {
    const room = data.room!;
    this.session = {
      roomCode: data.roomCode!,
      name,
      token: data.token!,
      slotId: data.slotId!,
      status: room.status,
    };
    this.httpConnected = true;
    this.wsReconnectAttempts = 0;

    // Emit welcome BEFORE room_state so mySlotId is always ready when RoomLobby renders
    this.callbacks.onWelcome({
      type: 'welcome',
      clientId: data.clientId || '',
      roomCode: data.roomCode!,
      slotId: data.slotId!,
      token: data.token!,
      isHost: Boolean(data.isHost),
    });
    this.callbacks.onRoomState({ type: 'room_state', room });
    if (data.frame) {
      this.callbacks.onGameFrame({ type: 'game_frame', frame: data.frame });
    }
    this.notifyConnection();

    // Start polling fallback immediately and try upgrading to WebSocket in parallel
    this.schedulePoll(600);
    this.connect();
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (!this.session) return;
    this.intentionalClose = false;

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.getWsUrl());
    } catch {
      this.ensurePollingActive();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.wsOpen = true;
      this.wsReconnectAttempts = 0;
      this.stopPolling();
      this.notifyConnection();
      if (this.session) {
        this.sendImmediate({
          type: 'join_room',
          code: this.session.roomCode,
          name: this.session.name,
          reconnectToken: this.session.token,
        });
      }
    };

    ws.onmessage = (event) => {
      let msg: ServerToClientMsg;
      try {
        msg = JSON.parse(String(event.data)) as ServerToClientMsg;
      } catch {
        return;
      }
      switch (msg.type) {
        case 'welcome':
          if (this.session) {
            this.session.roomCode = msg.roomCode;
            this.session.token = msg.token;
            this.session.slotId = msg.slotId;
          } else {
            this.session = {
              roomCode: msg.roomCode,
              name: 'Pemain',
              token: msg.token,
              slotId: msg.slotId,
              status: 'LOBBY',
            };
          }
          this.callbacks.onWelcome(msg);
          break;
        case 'room_state':
          if (this.session) {
            this.session.status = msg.room.status;
          }
          this.callbacks.onRoomState(msg);
          break;
        case 'game_frame':
          if (this.session) {
            this.session.status = msg.frame.status;
          }
          this.callbacks.onGameFrame(msg);
          break;
        case 'aim_update':
          this.callbacks.onAimUpdate(msg);
          break;
        case 'error':
          this.callbacks.onError(msg.message);
          break;
        case 'left_room':
          this.clearSessionInternal();
          this.callbacks.onLeftRoom();
          break;
      }
    };

    ws.onclose = () => {
      this.wsOpen = false;
      this.ws = null;
      this.notifyConnection();
      if (!this.intentionalClose && this.session) {
        this.ensurePollingActive();
        // Back off gently so blocked WS proxies don't spam console or CPU
        this.wsReconnectAttempts += 1;
        if (this.wsReconnectAttempts <= 4) {
          const delay = 2000 * this.wsReconnectAttempts;
          this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
        }
      }
    };

    ws.onerror = () => {
      // onclose immediately follows and switches cleanly to HTTP polling
    };
  }

  private ensurePollingActive(): void {
    if (this.pollTimer !== null || !this.session || this.wsOpen) return;
    const delay = this.session.status === 'PLAYING' ? 120 : 900;
    this.schedulePoll(delay);
  }

  private schedulePoll(delayMs: number): void {
    this.stopPolling();
    if (!this.session || this.intentionalClose) return;
    this.pollTimer = window.setTimeout(() => {
      void this.runPoll();
    }, delayMs);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async runPoll(): Promise<void> {
    if (!this.session || this.wsOpen || this.intentionalClose || this.pollInFlight) return;
    const active = this.session;
    this.pollInFlight = true;
    try {
      const { status, data } = await this.fetchJson(
        `/api/rooms/${encodeURIComponent(active.roomCode)}/state`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${active.token}` },
        }
      );
      if (!this.session || this.session.token !== active.token || this.wsOpen) return;
      if (status === 404 && data.kicked) {
        this.clearSessionInternal();
        this.callbacks.onError(data.error || 'Anda keluar dari room.');
        this.callbacks.onLeftRoom();
        return;
      }
      if (status < 400 && data.room) {
        this.httpConnected = true;
        this.session.status = data.room.status;
        this.notifyConnection();
        this.callbacks.onRoomState({ type: 'room_state', room: data.room });
        if (data.frame) {
          this.callbacks.onGameFrame({ type: 'game_frame', frame: data.frame });
        }
      }
    } catch {
      this.httpConnected = false;
      this.notifyConnection();
    } finally {
      this.pollInFlight = false;
      if (this.session && !this.wsOpen && !this.intentionalClose) {
        this.schedulePoll(this.session.status === 'PLAYING' ? 120 : 900);
      }
    }
  }

  private async sendViaHttp(msg: ClientToServerMsg): Promise<void> {
    const active = this.session;
    if (!active) return;
    // Skip high-frequency aim previews on HTTP fallback to keep requests light
    if (msg.type === 'aim_update') return;
    try {
      const { status, data } = await this.fetchJson(
        `/api/rooms/${encodeURIComponent(active.roomCode)}/action`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${active.token}` },
          body: JSON.stringify(msg),
        }
      );
      if (status >= 400) {
        this.callbacks.onError(data.error || 'Gagal menjalankan aksi.');
        return;
      }
      if (data.left) {
        this.clearSessionInternal();
        this.callbacks.onLeftRoom();
        return;
      }
      if (data.room && this.session && this.session.token === active.token) {
        this.session.status = data.room.status;
        this.callbacks.onRoomState({ type: 'room_state', room: data.room });
      }
      if (data.frame && this.session && this.session.token === active.token) {
        this.callbacks.onGameFrame({ type: 'game_frame', frame: data.frame });
      }
    } catch {
      this.callbacks.onError('Koneksi ke room terputus sementara.');
    }
  }

  private sendImmediate(msg: ClientToServerMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public send(msg: ClientToServerMsg): void {
    if (msg.type === 'create_room') {
      void this.createRoom({
        name: msg.name,
        playerCount: msg.playerCount,
        mode: msg.mode,
        difficulty: msg.difficulty,
      });
      return;
    }
    if (msg.type === 'join_room') {
      void this.joinRoom(msg.code, msg.name);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendImmediate(msg);
      if (msg.type === 'leave_room') {
        this.clearSessionInternal();
      }
      return;
    }
    void this.sendViaHttp(msg);
  }

  public clearSession(): void {
    this.clearSessionInternal();
  }

  private clearSessionInternal(): void {
    this.session = null;
    this.httpConnected = false;
    this.stopPolling();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.notifyConnection();
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.clearSessionInternal();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.wsOpen = false;
  }
}
