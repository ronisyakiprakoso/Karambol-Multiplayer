import type { ClientToServerMsg, ServerToClientMsg } from './netTypes';

export interface NetClientCallbacks {
  onWelcome: (info: Extract<ServerToClientMsg, { type: 'welcome' }>) => void;
  onRoomState: (msg: Extract<ServerToClientMsg, { type: 'room_state' }>) => void;
  onGameFrame: (msg: Extract<ServerToClientMsg, { type: 'game_frame' }>) => void;
  onAimUpdate: (msg: Extract<ServerToClientMsg, { type: 'aim_update' }>) => void;
  onError: (message: string) => void;
  onLeftRoom: () => void;
  onConnectionChange: (connected: boolean) => void;
}

export class CarromNetClient {
  private ws: WebSocket | null = null;
  private callbacks: NetClientCallbacks;
  private intentionalClose = false;
  private reconnectTimer: number | null = null;
  private queue: ClientToServerMsg[] = [];
  private lastSession: { roomCode: string; name: string; token: string } | null = null;

  constructor(callbacks: NetClientCallbacks) {
    this.callbacks = callbacks;
  }

  private getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.intentionalClose = false;
    const ws = new WebSocket(this.getWsUrl());
    this.ws = ws;

    ws.onopen = () => {
      this.callbacks.onConnectionChange(true);
      // Auto-rejoin active room after brief network blip
      if (this.lastSession) {
        this.sendImmediate({
          type: 'join_room',
          code: this.lastSession.roomCode,
          name: this.lastSession.name,
          reconnectToken: this.lastSession.token,
        });
      }
      while (this.queue.length > 0) {
        const msg = this.queue.shift()!;
        this.sendImmediate(msg);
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
          this.lastSession = {
            roomCode: msg.roomCode,
            name: this.lastSession?.name ?? 'Pemain',
            token: msg.token,
          };
          this.callbacks.onWelcome(msg);
          break;
        case 'room_state':
          this.callbacks.onRoomState(msg);
          break;
        case 'game_frame':
          this.callbacks.onGameFrame(msg);
          break;
        case 'aim_update':
          this.callbacks.onAimUpdate(msg);
          break;
        case 'error':
          this.callbacks.onError(msg.message);
          break;
        case 'left_room':
          this.lastSession = null;
          this.callbacks.onLeftRoom();
          break;
      }
    };

    ws.onclose = () => {
      this.callbacks.onConnectionChange(false);
      this.ws = null;
      if (!this.intentionalClose && this.lastSession) {
        this.reconnectTimer = window.setTimeout(() => this.connect(), 1500);
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };
  }

  public setLocalName(name: string): void {
    if (this.lastSession) {
      this.lastSession.name = name;
    } else {
      // kept until welcome arrives
    }
  }

  public clearSession(): void {
    this.lastSession = null;
  }

  private sendImmediate(msg: ClientToServerMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public send(msg: ClientToServerMsg): void {
    if (msg.type === 'create_room' || msg.type === 'join_room') {
      if (this.lastSession) {
        this.lastSession.name = msg.name;
      }
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.queue.push(msg);
      this.connect();
      return;
    }
    this.sendImmediate(msg);
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.lastSession = null;
    this.queue = [];
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
