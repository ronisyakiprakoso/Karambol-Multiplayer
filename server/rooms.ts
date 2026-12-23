import crypto from 'node:crypto';
import type WebSocket from 'ws';
import type {
  ClientToServerMsg,
  NetCoinState,
  NetGameEvent,
  NetGameFrame,
  RoomLobbyState,
  RoomMemberView,
  RoomStatus,
  ServerToClientMsg,
} from '../src/game/netTypes.ts';
import {
  BASE_PLAYER_SLOTS,
  COIN_POINTS,
  getClassicTeam,
  getSeatForPlayer,
  getTurnOrder,
  type BotDifficulty,
  type CarromMode,
  type CoinKind,
  type SeatSide,
} from '../src/game/types.ts';

const BOARD_HALF = 1.0;
const COIN_RADIUS = 0.052;
const STRIKER_RADIUS = 0.068;
const POCKET_RADIUS = 0.088;
const POCKET_INSET = 0.082;
const BASELINE_OFFSET = 0.725;
const BASELINE_HALF = 0.56;
const MAX_POWER_SPEED = 3.55;
const SUBSTEPS = 5;
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 200;

const POCKETS = [
  { x: -BOARD_HALF + POCKET_INSET, y: -BOARD_HALF + POCKET_INSET },
  { x: BOARD_HALF - POCKET_INSET, y: -BOARD_HALF + POCKET_INSET },
  { x: -BOARD_HALF + POCKET_INSET, y: BOARD_HALF - POCKET_INSET },
  { x: BOARD_HALF - POCKET_INSET, y: BOARD_HALF - POCKET_INSET },
];

interface ServerSlot {
  slotId: number;
  label: string;
  name: string;
  color: string;
  darkColor: string;
  seat: SeatSide;
  isBot: boolean;
  connected: boolean;
  clientId: string | null;
  token: string | null;
  score: number;
  coinsPocketed: number;
  queenPocketed: boolean;
  fouls: number;
  assignedColor: 'white' | 'black' | 'any';
  teamIndex: number | null;
}

interface SimCoin extends NetCoinState {
  radius: number;
  mass: number;
}

interface BotPlan {
  targetBaselinePos: number;
  aimAngle: number;
  power: number;
}

interface RoomInstance {
  code: string;
  status: RoomStatus;
  mode: CarromMode;
  playerCount: number;
  difficulty: BotDifficulty;
  hostSlotId: number;
  slots: (ServerSlot | null)[];
  createdAt: number;
  lastActivityAt: number;

  // Game simulation
  turnOrder: number[];
  turnCursor: number;
  turnPhase: 'aiming' | 'bot_thinking' | 'moving' | 'settling';
  turnNumber: number;
  settleTimer: number;
  coins: SimCoin[];
  striker: SimCoin;
  strikerPos: number;
  strikerOverlapping: boolean;
  aimAngle: number;
  pullPower: number;
  showAimPreview: boolean;
  pocketedThisTurn: CoinKind[];
  strikerFoulThisTurn: boolean;
  queenHolderId: number | null;
  queenPendingCover: boolean;
  lastEvent: string | null;
  lastEventTone: 'neutral' | 'good' | 'queen' | 'foul';
  winnerIds: number[];
  winningTeam: 'white' | 'black' | null;
  pendingEvents: NetGameEvent[];

  // Bot anim
  botStage: 'plan' | 'slide' | 'pull';
  botPlan: BotPlan | null;
  botStageTimer: number;
  botStartPos: number;
}

interface ClientConn {
  id: string;
  ws: WebSocket | null;
  roomCode: string | null;
  slotId: number | null;
  msgCount: number;
  windowStart: number;
  lastSeenAt: number;
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Pemain';
  const cleaned = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16);
  return cleaned.length > 0 ? cleaned : 'Pemain';
}

function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

function generateRoomCode(existing: Map<string, RoomInstance>): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    const bytes = crypto.randomBytes(5);
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CHARS[bytes[i] % ROOM_CHARS.length];
    }
    if (!existing.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
}

function createSimStriker(): SimCoin {
  return {
    id: 999,
    kind: 'striker',
    x: 0,
    y: BASELINE_OFFSET,
    vx: 0,
    vy: 0,
    radius: STRIKER_RADIUS,
    mass: 1.72,
    pocketed: false,
    sinking: false,
    sinkTargetX: 0,
    sinkTargetY: 0,
    sinkProgress: 0,
  };
}

function rackSimCoins(): SimCoin[] {
  const coins: SimCoin[] = [];
  let id = 1;
  coins.push({
    id: id++,
    kind: 'queen',
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: COIN_RADIUS,
    mass: 1,
    pocketed: false,
    sinking: false,
    sinkTargetX: 0,
    sinkTargetY: 0,
    sinkProgress: 0,
  });

  const r1 = COIN_RADIUS * 2.08;
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    coins.push({
      id: id++,
      kind: i % 2 === 0 ? 'white' : 'black',
      x: Math.cos(a) * r1,
      y: Math.sin(a) * r1,
      vx: 0,
      vy: 0,
      radius: COIN_RADIUS,
      mass: 1,
      pocketed: false,
      sinking: false,
      sinkTargetX: 0,
      sinkTargetY: 0,
      sinkProgress: 0,
    });
  }

  const r2 = COIN_RADIUS * 4.05;
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const isCorner = i % 2 === 0;
    const rad = isCorner ? r2 : COIN_RADIUS * 3.55;
    coins.push({
      id: id++,
      kind: isCorner ? 'white' : 'black',
      x: Math.cos(a) * rad,
      y: Math.sin(a) * rad,
      vx: 0,
      vy: 0,
      radius: COIN_RADIUS,
      mass: 1,
      pocketed: false,
      sinking: false,
      sinkTargetX: 0,
      sinkTargetY: 0,
      sinkProgress: 0,
    });
  }
  return coins;
}

export class CarromRoomManager {
  private rooms = new Map<string, RoomInstance>();
  private clients = new Map<string, ClientConn>();
  private tickTimer: NodeJS.Timeout | null = null;
  private lastTickMs = Date.now();
  private broadcastAccum = 0;
  private cleanupAccum = 0;

  constructor() {
    this.lastTickMs = Date.now();
    // 30Hz authoritative room simulation loop (only active rooms simulate!)
    this.tickTimer = setInterval(() => this.tick(), 33);
  }

  public destroy(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public attachSocket(ws: WebSocket): string {
    const clientId = crypto.randomBytes(10).toString('hex');
    const conn: ClientConn = {
      id: clientId,
      ws,
      roomCode: null,
      slotId: null,
      msgCount: 0,
      windowStart: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.clients.set(clientId, conn);

    ws.on('message', (data) => {
      conn.lastSeenAt = Date.now();
      this.handleRawMessage(conn, data.toString('utf8'));
    });
    ws.on('close', () => {
      this.handleDisconnect(conn);
    });
    ws.on('error', () => {
      this.handleDisconnect(conn);
    });

    return clientId;
  }

  private getOrCreateHttpConn(slot: ServerSlot): ClientConn {
    if (slot.clientId) {
      const existing = this.clients.get(slot.clientId);
      if (existing) {
        existing.lastSeenAt = Date.now();
        return existing;
      }
    }
    const clientId = crypto.randomBytes(10).toString('hex');
    const conn: ClientConn = {
      id: clientId,
      ws: null,
      roomCode: null,
      slotId: slot.slotId,
      msgCount: 0,
      windowStart: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.clients.set(clientId, conn);
    slot.clientId = clientId;
    slot.connected = true;
    return conn;
  }

  private findRoomAndSlotByToken(codeRaw: unknown, tokenRaw: unknown): { room: RoomInstance; slot: ServerSlot } | null {
    const code = sanitizeRoomCode(codeRaw);
    if (!code || typeof tokenRaw !== 'string' || tokenRaw.length < 16) return null;
    const room = this.rooms.get(code);
    if (!room) return null;
    const slot = room.slots.find((s) => s && !s.isBot && s.token === tokenRaw);
    if (!slot) return null;
    return { room, slot };
  }

  public createRoomHttp(input: {
    name?: unknown;
    playerCount?: unknown;
    mode?: unknown;
    difficulty?: unknown;
  }):
    | {
        ok: true;
        clientId: string;
        roomCode: string;
        slotId: number;
        token: string;
        isHost: boolean;
        room: RoomLobbyState;
      }
    | { ok: false; status: number; message: string } {
    if (this.rooms.size >= MAX_ROOMS) {
      return { ok: false, status: 503, message: 'Server sedang penuh. Coba lagi sebentar.' };
    }
    const clientId = crypto.randomBytes(10).toString('hex');
    const conn: ClientConn = {
      id: clientId,
      ws: null,
      roomCode: null,
      slotId: null,
      msgCount: 0,
      windowStart: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.clients.set(clientId, conn);

    const playerCount =
      typeof input.playerCount === 'number' && input.playerCount >= 2 && input.playerCount <= 4
        ? Math.floor(input.playerCount)
        : 2;
    const mode: CarromMode = input.mode === 'classic' && playerCount !== 3 ? 'classic' : 'points';
    const difficulty: BotDifficulty =
      input.difficulty === 'easy' || input.difficulty === 'hard' ? input.difficulty : 'medium';

    const room = this.createRoomInternal(conn, {
      name: sanitizeName(input.name),
      playerCount,
      mode,
      difficulty,
    });
    const hostSlot = room.slots[0]!;
    return {
      ok: true,
      clientId: conn.id,
      roomCode: room.code,
      slotId: 0,
      token: hostSlot.token!,
      isHost: true,
      room: this.buildLobbyState(room),
    };
  }

  public joinRoomHttp(input: {
    code?: unknown;
    name?: unknown;
    reconnectToken?: unknown;
  }):
    | {
        ok: true;
        clientId: string;
        roomCode: string;
        slotId: number;
        token: string;
        isHost: boolean;
        room: RoomLobbyState;
        frame: NetGameFrame | null;
      }
    | { ok: false; status: number; message: string } {
    const code = sanitizeRoomCode(input.code);
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, status: 404, message: `Room ${code || '(kosong)'} tidak ditemukan.` };
    }
    room.lastActivityAt = Date.now();
    const safeName = sanitizeName(input.name);

    if (typeof input.reconnectToken === 'string' && input.reconnectToken.length >= 16) {
      const existing = room.slots.find((s) => s && s.token === input.reconnectToken && !s.isBot);
      if (existing) {
        const conn = this.getOrCreateHttpConn(existing);
        conn.roomCode = code;
        conn.slotId = existing.slotId;
        existing.connected = true;
        existing.name = safeName;
        const roomState = this.buildLobbyState(room);
        this.broadcastToRoom(room, { type: 'room_state', room: roomState });
        return {
          ok: true,
          clientId: conn.id,
          roomCode: code,
          slotId: existing.slotId,
          token: existing.token!,
          isHost: existing.slotId === room.hostSlotId,
          room: roomState,
          frame: room.status !== 'LOBBY' ? this.buildGameFrame(room, false) : null,
        };
      }
    }

    if (room.status !== 'LOBBY') {
      return { ok: false, status: 409, message: 'Permainan di room ini sudah dimulai.' };
    }
    const emptyIdx = room.slots.findIndex((s) => s === null);
    if (emptyIdx === -1) {
      return { ok: false, status: 409, message: 'Room sudah penuh.' };
    }

    const clientId = crypto.randomBytes(10).toString('hex');
    const conn: ClientConn = {
      id: clientId,
      ws: null,
      roomCode: code,
      slotId: emptyIdx,
      msgCount: 0,
      windowStart: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.clients.set(clientId, conn);
    const token = crypto.randomBytes(16).toString('hex');
    const newSlot = this.createSlot(room, emptyIdx, safeName, false, conn.id, token);
    room.slots[emptyIdx] = newSlot;

    const roomState = this.buildLobbyState(room);
    this.broadcastToRoom(room, { type: 'room_state', room: roomState });
    return {
      ok: true,
      clientId: conn.id,
      roomCode: code,
      slotId: emptyIdx,
      token,
      isHost: emptyIdx === room.hostSlotId,
      room: roomState,
      frame: null,
    };
  }

  public getRoomStateHttp(
    codeRaw: string,
    tokenRaw: string
  ):
    | { ok: true; room: RoomLobbyState; frame: NetGameFrame | null; kicked?: false }
    | { ok: false; status: number; message: string; kicked?: boolean } {
    const found = this.findRoomAndSlotByToken(codeRaw, tokenRaw);
    if (!found) {
      return { ok: false, status: 404, message: 'Sesi room tidak ditemukan atau berakhir.', kicked: true };
    }
    const { room, slot } = found;
    const conn = this.getOrCreateHttpConn(slot);
    conn.roomCode = room.code;
    conn.slotId = slot.slotId;
    room.lastActivityAt = Date.now();
    return {
      ok: true,
      room: this.buildLobbyState(room),
      frame: room.status !== 'LOBBY' ? this.buildGameFrame(room, false) : null,
    };
  }

  public handleActionHttp(
    codeRaw: string,
    tokenRaw: string,
    msg: ClientToServerMsg
  ): { ok: true; room?: RoomLobbyState; frame?: NetGameFrame | null; left?: boolean } | { ok: false; status: number; message: string } {
    const found = this.findRoomAndSlotByToken(codeRaw, tokenRaw);
    if (!found) {
      return { ok: false, status: 404, message: 'Sesi room tidak ditemukan atau berakhir.' };
    }
    const { room, slot } = found;
    const conn = this.getOrCreateHttpConn(slot);
    conn.roomCode = room.code;
    conn.slotId = slot.slotId;
    room.lastActivityAt = Date.now();

    const prevStatus = room.status;
    if (msg.type === 'leave_room') {
      this.handleLeaveRoom(conn);
      return { ok: true, left: true };
    }

    if (
      (msg.type === 'update_settings' ||
        msg.type === 'toggle_slot_bot' ||
        msg.type === 'kick_slot' ||
        msg.type === 'start_game' ||
        msg.type === 'rematch' ||
        msg.type === 'return_lobby') &&
      slot.slotId !== room.hostSlotId
    ) {
      return { ok: false, status: 403, message: 'Hanya Room Master yang dapat mengatur ini.' };
    }

    this.dispatchMessage(conn, msg);

    const stillExists = this.rooms.has(room.code);
    if (!stillExists) {
      return { ok: true, left: true };
    }
    return {
      ok: true,
      room: this.buildLobbyState(room),
      frame: room.status !== 'LOBBY' || prevStatus !== 'LOBBY' ? this.buildGameFrame(room, false) : null,
    };
  }

  private send(ws: WebSocket | null, msg: ServerToClientMsg): void {
    if (ws && ws.readyState === 1 /* WebSocket.OPEN */) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcastToRoom(room: RoomInstance, msg: ServerToClientMsg, excludeClientId?: string): void {
    const payload = JSON.stringify(msg);
    for (const slot of room.slots) {
      if (!slot || !slot.clientId || !slot.connected) continue;
      if (excludeClientId && slot.clientId === excludeClientId) continue;
      const conn = this.clients.get(slot.clientId);
      if (conn && conn.ws && conn.ws.readyState === 1) {
        conn.ws.send(payload);
      }
    }
  }

  private buildSlotView(room: RoomInstance, slot: ServerSlot): RoomMemberView {
    return {
      slotId: slot.slotId,
      label: slot.label,
      name: slot.name,
      color: slot.color,
      darkColor: slot.darkColor,
      seat: slot.seat,
      isHost: slot.slotId === room.hostSlotId,
      isBot: slot.isBot,
      connected: slot.connected,
      score: slot.score,
      coinsPocketed: slot.coinsPocketed,
      queenPocketed: slot.queenPocketed,
      fouls: slot.fouls,
      assignedColor: slot.assignedColor,
      teamIndex: slot.teamIndex,
    };
  }

  private buildLobbyState(room: RoomInstance): RoomLobbyState {
    return {
      code: room.code,
      status: room.status,
      mode: room.mode,
      playerCount: room.playerCount,
      difficulty: room.difficulty,
      hostSlotId: room.hostSlotId,
      slots: room.slots.map((s) => (s ? this.buildSlotView(room, s) : null)),
    };
  }

  private buildGameFrame(room: RoomInstance, includeEvents: boolean): NetGameFrame {
    const events = includeEvents ? [...room.pendingEvents] : [];
    if (includeEvents) room.pendingEvents = [];

    return {
      code: room.code,
      status: room.status,
      mode: room.mode,
      playerCount: room.playerCount,
      difficulty: room.difficulty,
      currentTurnId: room.turnOrder[room.turnCursor] ?? 0,
      turnPhase: room.turnPhase,
      strikerPos: room.strikerPos,
      strikerOverlapping: room.strikerOverlapping,
      aimAngle: room.aimAngle,
      pullPower: room.pullPower,
      showAimPreview: room.showAimPreview,
      whiteLeft: room.coins.filter((c) => !c.pocketed && c.kind === 'white').length,
      blackLeft: room.coins.filter((c) => !c.pocketed && c.kind === 'black').length,
      queenLeft: room.coins.some((c) => !c.pocketed && c.kind === 'queen') ? 1 : 0,
      queenHolderId: room.queenHolderId,
      lastEvent: room.lastEvent,
      lastEventTone: room.lastEventTone,
      turnNumber: room.turnNumber,
      winnerIds: room.winnerIds,
      winningTeam: room.winningTeam,
      coins: room.coins.map((c) => ({
        id: c.id,
        kind: c.kind,
        x: c.x,
        y: c.y,
        vx: c.vx,
        vy: c.vy,
        pocketed: c.pocketed,
        sinking: c.sinking,
        sinkTargetX: c.sinkTargetX,
        sinkTargetY: c.sinkTargetY,
        sinkProgress: c.sinkProgress,
      })),
      striker: {
        id: room.striker.id,
        kind: room.striker.kind,
        x: room.striker.x,
        y: room.striker.y,
        vx: room.striker.vx,
        vy: room.striker.vy,
        pocketed: room.striker.pocketed,
        sinking: room.striker.sinking,
        sinkTargetX: room.striker.sinkTargetX,
        sinkTargetY: room.striker.sinkTargetY,
        sinkProgress: room.striker.sinkProgress,
      },
      players: room.slots
        .filter((s): s is ServerSlot => s !== null)
        .map((s) => this.buildSlotView(room, s)),
      events,
    };
  }

  private createSlot(
    room: RoomInstance,
    slotId: number,
    name: string,
    isBot: boolean,
    clientId: string | null,
    token: string | null
  ): ServerSlot {
    const base = BASE_PLAYER_SLOTS[slotId];
    const team = getClassicTeam(slotId, room.playerCount);
    const isClassic = room.mode === 'classic';
    return {
      slotId,
      label: base.label,
      name,
      color: base.color,
      darkColor: base.darkColor,
      seat: getSeatForPlayer(slotId, room.playerCount),
      isBot,
      connected: isBot ? true : clientId !== null,
      clientId,
      token,
      score: 0,
      coinsPocketed: 0,
      queenPocketed: false,
      fouls: 0,
      assignedColor: isClassic ? team : 'any',
      teamIndex: isClassic ? (team === 'white' ? 0 : 1) : null,
    };
  }

  private syncSlotMetadata(room: RoomInstance): void {
    const isClassic = room.mode === 'classic';
    for (let i = 0; i < room.playerCount; i++) {
      const s = room.slots[i];
      if (!s) continue;
      s.seat = getSeatForPlayer(i, room.playerCount);
      const team = getClassicTeam(i, room.playerCount);
      s.assignedColor = isClassic ? team : 'any';
      s.teamIndex = isClassic ? (team === 'white' ? 0 : 1) : null;
    }
  }

  private handleRawMessage(conn: ClientConn, raw: string): void {
    // Simple flood guard (max 80 messages / second per socket)
    const now = Date.now();
    if (now - conn.windowStart > 1000) {
      conn.windowStart = now;
      conn.msgCount = 0;
    }
    conn.msgCount += 1;
    if (conn.msgCount > 80) return;

    let msg: ClientToServerMsg;
    try {
      msg = JSON.parse(raw) as ClientToServerMsg;
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    this.dispatchMessage(conn, msg);
  }

  private dispatchMessage(conn: ClientConn, msg: ClientToServerMsg): void {
    switch (msg.type) {
      case 'create_room':
        this.handleCreateRoom(conn, msg);
        break;
      case 'join_room':
        this.handleJoinRoom(conn, msg);
        break;
      case 'leave_room':
        this.handleLeaveRoom(conn);
        break;
      case 'update_settings':
        this.handleUpdateSettings(conn, msg);
        break;
      case 'toggle_slot_bot':
        this.handleToggleSlotBot(conn, msg.slotId);
        break;
      case 'kick_slot':
        this.handleKickSlot(conn, msg.slotId);
        break;
      case 'start_game':
        this.handleStartGame(conn);
        break;
      case 'rematch':
        this.handleStartGame(conn);
        break;
      case 'return_lobby':
        this.handleReturnLobby(conn);
        break;
      case 'striker_pos':
        this.handleStrikerPos(conn, msg.pos);
        break;
      case 'aim_update':
        this.handleAimUpdate(conn, msg);
        break;
      case 'fire':
        this.handleFire(conn, msg.angle, msg.power);
        break;
    }
  }

  private createRoomInternal(
    conn: ClientConn,
    opts: { name: string; playerCount: number; mode: CarromMode; difficulty: BotDifficulty }
  ): RoomInstance {
    const code = generateRoomCode(this.rooms);
    const room: RoomInstance = {
      code,
      status: 'LOBBY',
      mode: opts.mode,
      playerCount: opts.playerCount,
      difficulty: opts.difficulty,
      hostSlotId: 0,
      slots: new Array<ServerSlot | null>(opts.playerCount).fill(null),
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      turnOrder: getTurnOrder(opts.playerCount),
      turnCursor: 0,
      turnPhase: 'aiming',
      turnNumber: 1,
      settleTimer: 0,
      coins: rackSimCoins(),
      striker: createSimStriker(),
      strikerPos: 0,
      strikerOverlapping: false,
      aimAngle: -Math.PI / 2,
      pullPower: 0,
      showAimPreview: false,
      pocketedThisTurn: [],
      strikerFoulThisTurn: false,
      queenHolderId: null,
      queenPendingCover: false,
      lastEvent: null,
      lastEventTone: 'neutral',
      winnerIds: [],
      winningTeam: null,
      pendingEvents: [],
      botStage: 'plan',
      botPlan: null,
      botStageTimer: 0,
      botStartPos: 0,
    };

    const token = crypto.randomBytes(16).toString('hex');
    const hostSlot = this.createSlot(room, 0, opts.name, false, conn.id, token);
    room.slots[0] = hostSlot;

    this.rooms.set(code, room);
    conn.roomCode = code;
    conn.slotId = 0;
    return room;
  }

  private handleCreateRoom(
    conn: ClientConn,
    msg: Extract<ClientToServerMsg, { type: 'create_room' }>
  ): void {
    if (this.rooms.size >= MAX_ROOMS) {
      this.send(conn.ws, { type: 'error', message: 'Server sedang penuh. Coba lagi sebentar.' });
      return;
    }
    this.detachFromCurrentRoom(conn, false);

    const playerCount =
      typeof msg.playerCount === 'number' && msg.playerCount >= 2 && msg.playerCount <= 4
        ? Math.floor(msg.playerCount)
        : 2;
    const mode: CarromMode = msg.mode === 'classic' && playerCount !== 3 ? 'classic' : 'points';
    const difficulty: BotDifficulty =
      msg.difficulty === 'easy' || msg.difficulty === 'hard' ? msg.difficulty : 'medium';

    const room = this.createRoomInternal(conn, {
      name: sanitizeName(msg.name),
      playerCount,
      mode,
      difficulty,
    });
    const hostSlot = room.slots[0]!;

    this.send(conn.ws, {
      type: 'welcome',
      clientId: conn.id,
      roomCode: room.code,
      slotId: 0,
      token: hostSlot.token!,
      isHost: true,
    });
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
  }

  private handleJoinRoom(
    conn: ClientConn,
    msg: Extract<ClientToServerMsg, { type: 'join_room' }>
  ): void {
    const code = sanitizeRoomCode(msg.code);
    const room = this.rooms.get(code);
    if (!room) {
      this.send(conn.ws, { type: 'error', message: `Room ${code || '(kosong)'} tidak ditemukan.` });
      return;
    }

    room.lastActivityAt = Date.now();
    const safeName = sanitizeName(msg.name);

    // Check reconnect token first
    if (typeof msg.reconnectToken === 'string' && msg.reconnectToken.length >= 16) {
      const existing = room.slots.find((s) => s && s.token === msg.reconnectToken && !s.isBot);
      if (existing) {
        this.detachFromCurrentRoom(conn, false);
        if (existing.clientId && existing.clientId !== conn.id) {
          const prevConn = this.clients.get(existing.clientId);
          if (prevConn && !prevConn.ws) {
            this.clients.delete(existing.clientId);
          }
        }
        existing.clientId = conn.id;
        existing.connected = true;
        existing.name = safeName;
        conn.roomCode = code;
        conn.slotId = existing.slotId;

        this.send(conn.ws, {
          type: 'welcome',
          clientId: conn.id,
          roomCode: code,
          slotId: existing.slotId,
          token: existing.token!,
          isHost: existing.slotId === room.hostSlotId,
        });
        this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
        if (room.status !== 'LOBBY') {
          this.send(conn.ws, { type: 'game_frame', frame: this.buildGameFrame(room, false) });
        }
        return;
      }
    }

    if (room.status !== 'LOBBY') {
      this.send(conn.ws, { type: 'error', message: 'Permainan di room ini sudah dimulai.' });
      return;
    }

    // Find first empty slot (or replace a bot if full? No, Room Master controls bot slots)
    const emptyIdx = room.slots.findIndex((s) => s === null);
    if (emptyIdx === -1) {
      this.send(conn.ws, { type: 'error', message: 'Room sudah penuh.' });
      return;
    }

    this.detachFromCurrentRoom(conn, false);
    const token = crypto.randomBytes(16).toString('hex');
    const newSlot = this.createSlot(room, emptyIdx, safeName, false, conn.id, token);
    room.slots[emptyIdx] = newSlot;
    conn.roomCode = code;
    conn.slotId = emptyIdx;

    this.send(conn.ws, {
      type: 'welcome',
      clientId: conn.id,
      roomCode: code,
      slotId: emptyIdx,
      token,
      isHost: emptyIdx === room.hostSlotId,
    });
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
  }

  private handleLeaveRoom(conn: ClientConn): void {
    this.detachFromCurrentRoom(conn, true);
    this.send(conn.ws, { type: 'left_room' });
  }

  private handleDisconnect(conn: ClientConn): void {
    this.clients.delete(conn.id);
    if (!conn.roomCode || conn.slotId === null) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;
    const slot = room.slots[conn.slotId];
    if (!slot || slot.clientId !== conn.id) return;

    slot.connected = false;
    slot.clientId = null;
    room.lastActivityAt = Date.now();

    if (room.status === 'LOBBY') {
      // Remove disconnected guest from lobby cleanly
      room.slots[slot.slotId] = null;
      this.transferHostIfNeeded(room);
      this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
    } else {
      // Mid-game disconnect: transfer host if needed, let bot temporarily take over only if host or notify
      this.transferHostIfNeeded(room);
      this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
    }
    this.pruneRoomIfEmpty(room);
  }

  private detachFromCurrentRoom(conn: ClientConn, notifyLeft: boolean): void {
    if (!conn.roomCode || conn.slotId === null) return;
    const room = this.rooms.get(conn.roomCode);
    if (room) {
      const slot = room.slots[conn.slotId];
      if (slot && slot.clientId === conn.id) {
        if (room.status === 'LOBBY') {
          room.slots[conn.slotId] = null;
        } else {
          slot.connected = false;
          slot.clientId = null;
          slot.isBot = true; // bot smoothly finishes their game if they intentionally left
          slot.name = `${slot.label} (Bot)`;
          if (room.turnOrder[room.turnCursor] === slot.slotId && room.turnPhase === 'aiming') {
            this.prepareBotTurn(room);
          }
        }
        this.transferHostIfNeeded(room);
        if (notifyLeft) {
          this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
        }
        this.pruneRoomIfEmpty(room);
      }
    }
    conn.roomCode = null;
    conn.slotId = null;
  }

  private transferHostIfNeeded(room: RoomInstance): void {
    const currentHost = room.slots[room.hostSlotId];
    if (currentHost && !currentHost.isBot && currentHost.connected) return;
    const nextHuman = room.slots.find((s) => s && !s.isBot && s.connected);
    if (nextHuman) {
      room.hostSlotId = nextHuman.slotId;
    }
  }

  private pruneRoomIfEmpty(room: RoomInstance): void {
    const anyHuman = room.slots.some((s) => s && !s.isBot && s.connected);
    if (!anyHuman && room.status === 'LOBBY') {
      this.rooms.delete(room.code);
    }
  }

  private getHostRoom(conn: ClientConn): RoomInstance | null {
    if (!conn.roomCode || conn.slotId === null) return null;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return null;
    if (conn.slotId !== room.hostSlotId) {
      this.send(conn.ws, { type: 'error', message: 'Hanya Room Master yang dapat mengatur ini.' });
      return null;
    }
    room.lastActivityAt = Date.now();
    return room;
  }

  private handleUpdateSettings(
    conn: ClientConn,
    msg: Extract<ClientToServerMsg, { type: 'update_settings' }>
  ): void {
    const room = this.getHostRoom(conn);
    if (!room || room.status !== 'LOBBY') return;

    if (typeof msg.playerCount === 'number' && msg.playerCount >= 2 && msg.playerCount <= 4) {
      const nextCount = Math.floor(msg.playerCount);
      if (nextCount !== room.playerCount) {
        const nextSlots: (ServerSlot | null)[] = new Array<ServerSlot | null>(nextCount).fill(null);
        // Copy existing occupants into available slots
        for (let i = 0; i < Math.min(nextCount, room.slots.length); i++) {
          nextSlots[i] = room.slots[i];
        }
        // Kick any excess connected clients cleanly
        for (let i = nextCount; i < room.slots.length; i++) {
          const extra = room.slots[i];
          if (extra && extra.clientId) {
            const extraConn = this.clients.get(extra.clientId);
            if (extraConn) {
              extraConn.roomCode = null;
              extraConn.slotId = null;
              this.send(extraConn.ws, { type: 'left_room' });
            }
          }
        }
        room.playerCount = nextCount;
        room.slots = nextSlots;
        if (nextCount === 3) room.mode = 'points';
      }
    }

    if (msg.mode === 'points' || (msg.mode === 'classic' && room.playerCount !== 3)) {
      room.mode = msg.mode;
    }
    if (msg.difficulty === 'easy' || msg.difficulty === 'medium' || msg.difficulty === 'hard') {
      room.difficulty = msg.difficulty;
    }

    this.syncSlotMetadata(room);
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
  }

  private handleToggleSlotBot(conn: ClientConn, slotId: number): void {
    const room = this.getHostRoom(conn);
    if (!room || room.status !== 'LOBBY') return;
    if (typeof slotId !== 'number' || slotId < 0 || slotId >= room.playerCount) return;

    const existing = room.slots[slotId];
    if (!existing) {
      room.slots[slotId] = this.createSlot(room, slotId, `Bot ${slotId + 1}`, true, null, null);
    } else if (existing.isBot) {
      room.slots[slotId] = null;
    }
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
  }

  private handleKickSlot(conn: ClientConn, slotId: number): void {
    const room = this.getHostRoom(conn);
    if (!room || room.status !== 'LOBBY') return;
    if (slotId === room.hostSlotId || slotId < 0 || slotId >= room.playerCount) return;

    const target = room.slots[slotId];
    if (!target) return;
    if (target.clientId) {
      const targetConn = this.clients.get(target.clientId);
      if (targetConn) {
        targetConn.roomCode = null;
        targetConn.slotId = null;
        this.send(targetConn.ws, {
          type: 'error',
          message: 'Anda dikeluarkan oleh Room Master.',
        });
        this.send(targetConn.ws, { type: 'left_room' });
      }
    }
    room.slots[slotId] = null;
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
  }

  private handleStartGame(conn: ClientConn): void {
    const room = this.getHostRoom(conn);
    if (!room) return;

    // Ensure at least 2 occupied slots; fill empty slots with Bots automatically!
    const occupiedCount = room.slots.filter((s) => s !== null).length;
    if (occupiedCount < 2) {
      for (let i = 0; i < room.playerCount; i++) {
        if (!room.slots[i]) {
          room.slots[i] = this.createSlot(room, i, `Bot ${i + 1}`, true, null, null);
        }
      }
    } else {
      for (let i = 0; i < room.playerCount; i++) {
        if (!room.slots[i]) {
          room.slots[i] = this.createSlot(room, i, `Bot ${i + 1}`, true, null, null);
        }
      }
    }

    room.status = 'PLAYING';
    room.turnOrder = getTurnOrder(room.playerCount);
    room.turnCursor = 0;
    room.turnNumber = 1;
    room.coins = rackSimCoins();
    room.striker = createSimStriker();
    room.queenHolderId = null;
    room.queenPendingCover = false;
    room.lastEvent = null;
    room.lastEventTone = 'neutral';
    room.winnerIds = [];
    room.winningTeam = null;
    room.pendingEvents = [];

    this.syncSlotMetadata(room);
    for (const s of room.slots) {
      if (!s) continue;
      s.score = 0;
      s.coinsPocketed = 0;
      s.queenPocketed = false;
      s.fouls = 0;
    }

    this.beginTurn(room);
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
    this.broadcastToRoom(room, { type: 'game_frame', frame: this.buildGameFrame(room, true) });
  }

  private handleReturnLobby(conn: ClientConn): void {
    const room = this.getHostRoom(conn);
    if (!room) return;
    room.status = 'LOBBY';
    this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
  }

  private getActiveShooter(conn: ClientConn): RoomInstance | null {
    if (!conn.roomCode || conn.slotId === null) return null;
    const room = this.rooms.get(conn.roomCode);
    if (!room || room.status !== 'PLAYING' || room.turnPhase !== 'aiming') return null;
    const currentId = room.turnOrder[room.turnCursor];
    if (conn.slotId !== currentId) return null;
    room.lastActivityAt = Date.now();
    return room;
  }

  private handleStrikerPos(conn: ClientConn, pos: number): void {
    const room = this.getActiveShooter(conn);
    if (!room || typeof pos !== 'number' || !Number.isFinite(pos)) return;
    room.strikerPos = Math.max(-1, Math.min(1, pos));
    this.placeStriker(room);
    this.broadcastToRoom(
      room,
      {
        type: 'aim_update',
        slotId: conn.slotId!,
        strikerPos: room.strikerPos,
        aimAngle: room.aimAngle,
        pullPower: room.pullPower,
        showAimPreview: room.showAimPreview,
        strikerOverlapping: room.strikerOverlapping,
      },
      conn.id
    );
  }

  private handleAimUpdate(
    conn: ClientConn,
    msg: Extract<ClientToServerMsg, { type: 'aim_update' }>
  ): void {
    const room = this.getActiveShooter(conn);
    if (!room) return;
    if (Number.isFinite(msg.strikerPos)) {
      room.strikerPos = Math.max(-1, Math.min(1, msg.strikerPos));
      this.placeStriker(room);
    }
    if (Number.isFinite(msg.aimAngle)) room.aimAngle = msg.aimAngle;
    if (Number.isFinite(msg.pullPower)) room.pullPower = Math.max(0, Math.min(1, msg.pullPower));
    room.showAimPreview = Boolean(msg.showAimPreview);

    this.broadcastToRoom(
      room,
      {
        type: 'aim_update',
        slotId: conn.slotId!,
        strikerPos: room.strikerPos,
        aimAngle: room.aimAngle,
        pullPower: room.pullPower,
        showAimPreview: room.showAimPreview,
        strikerOverlapping: room.strikerOverlapping,
      },
      conn.id
    );
  }

  private handleFire(conn: ClientConn, angle: number, power: number): void {
    const room = this.getActiveShooter(conn);
    if (!room) return;
    if (!Number.isFinite(angle) || !Number.isFinite(power)) return;
    if (room.strikerOverlapping) return;
    const clampedPower = Math.max(0.06, Math.min(1, power));
    this.fireStriker(room, angle, clampedPower);
  }

  // ---------- Simulation & Physics (Server-Authoritative) ----------

  private beginTurn(room: RoomInstance): void {
    room.pocketedThisTurn = [];
    room.strikerFoulThisTurn = false;
    room.striker.pocketed = false;
    room.striker.sinking = false;
    room.striker.sinkProgress = 0;
    room.striker.vx = 0;
    room.striker.vy = 0;
    room.strikerPos = 0;
    room.pullPower = 0;
    room.showAimPreview = false;

    const currentId = room.turnOrder[room.turnCursor] ?? 0;
    const current = room.slots[currentId];
    if (!current) return;

    room.aimAngle =
      current.seat === 'bottom'
        ? -Math.PI / 2
        : current.seat === 'top'
          ? Math.PI / 2
          : current.seat === 'right'
            ? Math.PI
            : 0;

    this.placeStriker(room);
    if (room.strikerOverlapping) {
      for (const off of [0.22, -0.22, 0.44, -0.44, 0.66, -0.66, 0.88, -0.88]) {
        room.strikerPos = off;
        this.placeStriker(room);
        if (!room.strikerOverlapping) break;
      }
    }

    if (current.isBot) {
      this.prepareBotTurn(room);
    } else {
      room.turnPhase = 'aiming';
    }
  }

  private prepareBotTurn(room: RoomInstance): void {
    room.turnPhase = 'bot_thinking';
    room.botStage = 'plan';
    room.botPlan = null;
    room.botStageTimer = 0.5;
  }

  private placeStriker(room: RoomInstance): void {
    const currentId = room.turnOrder[room.turnCursor] ?? 0;
    const current = room.slots[currentId];
    const seat: SeatSide = current ? current.seat : 'bottom';
    const d = room.strikerPos * BASELINE_HALF;
    if (seat === 'bottom') {
      room.striker.x = d;
      room.striker.y = BASELINE_OFFSET;
    } else if (seat === 'top') {
      room.striker.x = d;
      room.striker.y = -BASELINE_OFFSET;
    } else if (seat === 'right') {
      room.striker.x = BASELINE_OFFSET;
      room.striker.y = d;
    } else {
      room.striker.x = -BASELINE_OFFSET;
      room.striker.y = d;
    }

    room.strikerOverlapping = room.coins.some(
      (c) =>
        !c.pocketed &&
        !c.sinking &&
        Math.hypot(c.x - room.striker.x, c.y - room.striker.y) < c.radius + STRIKER_RADIUS - 0.004
    );
  }

  private fireStriker(room: RoomInstance, angle: number, power: number): void {
    const speed = (0.32 + power * 0.68) * MAX_POWER_SPEED;
    room.striker.vx = Math.cos(angle) * speed;
    room.striker.vy = Math.sin(angle) * speed;
    room.aimAngle = angle;
    room.pullPower = 0;
    room.showAimPreview = false;
    room.turnPhase = 'moving';
    room.pendingEvents.push({ type: 'flick', intensity: power });
    this.broadcastToRoom(room, { type: 'game_frame', frame: this.buildGameFrame(room, true) });
  }

  private tick(): void {
    const now = Date.now();
    const rawDt = (now - this.lastTickMs) / 1000;
    this.lastTickMs = now;
    const dt = Math.min(Math.max(rawDt, 0), 0.05);

    this.broadcastAccum += dt;
    const shouldBroadcast = this.broadcastAccum >= 0.04; // ~25Hz sync
    if (shouldBroadcast) this.broadcastAccum = 0;

    for (const room of this.rooms.values()) {
      if (room.status !== 'PLAYING') continue;

      if (room.turnPhase === 'bot_thinking') {
        this.stepBot(room, dt);
        if (shouldBroadcast) {
          this.broadcastToRoom(room, { type: 'game_frame', frame: this.buildGameFrame(room, true) });
        }
      } else if (room.turnPhase === 'moving' || room.turnPhase === 'settling') {
        this.stepPhysics(room, dt);
        this.updateSinking(room, dt);
        const stopped = this.allStopped(room);
        if (stopped) {
          if (room.turnPhase === 'moving') {
            room.turnPhase = 'settling';
            room.settleTimer = 0.28;
          } else {
            room.settleTimer -= dt;
            if (room.settleTimer <= 0) {
              this.evaluateTurnEnd(room);
              this.broadcastToRoom(room, { type: 'game_frame', frame: this.buildGameFrame(room, true) });
              continue;
            }
          }
        }
        if (shouldBroadcast || room.pendingEvents.length > 0) {
          this.broadcastToRoom(room, { type: 'game_frame', frame: this.buildGameFrame(room, true) });
        }
      }
    }

    // Periodic cleanup of stale empty rooms and inactive HTTP fallback clients
    this.cleanupAccum += dt;
    if (this.cleanupAccum > 15) {
      this.cleanupAccum = 0;
      for (const [code, room] of this.rooms.entries()) {
        let changed = false;
        for (const slot of room.slots) {
          if (!slot || slot.isBot || !slot.connected || !slot.clientId) continue;
          const conn = this.clients.get(slot.clientId);
          if (!conn) {
            slot.connected = false;
            slot.clientId = null;
            changed = true;
          } else if (!conn.ws && now - conn.lastSeenAt > 20_000) {
            this.clients.delete(conn.id);
            if (room.status === 'LOBBY') {
              room.slots[slot.slotId] = null;
            } else {
              slot.connected = false;
              slot.clientId = null;
            }
            changed = true;
          }
        }
        if (changed) {
          this.transferHostIfNeeded(room);
          this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
        }
        const anyHuman = room.slots.some((s) => s && !s.isBot && s.connected);
        if (!anyHuman && (room.status === 'LOBBY' || now - room.lastActivityAt > 120_000)) {
          this.rooms.delete(code);
        }
      }
    }
  }

  private stepPhysics(room: RoomInstance, dt: number): void {
    const subDt = dt / SUBSTEPS;
    const bodies: SimCoin[] = [...room.coins, room.striker];

    for (let step = 0; step < SUBSTEPS; step++) {
      for (const b of bodies) {
        if (b.pocketed || b.sinking) continue;
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        const spd = Math.hypot(b.vx, b.vy);
        if (spd > 0.0001) {
          const expDrag = Math.pow(0.24, subDt);
          b.vx *= expDrag;
          b.vy *= expDrag;
          const newSpd = Math.hypot(b.vx, b.vy);
          const linearDecel = 0.28 * subDt;
          if (newSpd <= linearDecel) {
            b.vx = 0;
            b.vy = 0;
          } else {
            const s = (newSpd - linearDecel) / newSpd;
            b.vx *= s;
            b.vy *= s;
          }
        }

        const minC = -BOARD_HALF + b.radius;
        const maxC = BOARD_HALF - b.radius;
        const rest = 0.78;
        if (b.x < minC) {
          b.x = minC;
          if (b.vx < 0) {
            const hit = Math.min(1, Math.abs(b.vx) / 2.2);
            b.vx = -b.vx * rest;
            if (hit > 0.14) room.pendingEvents.push({ type: 'rail_hit', intensity: hit });
          }
        } else if (b.x > maxC) {
          b.x = maxC;
          if (b.vx > 0) {
            const hit = Math.min(1, Math.abs(b.vx) / 2.2);
            b.vx = -b.vx * rest;
            if (hit > 0.14) room.pendingEvents.push({ type: 'rail_hit', intensity: hit });
          }
        }
        if (b.y < minC) {
          b.y = minC;
          if (b.vy < 0) {
            const hit = Math.min(1, Math.abs(b.vy) / 2.2);
            b.vy = -b.vy * rest;
            if (hit > 0.14) room.pendingEvents.push({ type: 'rail_hit', intensity: hit });
          }
        } else if (b.y > maxC) {
          b.y = maxC;
          if (b.vy > 0) {
            const hit = Math.min(1, Math.abs(b.vy) / 2.2);
            b.vy = -b.vy * rest;
            if (hit > 0.14) room.pendingEvents.push({ type: 'rail_hit', intensity: hit });
          }
        }

        for (const pk of POCKETS) {
          if (Math.hypot(b.x - pk.x, b.y - pk.y) < POCKET_RADIUS * 0.96) {
            b.sinking = true;
            b.sinkTargetX = pk.x;
            b.sinkTargetY = pk.y;
            b.sinkProgress = 0;
            b.vx = 0;
            b.vy = 0;
            if (b.kind === 'striker') {
              room.strikerFoulThisTurn = true;
              room.pendingEvents.push({
                type: 'foul',
                x: pk.x,
                y: pk.y,
                text: 'FOUL!',
                color: '#fca5a5',
              });
            } else {
              room.pocketedThisTurn.push(b.kind);
              const isQ = b.kind === 'queen';
              room.pendingEvents.push({
                type: 'pocket',
                isQueen: isQ,
                x: pk.x,
                y: pk.y,
                text: room.mode === 'points' ? `+${COIN_POINTS[b.kind]}` : isQ ? 'RAJA!' : 'MASUK!',
                color: isQ ? '#fde047' : '#fef7e6',
              });
            }
            break;
          }
        }
      }

      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        if (a.pocketed || a.sinking) continue;
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          if (b.pocketed || b.sinking) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          const minDist = a.radius + b.radius;
          if (dist < minDist && dist > 0.00001) {
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = minDist - dist;
            const invA = 1 / a.mass;
            const invB = 1 / b.mass;
            const invSum = invA + invB;
            a.x -= nx * overlap * (invA / invSum);
            a.y -= ny * overlap * (invA / invSum);
            b.x += nx * overlap * (invB / invSum);
            b.y += ny * overlap * (invB / invSum);

            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const vel = rvx * nx + rvy * ny;
            if (vel < 0) {
              const jImp = (-(1 + 0.85) * vel) / invSum;
              a.vx -= jImp * invA * nx;
              a.vy -= jImp * invA * ny;
              b.vx += jImp * invB * nx;
              b.vy += jImp * invB * ny;
              const intensity = Math.min(1, Math.abs(vel) / 2.2);
              if (intensity > 0.14) {
                room.pendingEvents.push({
                  type: 'wood_hit',
                  intensity,
                  isStriker: a.kind === 'striker' || b.kind === 'striker',
                });
              }
            }
          }
        }
      }
    }
  }

  private updateSinking(room: RoomInstance, dt: number): void {
    const bodies: SimCoin[] = [...room.coins, room.striker];
    for (const b of bodies) {
      if (!b.sinking) continue;
      b.sinkProgress = Math.min(1, b.sinkProgress + dt * 5.2);
      b.x += (b.sinkTargetX - b.x) * Math.min(1, dt * 14);
      b.y += (b.sinkTargetY - b.y) * Math.min(1, dt * 14);
      if (b.sinkProgress >= 1) {
        b.sinking = false;
        b.pocketed = true;
      }
    }
  }

  private allStopped(room: RoomInstance): boolean {
    const check = (b: SimCoin) => b.pocketed || (!b.sinking && Math.hypot(b.vx, b.vy) < 0.012);
    return check(room.striker) && room.coins.every(check);
  }

  private returnCoinToCenter(room: RoomInstance, kind: 'white' | 'black' | 'queen'): void {
    const candidate = room.coins.find((c) => c.pocketed && c.kind === kind);
    if (!candidate) return;
    let tx = 0;
    let ty = 0;
    let found = false;
    for (let ring = 0; ring < 14 && !found; ring++) {
      const r = ring * COIN_RADIUS * 1.15;
      const steps = ring === 0 ? 1 : ring * 6;
      for (let s = 0; s < steps; s++) {
        const a = (s * Math.PI * 2) / steps;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        const clear = room.coins.every(
          (c) =>
            c.id === candidate.id ||
            c.pocketed ||
            c.sinking ||
            Math.hypot(c.x - px, c.y - py) >= COIN_RADIUS * 2.08
        );
        if (clear) {
          tx = px;
          ty = py;
          found = true;
          break;
        }
      }
    }
    candidate.pocketed = false;
    candidate.sinking = false;
    candidate.sinkProgress = 0;
    candidate.x = tx;
    candidate.y = ty;
    candidate.vx = 0;
    candidate.vy = 0;
  }

  private evaluateTurnEnd(room: RoomInstance): void {
    const pid = room.turnOrder[room.turnCursor] ?? 0;
    const player = room.slots[pid];
    if (!player) return;

    let keepTurn = false;
    const isClassic = room.mode === 'classic';
    const gotWhite = room.pocketedThisTurn.filter((k) => k === 'white').length;
    const gotBlack = room.pocketedThisTurn.filter((k) => k === 'black').length;
    const gotQueen = room.pocketedThisTurn.includes('queen');

    if (room.strikerFoulThisTurn) {
      player.fouls += 1;
      if (isClassic) {
        const retKind: 'white' | 'black' = player.assignedColor === 'black' ? 'black' : 'white';
        if (room.coins.some((c) => c.pocketed && c.kind === retKind)) {
          this.returnCoinToCenter(room, retKind);
        }
      } else {
        player.score = Math.max(0, player.score - 10);
      }
      if (gotQueen || room.queenPendingCover) {
        this.returnCoinToCenter(room, 'queen');
        room.queenPendingCover = false;
        room.queenHolderId = null;
      }
      room.lastEvent = `FOUL! ${player.name} gaco masuk`;
      room.lastEventTone = 'foul';
      keepTurn = false;
    } else if (!isClassic) {
      let gained = gotWhite * COIN_POINTS.white + gotBlack * COIN_POINTS.black;
      if (gotQueen) {
        gained += COIN_POINTS.queen;
        player.queenPocketed = true;
        room.queenHolderId = player.slotId;
      }
      if (gained > 0) {
        player.score += gained;
        player.coinsPocketed += gotWhite + gotBlack + (gotQueen ? 1 : 0);
        keepTurn = true;
        room.lastEvent = gotQueen
          ? `${player.name} dapat Raja! +${gained}`
          : `${player.name} +${gained} poin`;
        room.lastEventTone = gotQueen ? 'queen' : 'good';
      } else {
        room.lastEvent = null;
      }
    } else {
      const scoredOwn = player.assignedColor === 'white' ? gotWhite : gotBlack;
      const scoredEnemy = player.assignedColor === 'white' ? gotBlack : gotWhite;
      if (scoredOwn > 0) {
        for (const s of room.slots) {
          if (s && s.teamIndex === player.teamIndex) s.score += scoredOwn;
        }
      }
      if (gotQueen) {
        room.queenPendingCover = true;
        room.queenHolderId = player.slotId;
        if (scoredOwn > 0) {
          room.queenPendingCover = false;
          player.queenPocketed = true;
          room.lastEvent = `${player.name} Raja tertutup!`;
        } else {
          room.lastEvent = `Raja masuk! ${player.name} wajib tutup`;
        }
        room.lastEventTone = 'queen';
        keepTurn = true;
      } else if (room.queenPendingCover && room.queenHolderId === player.slotId) {
        if (scoredOwn > 0) {
          room.queenPendingCover = false;
          player.queenPocketed = true;
          room.lastEvent = `Raja sukses ditutup ${player.name}!`;
          room.lastEventTone = 'queen';
          keepTurn = true;
        } else {
          this.returnCoinToCenter(room, 'queen');
          room.queenPendingCover = false;
          room.queenHolderId = null;
          room.lastEvent = 'Gagal tutup, Raja kembali!';
          room.lastEventTone = 'foul';
          keepTurn = false;
        }
      } else if (scoredOwn > 0) {
        player.coinsPocketed += scoredOwn;
        keepTurn = true;
        room.lastEvent = `${player.name} masuk +${scoredOwn}! Lanjut`;
        room.lastEventTone = 'good';
      } else if (scoredEnemy > 0) {
        room.lastEvent = `${player.name} bantu lawan!`;
        room.lastEventTone = 'neutral';
        keepTurn = false;
      } else {
        room.lastEvent = null;
      }
    }

    const whiteLeft = room.coins.filter((c) => !c.pocketed && c.kind === 'white').length;
    const blackLeft = room.coins.filter((c) => !c.pocketed && c.kind === 'black').length;
    const queenLeft = room.coins.some((c) => !c.pocketed && c.kind === 'queen');

    if (isClassic && (whiteLeft === 0 || blackLeft === 0)) {
      room.winningTeam = whiteLeft === 0 ? 'white' : 'black';
      room.winnerIds = room.slots
        .filter((s): s is ServerSlot => s !== null && s.assignedColor === room.winningTeam)
        .map((s) => s.slotId);
      room.status = 'GAME_OVER';
      room.pendingEvents.push({ type: 'win' });
      this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
      return;
    }

    if (!isClassic && whiteLeft === 0 && blackLeft === 0 && !queenLeft) {
      const active = room.slots.filter((s): s is ServerSlot => s !== null);
      const topScore = Math.max(...active.map((s) => s.score));
      room.winnerIds = active.filter((s) => s.score === topScore).map((s) => s.slotId);
      room.status = 'GAME_OVER';
      room.pendingEvents.push({ type: 'win' });
      this.broadcastToRoom(room, { type: 'room_state', room: this.buildLobbyState(room) });
      return;
    }

    if (!keepTurn) {
      room.turnCursor = (room.turnCursor + 1) % room.turnOrder.length;
    }
    room.turnNumber += 1;
    this.beginTurn(room);
  }

  private stepBot(room: RoomInstance, dt: number): void {
    const pid = room.turnOrder[room.turnCursor] ?? 0;
    const bot = room.slots[pid];
    if (!bot || !bot.isBot) return;

    if (room.botStage === 'plan') {
      room.botStageTimer -= dt;
      if (room.botStageTimer <= 0) {
        room.botPlan = this.computeBotShot(room, bot);
        room.botStartPos = room.strikerPos;
        room.botStage = 'slide';
        room.botStageTimer = 0.42;
      }
    } else if (room.botStage === 'slide' && room.botPlan) {
      room.botStageTimer -= dt;
      const t = Math.max(0, Math.min(1, 1 - room.botStageTimer / 0.42));
      const ease = 1 - Math.pow(1 - t, 3);
      room.strikerPos = room.botStartPos + (room.botPlan.targetBaselinePos - room.botStartPos) * ease;
      this.placeStriker(room);
      if (room.botStageTimer <= 0) {
        room.aimAngle = room.botPlan.aimAngle;
        room.pullPower = 0;
        room.showAimPreview = true;
        room.botStage = 'pull';
        room.botStageTimer = 0.46;
      }
    } else if (room.botStage === 'pull' && room.botPlan) {
      room.botStageTimer -= dt;
      const t = Math.max(0, Math.min(1, 1 - room.botStageTimer / 0.46));
      room.aimAngle = room.botPlan.aimAngle;
      room.pullPower = room.botPlan.power * t;
      if (room.botStageTimer <= 0) {
        const plan = room.botPlan;
        room.botPlan = null;
        this.fireStriker(room, plan.aimAngle, plan.power);
      }
    }
  }

  private computeBotShot(room: RoomInstance, bot: ServerSlot): BotPlan {
    const seat = bot.seat;
    const targets = room.coins.filter((c) => {
      if (c.pocketed || c.sinking) return false;
      if (room.mode === 'classic') {
        if (room.queenPendingCover && room.queenHolderId === bot.slotId) {
          return c.kind === bot.assignedColor;
        }
        return c.kind === bot.assignedColor || c.kind === 'queen';
      }
      return true;
    });

    const sampleCount = room.difficulty === 'hard' ? 11 : room.difficulty === 'medium' ? 7 : 5;
    const angleNoise = room.difficulty === 'easy' ? 0.14 : room.difficulty === 'medium' ? 0.045 : 0.012;
    let bestScore = -Infinity;
    let bestPlan: BotPlan | null = null;

    for (let s = 0; s < sampleCount; s++) {
      const normPos = -0.9 + (s / (sampleCount - 1)) * 1.8;
      const d = normPos * BASELINE_HALF;
      const ox = seat === 'bottom' || seat === 'top' ? d : seat === 'right' ? BASELINE_OFFSET : -BASELINE_OFFSET;
      const oy = seat === 'right' || seat === 'left' ? d : seat === 'bottom' ? BASELINE_OFFSET : -BASELINE_OFFSET;

      const blockedStart = room.coins.some(
        (c) => !c.pocketed && !c.sinking && Math.hypot(c.x - ox, c.y - oy) < COIN_RADIUS + STRIKER_RADIUS + 0.006
      );
      if (blockedStart) continue;

      for (const coin of targets) {
        const coinValue = coin.kind === 'queen' ? 2.4 : coin.kind === 'black' ? 1.5 : 1.0;
        for (const pk of POCKETS) {
          const cpx = pk.x - coin.x;
          const cpy = pk.y - coin.y;
          const cpDist = Math.hypot(cpx, cpy);
          if (cpDist < 0.06) continue;
          const ucx = cpx / cpDist;
          const ucy = cpy / cpDist;
          const gx = coin.x - ucx * (COIN_RADIUS + STRIKER_RADIUS);
          const gy = coin.y - ucy * (COIN_RADIUS + STRIKER_RADIUS);
          const sgx = gx - ox;
          const sgy = gy - oy;
          const sgDist = Math.hypot(sgx, sgy);
          if (sgDist < 0.12) continue;
          const usx = sgx / sgDist;
          const usy = sgy / sgDist;
          const alignment = usx * ucx + usy * ucy;
          if (alignment < 0.36) continue;

          if (this.segBlocked(room, ox, oy, gx, gy, COIN_RADIUS + STRIKER_RADIUS - 0.008, coin.id)) {
            continue;
          }
          const pocketBlocked = this.segBlocked(room, coin.x, coin.y, pk.x, pk.y, COIN_RADIUS * 1.9, coin.id);
          const score =
            coinValue * 3 + alignment * 2.8 - sgDist * 0.55 - cpDist * 0.45 - (pocketBlocked ? 3.2 : 0);
          if (score > bestScore) {
            bestScore = score;
            bestPlan = {
              targetBaselinePos: normPos,
              aimAngle: Math.atan2(usy, usx),
              power: Math.max(0.45, Math.min(0.95, 0.36 + (sgDist + cpDist) * 0.32)),
            };
          }
        }
      }
    }

    if (!bestPlan) {
      const target = targets[0] ?? room.coins.find((c) => !c.pocketed);
      const ox = seat === 'bottom' || seat === 'top' ? 0 : seat === 'right' ? BASELINE_OFFSET : -BASELINE_OFFSET;
      const oy = seat === 'right' || seat === 'left' ? 0 : seat === 'bottom' ? BASELINE_OFFSET : -BASELINE_OFFSET;
      const angle = target ? Math.atan2(target.y - oy, target.x - ox) : -Math.PI / 2;
      return { targetBaselinePos: 0, aimAngle: angle, power: 0.82 };
    }

    return {
      targetBaselinePos: bestPlan.targetBaselinePos,
      aimAngle: bestPlan.aimAngle + (Math.random() - 0.5) * 2 * angleNoise,
      power: Math.max(0.38, Math.min(1, bestPlan.power + (Math.random() - 0.5) * angleNoise)),
    };
  }

  private segBlocked(
    room: RoomInstance,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    clearance: number,
    ignoreId: number
  ): boolean {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 0.0001) return false;
    for (const c of room.coins) {
      if (c.pocketed || c.sinking || c.id === ignoreId) continue;
      const t = Math.max(0, Math.min(1, ((c.x - x1) * dx + (c.y - y1) * dy) / lenSq));
      if (Math.hypot(c.x - (x1 + t * dx), c.y - (y1 + t * dy)) < clearance) return true;
    }
    return false;
  }
}
