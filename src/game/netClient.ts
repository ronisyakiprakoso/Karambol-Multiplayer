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

interface FetchResult {
  status: number;
  ok: boolean;
  redirected: boolean;
  isJson: boolean;
  contentType: string;
  data: HttpRoomResponse;
}

const HTTP_TIMEOUT_MS = 7000;
const WS_CONNECT_TIMEOUT_MS = 5500;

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

  private async fetchJson(url: string, init: RequestInit): Promise<FetchResult> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        ...init,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(init.headers || {}),
        },
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isJson = contentType.includes('application/json');
      let data: HttpRoomResponse = {};
      if (isJson) {
        try {
          data = (await res.json()) as HttpRoomResponse;
        } catch {
          data = {};
        }
      }
      return {
        status: res.status,
        ok: res.ok,
        redirected: res.redirected,
        isJson,
        contentType,
        data,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private describeHttpFailure(action: string, res: FetchResult): string {
    if (res.data.error) return res.data.error;
    if (res.redirected) {
      return `Gagal ${action}: sesi preview teralihkan. Muat ulang halaman lalu coba lagi.`;
    }
    if (!res.isJson) {
      return `Gagal ${action}: server tidak merespons JSON (HTTP ${res.status}).`;
    }
    return `Gagal ${action} (HTTP ${res.status}). Coba lagi.`;
  }

  private enterRoomViaWs(
    msg: Extract<ClientToServerMsg, { type: 'create_room' | 'join_room' }>,
    name: string
  ): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      if (this.ws) {
        try {
          this.ws.close();
        } catch {
          // ignore
        }
        this.ws = null;
        this.wsOpen = false;
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(this.getWsUrl());
      } catch {
        resolve({ ok: false, error: 'Koneksi WebSocket tidak tersedia.' });
        return;
      }

      let settled = false;
      let pendingWelcome: Extract<ServerToClientMsg, { type: 'welcome' }> | null = null;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        resolve({ ok: false, error: 'Koneksi WebSocket timeout.' });
      }, WS_CONNECT_TIMEOUT_MS);

      const finish = (result: { ok: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      this.ws = ws;
      this.intentionalClose = false;

      ws.onopen = () => {
        this.wsOpen = true;
        this.wsReconnectAttempts = 0;
        this.stopPolling();
        this.notifyConnection();
        ws.send(JSON.stringify(msg));
      };

      ws.onmessage = (event) => {
        let incoming: ServerToClientMsg;
        try {
          incoming = JSON.parse(String(event.data)) as ServerToClientMsg;
        } catch {
          return;
        }
        if (incoming.type === 'welcome') {
          pendingWelcome = incoming;
          this.session = {
            roomCode: incoming.roomCode,
            name,
            token: incoming.token,
            slotId: incoming.slotId,
            status: 'LOBBY',
          };
          this.callbacks.onWelcome(incoming);
          return;
        }
        if (incoming.type === 'room_state') {
          if (this.session) {
            this.session.status = incoming.room.status;
          }
          this.callbacks.onRoomState(incoming);
          if (!settled && pendingWelcome) {
            // Re-bind normal message handler after initial entry succeeds
            this.attachActiveSocketHandlers(ws);
            finish({ ok: true });
          }
          return;
        }
        if (incoming.type === 'game_frame') {
          if (this.session) {
            this.session.status = incoming.frame.status;
          }
          this.callbacks.onGameFrame(incoming);
          return;
        }
        if (incoming.type === 'error') {
          if (!settled) {
            try {
              ws.close();
            } catch {
              // ignore
            }
            finish({ ok: false, error: incoming.message });
          } else {
            this.callbacks.onError(incoming.message);
          }
        }
      };

      ws.onerror = () => {
        // handled in onclose
      };

      ws.onclose = () => {
        this.wsOpen = false;
        if (this.ws === ws) this.ws = null;
        this.notifyConnection();
        if (!settled) {
          finish({ ok: false, error: 'Koneksi WebSocket ditutup oleh server.' });
        }
      };
    });
  }

  public async createRoom(opts: {
    name: string;
    playerCount: number;
    mode: CarromMode;
    difficulty: BotDifficulty;
  }): Promise<boolean> {
    this.intentionalClose = false;
    let httpFailure = 'Tidak dapat terhubung ke server.';

    try {
      const res = await this.fetchJson('/api/rooms', {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      if (
        res.ok &&
        res.isJson &&
        res.data.roomCode &&
        res.data.token &&
        res.data.room &&
        typeof res.data.slotId === 'number'
      ) {
        this.applyHttpEnterRoom(res.data, opts.name);
        return true;
      }
      // Real server-side error (e.g. server full) — show directly without retrying WS
      if (res.isJson && res.data.error && res.status >= 400 && res.status !== 404 && res.status !== 405) {
        this.callbacks.onError(res.data.error);
        return false;
      }
      httpFailure = this.describeHttpFailure('membuat room', res);
    } catch {
      httpFailure = 'Gagal menghubungi server via HTTP.';
    }

    // Automatic fallback to direct WebSocket create_room if HTTP endpoint fails or is redirected
    const wsRes = await this.enterRoomViaWs(
      {
        type: 'create_room',
        name: opts.name,
        playerCount: opts.playerCount,
        mode: opts.mode,
        difficulty: opts.difficulty,
      },
      opts.name
    );
    if (wsRes.ok) {
      return true;
    }

    this.callbacks.onError(
      `${httpFailure}${wsRes.error ? ` (${wsRes.error})` : ''}`
    );
    return false;
  }

  public async joinRoom(code: string, name: string): Promise<boolean> {
    this.intentionalClose = false;
    const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (cleanCode.length < 4) {
      this.callbacks.onError('Kode room tidak valid.');
      return false;
    }

    let httpFailure = 'Tidak dapat terhubung ke server.';
    try {
      const res = await this.fetchJson('/api/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ code: cleanCode, name }),
      });
      if (
        res.ok &&
        res.isJson &&
        res.data.roomCode &&
        res.data.token &&
        res.data.room &&
        typeof res.data.slotId === 'number'
      ) {
        this.applyHttpEnterRoom(res.data, name);
        return true;
      }
      if (res.isJson && res.data.error && res.status >= 400 && res.status !== 405) {
        this.callbacks.onError(res.data.error);
        return false;
      }
      httpFailure = this.describeHttpFailure('bergabung ke room', res);
    } catch {
      httpFailure = 'Gagal menghubungi server via HTTP.';
    }

    const wsRes = await this.enterRoomViaWs(
      {
        type: 'join_room',
        code: cleanCode,
        name,
      },
      name
    );
    if (wsRes.ok) {
      return true;
    }

    this.callbacks.onError(
      wsRes.error && !wsRes.error.includes('WebSocket')
        ? wsRes.error
        : `${httpFailure}${wsRes.error ? ` (${wsRes.error})` : ''}`
    );
    return false;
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

  private attachActiveSocketHandlers(ws: WebSocket): void {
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
      if (this.ws === ws) this.ws = null;
      this.notifyConnection();
      if (!this.intentionalClose && this.session) {
        this.ensurePollingActive();
        this.wsReconnectAttempts += 1;
        if (this.wsReconnectAttempts <= 4) {
          const delay = 2000 * this.wsReconnectAttempts;
          this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
        }
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };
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

    this.attachActiveSocketHandlers(ws);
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
      const res = await this.fetchJson(
        `/api/rooms/${encodeURIComponent(active.roomCode)}/state`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${active.token}` },
        }
      );
      if (!this.session || this.session.token !== active.token || this.wsOpen) return;
      if (res.status === 404 && res.isJson && res.data.kicked) {
        this.clearSessionInternal();
        this.callbacks.onError(res.data.error || 'Anda keluar dari room.');
        this.callbacks.onLeftRoom();
        return;
      }
      if (res.ok && res.isJson && res.data.room) {
        this.httpConnected = true;
        this.session.status = res.data.room.status;
        this.notifyConnection();
        this.callbacks.onRoomState({ type: 'room_state', room: res.data.room });
        if (res.data.frame) {
          this.callbacks.onGameFrame({ type: 'game_frame', frame: res.data.frame });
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
    if (msg.type === 'aim_update') return;
    try {
      const res = await this.fetchJson(
        `/api/rooms/${encodeURIComponent(active.roomCode)}/action`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${active.token}` },
          body: JSON.stringify(msg),
        }
      );
      if (!res.ok || !res.isJson) {
        this.callbacks.onError(res.data.error || 'Gagal menjalankan aksi.');
        return;
      }
      if (res.data.left) {
        this.clearSessionInternal();
        this.callbacks.onLeftRoom();
        return;
      }
      if (res.data.room && this.session && this.session.token === active.token) {
        this.session.status = res.data.room.status;
        this.callbacks.onRoomState({ type: 'room_state', room: res.data.room });
      }
      if (res.data.frame && this.session && this.session.token === active.token) {
        this.callbacks.onGameFrame({ type: 'game_frame', frame: res.data.frame });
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
