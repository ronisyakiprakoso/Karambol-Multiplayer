import { soundEngine } from './audio';
import { recordCarromMatch } from './storage';
import type { NetGameEvent, NetGameFrame } from './netTypes';
import {
  BASE_PLAYER_SLOTS,
  COIN_POINTS,
  getClassicTeam,
  getSeatForPlayer,
  getTurnOrder,
  type BotDifficulty,
  type CarromMode,
  type CoinKind,
  type GameScreen,
  type HudSnapshot,
  type PlayerSnapshot,
  type SeatSide,
} from './types';

interface CoinEntity {
  id: number;
  kind: CoinKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass: number;
  pocketed: boolean;
  sinking: boolean;
  sinkTargetX: number;
  sinkTargetY: number;
  sinkProgress: number; // 0..1
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface PlayerState {
  id: number;
  label: string;
  name?: string;
  isHost?: boolean;
  seat: SeatSide;
  color: string;
  darkColor: string;
  isBot: boolean;
  score: number;
  coinsPocketed: number;
  queenPocketed: boolean;
  fouls: number;
  assignedColor: 'white' | 'black' | 'any';
  teamIndex: number | null;
}

interface BotPlan {
  targetBaselinePos: number; // -1..1
  aimAngle: number;
  power: number; // 0..1
}

const BOARD_HALF = 1.0;
const COIN_RADIUS = 0.052;
const STRIKER_RADIUS = 0.068;
const POCKET_RADIUS = 0.088;
const POCKET_INSET = 0.082;
const BASELINE_OFFSET = 0.725;
const BASELINE_HALF = 0.56;
const MAX_POWER_SPEED = 3.55;
const MIN_PULL_DIST = 0.075;
const MAX_PULL_DIST = 0.52;
const SUBSTEPS = 5;
const MAX_PARTICLES = 90;

const POCKETS = [
  { x: -BOARD_HALF + POCKET_INSET, y: -BOARD_HALF + POCKET_INSET },
  { x: BOARD_HALF - POCKET_INSET, y: -BOARD_HALF + POCKET_INSET },
  { x: -BOARD_HALF + POCKET_INSET, y: BOARD_HALF - POCKET_INSET },
  { x: BOARD_HALF - POCKET_INSET, y: BOARD_HALF - POCKET_INSET },
];

const WOOD_TEXTURE_URL = '/src/assets/images/carrom_wood_surface_1798038932716.jpg';

export class CarromEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private onSnapshot: (snap: HudSnapshot) => void;

  private woodImg: HTMLImageElement | null = null;
  private woodPattern: CanvasPattern | null = null;

  private rafId: number | null = null;
  private lastTime = 0;

  private cssW = 400;
  private cssH = 400;
  private centerX = 200;
  private centerY = 200;
  private boardHalfPx = 170;

  // Config & state
  private screen: GameScreen = 'TITLE_MENU';
  private mode: CarromMode = 'points';
  private playerCount = 2;
  private botFlags: boolean[] = [false, true, true, true];
  private difficulty: BotDifficulty = 'medium';

  private players: PlayerState[] = [];
  private turnOrder: number[] = [0, 1];
  private turnCursor = 0;
  private turnPhase: 'aiming' | 'bot_thinking' | 'moving' | 'settling' = 'aiming';
  private turnNumber = 1;
  private settleTimer = 0;

  // Coins
  private coins: CoinEntity[] = [];
  private striker: CoinEntity;
  private strikerPos = 0; // -1..1 along current baseline
  private strikerOverlapping = false;

  // Aiming / Slingshot / Direct Laptop Aim / Keyboard
  private isDraggingAim = false;
  private aimMode: 'slingshot' | 'direct' = 'slingshot';
  private dragPointerId: number | null = null;
  private aimAngle = -Math.PI / 2;
  private pullPower = 0;
  private showAimPreview = true;
  private isChargingDirect = false;
  private isChargingKey = false;
  private chargeDir = 1;
  private heldKeys: Record<string, boolean> = {};

  // Turn tracking
  private pocketedThisTurn: CoinKind[] = [];
  private strikerFoulThisTurn = false;
  private lastEvent: string | null = null;
  private lastEventTone: 'neutral' | 'good' | 'queen' | 'foul' = 'neutral';
  private queenHolderId: number | null = null;
  private queenPendingCover = false;
  private winnerIds: number[] = [];
  private winningTeam: 'white' | 'black' | null = null;
  private totalQueensThisMatch = 0;

  // Bot animation state
  private botStage: 'plan' | 'slide' | 'pull' | 'wait' = 'plan';
  private botPlan: BotPlan | null = null;
  private botStageTimer = 0;
  private botStartPos = 0;

  // Effects
  private shakeIntensity = 0;
  private particles: Particle[] = [];
  private popups: FloatPopup[] = [];
  private clock = 0;

  // Online Room Multiplayer
  private networkMode = false;
  private mySlotId: number | null = null;
  private lastAimSendMs = 0;
  private netCallbacks: {
    onAim?: (strikerPos: number, aimAngle: number, pullPower: number, showAimPreview: boolean) => void;
    onFire?: (angle: number, power: number) => void;
  } = {};

  constructor(canvas: HTMLCanvasElement, onSnapshot: (snap: HudSnapshot) => void) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.onSnapshot = onSnapshot;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 0,
        life: 0,
        maxLife: 1,
        color: '#fff',
      });
    }

    this.striker = this.createStriker();
    this.loadWoodTexture();
    this.resize();
    this.rackCoins();
    this.setupPlayers();
    this.placeStrikerOnBaseline();
  }

  private loadWoodTexture(): void {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = WOOD_TEXTURE_URL;
    img.onload = () => {
      this.woodImg = img;
      this.woodPattern = this.ctx.createPattern(img, 'repeat');
    };
  }

  private createStriker(): CoinEntity {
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

  public start(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const loop = (now: number) => {
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0), 0.05);
      this.update(dt);
      this.render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
    this.emitSnapshot();
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));

    this.cssW = w;
    this.cssH = h;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.centerX = w / 2;
    this.centerY = h / 2;
    // Frame padding so carved rosewood border never clips
    this.boardHalfPx = Math.max(100, Math.min(w, h) * 0.425);
  }

  public applyConfig(
    playerCount: number,
    botFlags: boolean[],
    difficulty: BotDifficulty,
    mode: CarromMode
  ): void {
    this.playerCount = Math.max(2, Math.min(4, playerCount));
    this.botFlags = botFlags.slice(0, 4);
    this.difficulty = difficulty;
    this.mode = mode;
    if (this.screen === 'TITLE_MENU') {
      this.setupPlayers();
      this.emitSnapshot();
    }
  }

  public setMuted(muted: boolean): void {
    soundEngine.setMuted(muted);
    this.emitSnapshot();
  }

  public toggleMute(): boolean {
    const m = soundEngine.toggleMute();
    this.emitSnapshot();
    return m;
  }

  public startMatch(
    playerCount: number,
    botFlags: boolean[],
    difficulty: BotDifficulty,
    mode: CarromMode
  ): void {
    soundEngine.unlock();
    soundEngine.playUiTap();

    this.playerCount = Math.max(2, Math.min(4, playerCount));
    this.botFlags = botFlags.slice(0, 4);
    this.difficulty = difficulty;
    this.mode = mode;

    this.setupPlayers();
    this.rackCoins();
    this.turnOrder = getTurnOrder(this.playerCount);
    this.turnCursor = 0;
    this.turnNumber = 1;
    this.queenHolderId = null;
    this.queenPendingCover = false;
    this.winnerIds = [];
    this.winningTeam = null;
    this.totalQueensThisMatch = 0;
    this.lastEvent = null;
    this.lastEventTone = 'neutral';
    this.popups = [];
    this.particles.forEach((p) => {
      p.active = false;
    });

    this.screen = 'PLAYING';
    this.beginTurn();
    this.emitSnapshot();
  }

  public rematch(): void {
    this.startMatch(this.playerCount, this.botFlags, this.difficulty, this.mode);
  }

  public pauseGame(): void {
    if (this.screen === 'PLAYING') {
      this.screen = 'PAUSED';
      this.cancelDrag();
      soundEngine.playUiTap();
      this.emitSnapshot();
    }
  }

  public resumeGame(): void {
    if (this.screen === 'PAUSED') {
      this.screen = 'PLAYING';
      this.lastTime = performance.now();
      soundEngine.playUiTap();
      this.emitSnapshot();
    }
  }

  public returnToTitle(): void {
    soundEngine.playUiTap();
    this.cancelDrag();
    this.screen = 'TITLE_MENU';
    this.rackCoins();
    this.placeStrikerOnBaseline();
    this.emitSnapshot();
  }

  public setNetworkCallbacks(cb: {
    onAim?: (strikerPos: number, aimAngle: number, pullPower: number, showAimPreview: boolean) => void;
    onFire?: (angle: number, power: number) => void;
  }): void {
    this.netCallbacks = cb;
  }

  public setOnlineMode(enabled: boolean, mySlotId: number | null): void {
    this.networkMode = enabled;
    this.mySlotId = mySlotId;
    if (!enabled) {
      this.cancelDrag();
    }
  }

  private canLocalAct(): boolean {
    if (this.screen !== 'PLAYING' || this.turnPhase !== 'aiming') return false;
    const current = this.getCurrentPlayer();
    if (!current || current.isBot) return false;
    if (this.networkMode && this.mySlotId !== current.id) return false;
    return true;
  }

  private emitThrottledAim(force = false): void {
    if (!this.networkMode || !this.canLocalAct()) return;
    const now = performance.now();
    if (!force && now - this.lastAimSendMs < 48) return;
    this.lastAimSendMs = now;
    this.netCallbacks.onAim?.(this.strikerPos, this.aimAngle, this.pullPower, this.showAimPreview);
  }

  public applyRemoteAim(
    slotId: number,
    strikerPos: number,
    aimAngle: number,
    pullPower: number,
    showAimPreview: boolean,
    strikerOverlapping: boolean
  ): void {
    if (!this.networkMode) return;
    const current = this.getCurrentPlayer();
    if (!current || current.id !== slotId) return;
    this.strikerPos = strikerPos;
    this.aimAngle = aimAngle;
    this.pullPower = pullPower;
    this.showAimPreview = showAimPreview;
    this.strikerOverlapping = strikerOverlapping;
    this.placeStrikerOnBaseline();
    this.emitSnapshot();
  }

  public applyNetworkFrame(frame: NetGameFrame): void {
    this.mode = frame.mode;
    this.playerCount = frame.playerCount;
    this.difficulty = frame.difficulty;
    this.turnPhase = frame.turnPhase;
    this.turnNumber = frame.turnNumber;
    this.queenHolderId = frame.queenHolderId;
    this.lastEvent = frame.lastEvent;
    this.lastEventTone = frame.lastEventTone;
    this.winnerIds = frame.winnerIds;
    this.winningTeam = frame.winningTeam;
    this.turnOrder = frame.players.map((p) => p.slotId);
    const turnIdx = this.turnOrder.indexOf(frame.currentTurnId);
    this.turnCursor = turnIdx >= 0 ? turnIdx : 0;

    this.players = frame.players.map((p) => ({
      id: p.slotId,
      label: p.label,
      name: p.name,
      isHost: p.isHost,
      seat: p.seat,
      color: p.color,
      darkColor: p.darkColor,
      isBot: p.isBot,
      score: p.score,
      coinsPocketed: p.coinsPocketed,
      queenPocketed: p.queenPocketed,
      fouls: p.fouls,
      assignedColor: p.assignedColor,
      teamIndex: p.teamIndex,
    }));

    // Don't overwrite local player's active aim angle/power while aiming
    const isMyAim = this.networkMode && frame.turnPhase === 'aiming' && frame.currentTurnId === this.mySlotId;
    if (!isMyAim) {
      this.strikerPos = frame.strikerPos;
      this.aimAngle = frame.aimAngle;
      this.pullPower = frame.pullPower;
      this.showAimPreview = frame.showAimPreview;
    }
    this.strikerOverlapping = frame.strikerOverlapping;

    this.coins = frame.coins.map((c) => ({
      ...c,
      radius: COIN_RADIUS,
      mass: 1,
    }));
    this.striker = {
      ...frame.striker,
      radius: STRIKER_RADIUS,
      mass: 1.72,
    };

    if (frame.status === 'GAME_OVER') {
      this.screen = 'GAME_OVER';
    } else if (frame.status === 'PLAYING') {
      this.screen = 'PLAYING';
    }

    // Play audio & visual particles for authoritative server events
    this.playNetworkEvents(frame.events);
    this.emitSnapshot();
  }

  private playNetworkEvents(events: NetGameEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'wood_hit') {
        soundEngine.playWoodHit(ev.intensity ?? 0.5, Boolean(ev.isStriker));
        if ((ev.intensity ?? 0) > 0.52) {
          this.shakeIntensity = Math.max(this.shakeIntensity, (ev.intensity ?? 0) * 4);
        }
      } else if (ev.type === 'rail_hit') {
        soundEngine.playRailHit(ev.intensity ?? 0.5);
      } else if (ev.type === 'flick') {
        soundEngine.playFlick(ev.intensity ?? 0.5);
      } else if (ev.type === 'pocket') {
        soundEngine.playPocket(Boolean(ev.isQueen));
        if (ev.x !== undefined && ev.y !== undefined) {
          this.spawnParticles(
            ev.x,
            ev.y,
            ev.isQueen ? '#ef4444' : '#fef3c7',
            ev.isQueen ? 18 : 10,
            0.9,
            0.022,
            0.5
          );
          if (ev.text) this.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#fef7e6');
        }
      } else if (ev.type === 'foul') {
        soundEngine.playFoul();
        this.shakeIntensity = 7;
        if (ev.x !== undefined && ev.y !== undefined && ev.text) {
          this.spawnPopup(ev.x, ev.y, ev.text, ev.color ?? '#fca5a5');
        }
      } else if (ev.type === 'win') {
        soundEngine.playWin();
      }
    }
  }

  /** External baseline slider control (-1..1) */
  public setStrikerPosition(normPos: number): void {
    if (!this.canLocalAct()) return;
    this.strikerPos = Math.max(-1, Math.min(1, normPos));
    this.placeStrikerOnBaseline();
    this.emitThrottledAim(true);
    this.emitSnapshot();
  }

  // ---------- Pointer / Slingshot input ----------

  private clientToBoard(clientX: number, clientY: number): { bx: number; by: number } {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    return {
      bx: (px - this.centerX) / this.boardHalfPx,
      by: (py - this.centerY) / this.boardHalfPx,
    };
  }

  public handlePointerDown(pointerId: number, clientX: number, clientY: number, pointerType?: string): void {
    if (!this.canLocalAct()) return;
    const current = this.getCurrentPlayer()!;

    soundEngine.unlock();
    const { bx, by } = this.clientToBoard(clientX, clientY);
    const distToStriker = Math.hypot(bx - this.striker.x, by - this.striker.y);

    // 1. Touch/click near striker -> classic Slingshot pull-back!
    if (distToStriker <= STRIKER_RADIUS * 2.9 && !this.strikerOverlapping) {
      this.isDraggingAim = true;
      this.aimMode = 'slingshot';
      this.dragPointerId = pointerId;
      this.pullPower = 0;
      this.showAimPreview = true;
      this.emitThrottledAim(true);
      this.emitSnapshot();
      return;
    }

    // 2. Quick-tap directly on own baseline (when far from striker) -> reposition striker
    const seat = current.seat;
    const onOwnLane =
      (seat === 'bottom' && Math.abs(by - BASELINE_OFFSET) < 0.14 && Math.abs(bx) <= BASELINE_HALF + 0.08) ||
      (seat === 'top' && Math.abs(by + BASELINE_OFFSET) < 0.14 && Math.abs(bx) <= BASELINE_HALF + 0.08) ||
      (seat === 'right' && Math.abs(bx - BASELINE_OFFSET) < 0.14 && Math.abs(by) <= BASELINE_HALF + 0.08) ||
      (seat === 'left' && Math.abs(bx + BASELINE_OFFSET) < 0.14 && Math.abs(by) <= BASELINE_HALF + 0.08);
    if (onOwnLane) {
      const coord = seat === 'bottom' || seat === 'top' ? bx : by;
      this.strikerPos = Math.max(-1, Math.min(1, coord / BASELINE_HALF));
      this.placeStrikerOnBaseline();
      this.emitThrottledAim(true);
      this.emitSnapshot();
      return;
    }

    // 3. Direct Aim & Charge (super natural on laptop mouse/trackpad & tablets!)
    if (!this.strikerOverlapping && Math.abs(bx) <= BOARD_HALF + 0.25 && Math.abs(by) <= BOARD_HALF + 0.25) {
      this.isDraggingAim = true;
      this.aimMode = 'direct';
      this.dragPointerId = pointerId;
      this.isChargingDirect = true;
      this.chargeDir = 1;
      this.aimAngle = Math.atan2(by - this.striker.y, bx - this.striker.x);
      this.pullPower = pointerType === 'mouse' ? 0.12 : 0.15;
      this.showAimPreview = true;
      this.emitThrottledAim(true);
      this.emitSnapshot();
    }
  }

  public handlePointerMove(pointerId: number, clientX: number, clientY: number): void {
    if (!this.canLocalAct()) return;

    const { bx, by } = this.clientToBoard(clientX, clientY);

    // Passive hover on laptop shows live aim line toward cursor!
    if (!this.isDraggingAim) {
      const dist = Math.hypot(bx - this.striker.x, by - this.striker.y);
      if (dist > 0.06 && Math.abs(bx) <= BOARD_HALF + 0.2 && Math.abs(by) <= BOARD_HALF + 0.2) {
        this.aimAngle = Math.atan2(by - this.striker.y, bx - this.striker.x);
        this.showAimPreview = true;
        this.emitThrottledAim(false);
      }
      return;
    }

    if (this.dragPointerId !== pointerId) return;

    if (this.aimMode === 'direct') {
      const dist = Math.hypot(bx - this.striker.x, by - this.striker.y);
      if (dist > 0.05) {
        this.aimAngle = Math.atan2(by - this.striker.y, bx - this.striker.x);
        this.emitThrottledAim(false);
      }
      return;
    }

    // Slingshot vector: pulling back shoots in the opposite direction
    const pullX = this.striker.x - bx;
    const pullY = this.striker.y - by;
    const pullDist = Math.hypot(pullX, pullY);

    if (pullDist < MIN_PULL_DIST) {
      this.pullPower = 0;
    } else {
      this.aimAngle = Math.atan2(pullY, pullX);
      this.pullPower = Math.min(1, (pullDist - MIN_PULL_DIST) / (MAX_PULL_DIST - MIN_PULL_DIST));
    }
    this.emitThrottledAim(false);
  }

  public handlePointerUp(pointerId: number): void {
    if (!this.isDraggingAim || this.dragPointerId !== pointerId) return;
    const shouldFire = this.pullPower > 0.05 && !this.strikerOverlapping;
    const power = this.pullPower;
    const angle = this.aimAngle;
    this.cancelDrag();

    if (shouldFire) {
      this.fireStriker(angle, power);
    } else {
      this.emitSnapshot();
    }
  }

  public setKeyState(code: string, pressed: boolean): void {
    this.heldKeys[code] = pressed;
    if (!this.canLocalAct()) return;

    if (code === 'Space') {
      if (pressed && !this.isChargingKey && !this.strikerOverlapping) {
        soundEngine.unlock();
        this.isChargingKey = true;
        this.chargeDir = 1;
        this.pullPower = 0.14;
        this.showAimPreview = true;
        this.emitSnapshot();
      } else if (!pressed && this.isChargingKey) {
        const power = this.pullPower;
        const angle = this.aimAngle;
        this.isChargingKey = false;
        this.pullPower = 0;
        if (power > 0.06 && !this.strikerOverlapping) {
          this.fireStriker(angle, power);
        }
      }
    }
  }

  public cancelDrag(): void {
    this.isDraggingAim = false;
    this.isChargingDirect = false;
    this.isChargingKey = false;
    this.dragPointerId = null;
    this.pullPower = 0;
    this.heldKeys = {};
  }

  // ---------- Setup & Turn Flow ----------

  private setupPlayers(): void {
    const list: PlayerState[] = [];
    for (let i = 0; i < this.playerCount; i++) {
      const slot = BASE_PLAYER_SLOTS[i];
      const seat = getSeatForPlayer(i, this.playerCount);
      const isClassic = this.mode === 'classic';
      const team = getClassicTeam(i, this.playerCount);
      list.push({
        id: i,
        label: slot.label,
        seat,
        color: slot.color,
        darkColor: slot.darkColor,
        isBot: Boolean(this.botFlags[i]),
        score: 0,
        coinsPocketed: 0,
        queenPocketed: false,
        fouls: 0,
        assignedColor: isClassic ? team : 'any',
        teamIndex: isClassic ? (team === 'white' ? 0 : 1) : null,
      });
    }
    this.players = list;
  }

  private rackCoins(): void {
    this.coins = [];
    let id = 1;
    // Center Queen (Merah)
    this.coins.push({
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

    // Inner ring of 6 alternating coins
    const r1 = COIN_RADIUS * 2.08;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      this.coins.push({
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

    // Outer ring of 12 alternating coins
    const r2 = COIN_RADIUS * 4.05;
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const isCorner = i % 2 === 0;
      const rad = isCorner ? r2 : COIN_RADIUS * 3.55;
      this.coins.push({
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
  }

  private getCurrentPlayer(): PlayerState | undefined {
    const pid = this.turnOrder[this.turnCursor] ?? 0;
    return this.players[pid];
  }

  private beginTurn(): void {
    this.pocketedThisTurn = [];
    this.strikerFoulThisTurn = false;
    this.striker.pocketed = false;
    this.striker.sinking = false;
    this.striker.sinkProgress = 0;
    this.striker.vx = 0;
    this.striker.vy = 0;
    this.strikerPos = 0;
    this.pullPower = 0;
    this.isDraggingAim = false;
    this.dragPointerId = null;

    const current = this.getCurrentPlayer();
    if (!current) return;

    // Default forward aim toward center
    this.aimAngle =
      current.seat === 'bottom'
        ? -Math.PI / 2
        : current.seat === 'top'
          ? Math.PI / 2
          : current.seat === 'right'
            ? Math.PI
            : 0;

    this.placeStrikerOnBaseline();

    // Auto-nudge slightly if center baseline is blocked by a coin
    if (this.strikerOverlapping) {
      for (const offset of [0.22, -0.22, 0.44, -0.44, 0.66, -0.66, 0.88, -0.88]) {
        this.strikerPos = offset;
        this.placeStrikerOnBaseline();
        if (!this.strikerOverlapping) break;
      }
    }

    if (current.isBot) {
      this.turnPhase = 'bot_thinking';
      this.botStage = 'plan';
      this.botPlan = null;
      this.botStageTimer = 0.45;
    } else {
      this.turnPhase = 'aiming';
    }
  }

  private placeStrikerOnBaseline(): void {
    const current = this.getCurrentPlayer();
    const seat: SeatSide = current ? current.seat : 'bottom';
    const d = this.strikerPos * BASELINE_HALF;
    if (seat === 'bottom') {
      this.striker.x = d;
      this.striker.y = BASELINE_OFFSET;
    } else if (seat === 'top') {
      this.striker.x = d;
      this.striker.y = -BASELINE_OFFSET;
    } else if (seat === 'right') {
      this.striker.x = BASELINE_OFFSET;
      this.striker.y = d;
    } else {
      this.striker.x = -BASELINE_OFFSET;
      this.striker.y = d;
    }

    // Check overlap with existing active coins
    this.strikerOverlapping = this.coins.some(
      (c) =>
        !c.pocketed &&
        !c.sinking &&
        Math.hypot(c.x - this.striker.x, c.y - this.striker.y) < c.radius + STRIKER_RADIUS - 0.004
    );
  }

  private fireStriker(angle: number, power: number): void {
    if (this.networkMode) {
      this.pullPower = 0;
      this.isDraggingAim = false;
      this.isChargingDirect = false;
      this.isChargingKey = false;
      this.netCallbacks.onFire?.(angle, power);
      return;
    }
    const speed = (0.32 + power * 0.68) * MAX_POWER_SPEED;
    this.striker.vx = Math.cos(angle) * speed;
    this.striker.vy = Math.sin(angle) * speed;
    this.turnPhase = 'moving';
    this.pullPower = 0;
    this.isDraggingAim = false;
    soundEngine.playFlick(power);
    this.spawnParticles(
      this.striker.x - Math.cos(angle) * STRIKER_RADIUS,
      this.striker.y - Math.sin(angle) * STRIKER_RADIUS,
      '#fef3c7',
      6,
      0.55,
      0.015,
      0.24
    );
    this.emitSnapshot();
  }

  // ---------- Return coin to center (foul / uncovered queen) ----------

  private returnCoinToCenter(kind: 'white' | 'black' | 'queen'): void {
    const candidate = this.coins.find((c) => c.pocketed && c.kind === kind);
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
        const clear = this.coins.every(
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
    this.spawnPopup(tx, ty, 'Kembali', '#fde68a');
  }

  // ---------- End of Turn Rules ----------

  private evaluateTurnEnd(): void {
    const player = this.getCurrentPlayer();
    if (!player) return;

    let keepTurn = false;
    const isClassic = this.mode === 'classic';
    const ownColor = player.assignedColor;

    // Count what got pocketed
    const gotWhite = this.pocketedThisTurn.filter((k) => k === 'white').length;
    const gotBlack = this.pocketedThisTurn.filter((k) => k === 'black').length;
    const gotQueen = this.pocketedThisTurn.includes('queen');

    if (this.strikerFoulThisTurn) {
      player.fouls += 1;
      soundEngine.playFoul();
      this.shakeIntensity = 7;

      // Penalty: return 1 coin (or deduct 10 points if none yet)
      if (isClassic) {
        const returnKind: 'white' | 'black' = ownColor === 'black' ? 'black' : 'white';
        const hadOwn = this.coins.some((c) => c.pocketed && c.kind === returnKind);
        if (hadOwn) {
          this.returnCoinToCenter(returnKind);
        }
      } else {
        player.score = Math.max(0, player.score - 10);
      }

      if (gotQueen || this.queenPendingCover) {
        this.returnCoinToCenter('queen');
        this.queenPendingCover = false;
        this.queenHolderId = null;
      }

      this.lastEvent = `FOUL! ${player.label} gaco masuk`;
      this.lastEventTone = 'foul';
      keepTurn = false;
    } else if (!isClassic) {
      // POINTS MODE (2–4 players, free-for-all)
      let gained = 0;
      if (gotWhite > 0) gained += gotWhite * COIN_POINTS.white;
      if (gotBlack > 0) gained += gotBlack * COIN_POINTS.black;
      if (gotQueen) {
        gained += COIN_POINTS.queen;
        player.queenPocketed = true;
        this.queenHolderId = player.id;
        this.totalQueensThisMatch += 1;
      }
      if (gained > 0) {
        player.score += gained;
        player.coinsPocketed += gotWhite + gotBlack + (gotQueen ? 1 : 0);
        keepTurn = true;
        this.lastEvent = gotQueen
          ? `${player.label} dapat Raja! +${gained}`
          : `${player.label} +${gained} poin`;
        this.lastEventTone = gotQueen ? 'queen' : 'good';
      } else {
        this.lastEvent = null;
      }
    } else {
      // CLASSIC MODE (Putih vs Hitam)
      const scoredOwn = ownColor === 'white' ? gotWhite : gotBlack;
      const scoredEnemy = ownColor === 'white' ? gotBlack : gotWhite;

      if (gotWhite > 0 || gotBlack > 0) {
        this.players.forEach((p) => {
          if (p.teamIndex === player.teamIndex) {
            p.score += scoredOwn;
          }
        });
      }

      if (gotQueen) {
        this.queenPendingCover = true;
        this.queenHolderId = player.id;
        if (scoredOwn > 0) {
          // Instant cover on same shot!
          this.queenPendingCover = false;
          player.queenPocketed = true;
          this.totalQueensThisMatch += 1;
          this.lastEvent = `${player.label} Raja tertutup!`;
          this.lastEventTone = 'queen';
        } else {
          this.lastEvent = `Raja masuk! ${player.label} wajib tutup`;
          this.lastEventTone = 'queen';
        }
        keepTurn = true;
      } else if (this.queenPendingCover && this.queenHolderId === player.id) {
        if (scoredOwn > 0) {
          this.queenPendingCover = false;
          player.queenPocketed = true;
          this.totalQueensThisMatch += 1;
          this.lastEvent = `Raja sukses ditutup ${player.label}!`;
          this.lastEventTone = 'queen';
          keepTurn = true;
        } else {
          this.returnCoinToCenter('queen');
          this.queenPendingCover = false;
          this.queenHolderId = null;
          this.lastEvent = 'Gagal tutup, Raja kembali!';
          this.lastEventTone = 'foul';
          keepTurn = false;
        }
      } else if (scoredOwn > 0) {
        player.coinsPocketed += scoredOwn;
        keepTurn = true;
        this.lastEvent = `${player.label} masuk +${scoredOwn}! Lanjut`;
        this.lastEventTone = 'good';
      } else if (scoredEnemy > 0) {
        this.lastEvent = `${player.label} bantu lawan!`;
        this.lastEventTone = 'neutral';
        keepTurn = false;
      } else {
        this.lastEvent = null;
      }
    }

    // Check victory condition
    const whiteLeft = this.coins.filter((c) => !c.pocketed && c.kind === 'white').length;
    const blackLeft = this.coins.filter((c) => !c.pocketed && c.kind === 'black').length;
    const queenLeft = this.coins.some((c) => !c.pocketed && c.kind === 'queen');

    if (isClassic) {
      if (whiteLeft === 0 || blackLeft === 0) {
        this.winningTeam = whiteLeft === 0 ? 'white' : 'black';
        this.winnerIds = this.players
          .filter((p) => p.assignedColor === this.winningTeam)
          .map((p) => p.id);
        this.finishMatch();
        return;
      }
    } else if (whiteLeft === 0 && blackLeft === 0 && !queenLeft) {
      const topScore = Math.max(...this.players.map((p) => p.score));
      this.winnerIds = this.players.filter((p) => p.score === topScore).map((p) => p.id);
      this.finishMatch();
      return;
    }

    // Advance or keep turn
    if (!keepTurn) {
      this.turnCursor = (this.turnCursor + 1) % this.turnOrder.length;
    }
    this.turnNumber += 1;
    this.beginTurn();
    this.emitSnapshot();
  }

  private finishMatch(): void {
    this.screen = 'GAME_OVER';
    const bestScore = Math.max(...this.players.map((p) => p.score), 0);
    recordCarromMatch(bestScore, this.totalQueensThisMatch);
    soundEngine.playWin();
    this.emitSnapshot();
  }

  // ---------- Smart Bot AI ----------

  private updateBot(dt: number): void {
    const player = this.getCurrentPlayer();
    if (!player || !player.isBot) return;

    if (this.botStage === 'plan') {
      this.botStageTimer -= dt;
      if (this.botStageTimer <= 0) {
        this.botPlan = this.computeBotShot(player);
        this.botStartPos = this.strikerPos;
        this.botStage = 'slide';
        this.botStageTimer = 0.42;
      }
    } else if (this.botStage === 'slide' && this.botPlan) {
      this.botStageTimer -= dt;
      const t = Math.max(0, Math.min(1, 1 - this.botStageTimer / 0.42));
      const ease = 1 - Math.pow(1 - t, 3);
      this.strikerPos = this.botStartPos + (this.botPlan.targetBaselinePos - this.botStartPos) * ease;
      this.placeStrikerOnBaseline();
      if (this.botStageTimer <= 0) {
        this.aimAngle = this.botPlan.aimAngle;
        this.pullPower = 0;
        this.botStage = 'pull';
        this.botStageTimer = 0.46;
      }
    } else if (this.botStage === 'pull' && this.botPlan) {
      this.botStageTimer -= dt;
      const t = Math.max(0, Math.min(1, 1 - this.botStageTimer / 0.46));
      this.aimAngle = this.botPlan.aimAngle;
      this.pullPower = this.botPlan.power * t;
      if (this.botStageTimer <= 0) {
        const plan = this.botPlan;
        this.botPlan = null;
        this.fireStriker(plan.aimAngle, plan.power);
      }
    }
  }

  private getBaselineCoords(seat: SeatSide, normPos: number): { x: number; y: number } {
    const d = normPos * BASELINE_HALF;
    if (seat === 'bottom') return { x: d, y: BASELINE_OFFSET };
    if (seat === 'top') return { x: d, y: -BASELINE_OFFSET };
    if (seat === 'right') return { x: BASELINE_OFFSET, y: d };
    return { x: -BASELINE_OFFSET, y: d };
  }

  private computeBotShot(player: PlayerState): BotPlan {
    const seat = player.seat;
    const targets = this.coins.filter((c) => {
      if (c.pocketed || c.sinking) return false;
      if (this.mode === 'classic') {
        if (this.queenPendingCover && this.queenHolderId === player.id) {
          return c.kind === player.assignedColor;
        }
        return c.kind === player.assignedColor || c.kind === 'queen';
      }
      return true;
    });

    const sampleCount = this.difficulty === 'hard' ? 11 : this.difficulty === 'medium' ? 7 : 5;
    const angleNoise =
      this.difficulty === 'easy' ? 0.14 : this.difficulty === 'medium' ? 0.045 : 0.012;

    let bestScore = -Infinity;
    let bestPlan: BotPlan | null = null;

    for (let s = 0; s < sampleCount; s++) {
      const normPos = -0.9 + (s / (sampleCount - 1)) * 1.8;
      const origin = this.getBaselineCoords(seat, normPos);

      // Skip overlapping striker positions
      const blockedStart = this.coins.some(
        (c) => !c.pocketed && !c.sinking && Math.hypot(c.x - origin.x, c.y - origin.y) < COIN_RADIUS + STRIKER_RADIUS + 0.006
      );
      if (blockedStart) continue;

      for (const coin of targets) {
        const coinValue = coin.kind === 'queen' ? 2.4 : coin.kind === 'black' ? 1.5 : 1.0;

        for (const pk of POCKETS) {
          // Vector from coin to pocket
          const cpx = pk.x - coin.x;
          const cpy = pk.y - coin.y;
          const cpDist = Math.hypot(cpx, cpy);
          if (cpDist < 0.06) continue;
          const ucx = cpx / cpDist;
          const ucy = cpy / cpDist;

          // Ghost ball impact point
          const hitDist = COIN_RADIUS + STRIKER_RADIUS;
          const gx = coin.x - ucx * hitDist;
          const gy = coin.y - ucy * hitDist;

          // Vector from striker to ghost ball
          const sgx = gx - origin.x;
          const sgy = gy - origin.y;
          const sgDist = Math.hypot(sgx, sgy);
          if (sgDist < 0.12) continue;
          const usx = sgx / sgDist;
          const usy = sgy / sgDist;

          // Cut alignment (1 = straight shot, < 0.35 = too steep)
          const alignment = usx * ucx + usy * ucy;
          if (alignment < 0.36) continue;

          // Check path clear from striker to ghost ball
          const pathBlocked = this.isSegmentBlocked(
            origin.x,
            origin.y,
            gx,
            gy,
            COIN_RADIUS + STRIKER_RADIUS - 0.008,
            coin.id
          );
          if (pathBlocked) continue;

          // Check path clear from coin to pocket
          const pocketBlocked = this.isSegmentBlocked(
            coin.x,
            coin.y,
            pk.x,
            pk.y,
            COIN_RADIUS * 1.9,
            coin.id
          );

          const rawScore =
            coinValue * 3.0 +
            alignment * 2.8 -
            sgDist * 0.55 -
            cpDist * 0.45 -
            (pocketBlocked ? 3.2 : 0);

          if (rawScore > bestScore) {
            bestScore = rawScore;
            const idealPower = Math.max(0.45, Math.min(0.95, 0.36 + (sgDist + cpDist) * 0.32));
            bestPlan = {
              targetBaselinePos: normPos,
              aimAngle: Math.atan2(usy, usx),
              power: idealPower,
            };
          }
        }
      }
    }

    if (!bestPlan) {
      // Fallback: aim briskly at nearest target coin to break cluster
      const fallbackCoin = targets[0] ?? this.coins.find((c) => !c.pocketed);
      const origin = this.getBaselineCoords(seat, 0);
      const angle = fallbackCoin
        ? Math.atan2(fallbackCoin.y - origin.y, fallbackCoin.x - origin.x)
        : seat === 'bottom'
          ? -Math.PI / 2
          : seat === 'top'
            ? Math.PI / 2
            : seat === 'right'
              ? Math.PI
              : 0;
      return {
        targetBaselinePos: 0,
        aimAngle: angle + (Math.random() - 0.5) * 0.08,
        power: 0.85,
      };
    }

    return {
      targetBaselinePos: bestPlan.targetBaselinePos,
      aimAngle: bestPlan.aimAngle + (Math.random() - 0.5) * 2 * angleNoise,
      power: Math.max(0.38, Math.min(1, bestPlan.power + (Math.random() - 0.5) * angleNoise)),
    };
  }

  private isSegmentBlocked(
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
    for (const c of this.coins) {
      if (c.pocketed || c.sinking || c.id === ignoreId) continue;
      const t = Math.max(0, Math.min(1, ((c.x - x1) * dx + (c.y - y1) * dy) / lenSq));
      const px = x1 + t * dx;
      const py = y1 + t * dy;
      if (Math.hypot(c.x - px, c.y - py) < clearance) return true;
    }
    return false;
  }

  // ---------- Simulation Update ----------

  private update(dt: number): void {
    this.clock += dt;
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 26);
    this.updateParticles(dt);
    this.updatePopups(dt);

    if (this.screen !== 'PLAYING') return;

    if (this.turnPhase === 'bot_thinking') {
      if (!this.networkMode) this.updateBot(dt);
      return;
    }

    if (this.turnPhase === 'aiming') {
      if (this.canLocalAct()) {
        // Smooth keyboard striker sliding
        const moveLeft = this.heldKeys['ArrowLeft'] || this.heldKeys['KeyA'];
        const moveRight = this.heldKeys['ArrowRight'] || this.heldKeys['KeyD'];
        let dirty = false;
        if (moveLeft || moveRight) {
          const dir = (moveRight ? 1 : 0) - (moveLeft ? 1 : 0);
          this.strikerPos = Math.max(-1, Math.min(1, this.strikerPos + dir * dt * 1.15));
          this.placeStrikerOnBaseline();
          this.showAimPreview = true;
          dirty = true;
        }
        // Smooth keyboard aim rotation
        const rotL = this.heldKeys['ArrowUp'] || this.heldKeys['KeyW'];
        const rotR = this.heldKeys['ArrowDown'] || this.heldKeys['KeyS'];
        if (rotL || rotR) {
          const dir = (rotR ? 1 : 0) - (rotL ? 1 : 0);
          this.aimAngle += dir * dt * 1.85;
          this.showAimPreview = true;
          dirty = true;
        }
        // Ping-pong power charging when holding mouse direct-aim or Space key
        if (this.isChargingDirect || this.isChargingKey) {
          this.pullPower += this.chargeDir * dt * 1.18;
          if (this.pullPower >= 1) {
            this.pullPower = 1;
            this.chargeDir = -1;
          } else if (this.pullPower <= 0.1) {
            this.pullPower = 0.1;
            this.chargeDir = 1;
          }
          dirty = true;
        }
        if (dirty) this.emitThrottledAim(false);
      }
      return;
    }

    if (this.turnPhase === 'moving' || this.turnPhase === 'settling') {
      if (this.networkMode) {
        // Smoothly extrapolate between 25Hz server authoritative frames
        for (const c of this.coins) {
          if (c.pocketed || c.sinking) continue;
          c.x += c.vx * dt;
          c.y += c.vy * dt;
        }
        if (!this.striker.pocketed && !this.striker.sinking) {
          this.striker.x += this.striker.vx * dt;
          this.striker.y += this.striker.vy * dt;
        }
        return;
      }
      this.stepPhysics(dt);
      this.updateSinkingCoins(dt);

      const allStopped = this.areAllBodiesStopped();
      if (allStopped) {
        if (this.turnPhase === 'moving') {
          this.turnPhase = 'settling';
          this.settleTimer = 0.28;
        } else {
          this.settleTimer -= dt;
          if (this.settleTimer <= 0) {
            this.evaluateTurnEnd();
          }
        }
      }
    }
  }

  private stepPhysics(dt: number): void {
    const subDt = dt / SUBSTEPS;
    const bodies: CoinEntity[] = [...this.coins, this.striker];

    for (let step = 0; step < SUBSTEPS; step++) {
      // Integrate + powdered wood friction
      for (const b of bodies) {
        if (b.pocketed || b.sinking) continue;
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        const spd = Math.hypot(b.vx, b.vy);
        if (spd > 0.0001) {
          // Combined exponential + gentle linear stop for authentic carrom powder feel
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

        // Wall rebounds against rosewood inner rail
        const minC = -BOARD_HALF + b.radius;
        const maxC = BOARD_HALF - b.radius;
        const wallRestitution = 0.78;
        if (b.x < minC) {
          b.x = minC;
          if (b.vx < 0) {
            const hit = Math.min(1, Math.abs(b.vx) / 2.2);
            b.vx = -b.vx * wallRestitution;
            if (hit > 0.14) soundEngine.playRailHit(hit);
          }
        } else if (b.x > maxC) {
          b.x = maxC;
          if (b.vx > 0) {
            const hit = Math.min(1, Math.abs(b.vx) / 2.2);
            b.vx = -b.vx * wallRestitution;
            if (hit > 0.14) soundEngine.playRailHit(hit);
          }
        }
        if (b.y < minC) {
          b.y = minC;
          if (b.vy < 0) {
            const hit = Math.min(1, Math.abs(b.vy) / 2.2);
            b.vy = -b.vy * wallRestitution;
            if (hit > 0.14) soundEngine.playRailHit(hit);
          }
        } else if (b.y > maxC) {
          b.y = maxC;
          if (b.vy > 0) {
            const hit = Math.min(1, Math.abs(b.vy) / 2.2);
            b.vy = -b.vy * wallRestitution;
            if (hit > 0.14) soundEngine.playRailHit(hit);
          }
        }

        // Corner pocket capture check
        for (const pk of POCKETS) {
          const pd = Math.hypot(b.x - pk.x, b.y - pk.y);
          if (pd < POCKET_RADIUS * 0.96) {
            b.sinking = true;
            b.sinkTargetX = pk.x;
            b.sinkTargetY = pk.y;
            b.sinkProgress = 0;
            b.vx = 0;
            b.vy = 0;
            if (b.kind === 'striker') {
              this.strikerFoulThisTurn = true;
              soundEngine.playFoul();
              this.spawnPopup(pk.x, pk.y, 'FOUL!', '#fca5a5');
            } else {
              this.pocketedThisTurn.push(b.kind);
              const isQ = b.kind === 'queen';
              soundEngine.playPocket(isQ);
              this.spawnParticles(
                pk.x,
                pk.y,
                isQ ? '#ef4444' : b.kind === 'white' ? '#fef3c7' : '#fbbf24',
                isQ ? 18 : 10,
                0.9,
                0.022,
                0.5
              );
              const txt =
                this.mode === 'points'
                  ? `+${COIN_POINTS[b.kind]}`
                  : isQ
                    ? 'RAJA!'
                    : 'MASUK!';
              this.spawnPopup(pk.x, pk.y, txt, isQ ? '#fde047' : '#fef7e6');
            }
            this.emitSnapshot();
            break;
          }
        }
      }

      // Pairwise elastic coin collisions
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
            const invMassA = 1 / a.mass;
            const invMassB = 1 / b.mass;
            const invSum = invMassA + invMassB;

            // Positional correction
            a.x -= nx * overlap * (invMassA / invSum);
            a.y -= ny * overlap * (invMassA / invSum);
            b.x += nx * overlap * (invMassB / invSum);
            b.y += ny * overlap * (invMassB / invSum);

            // Relative velocity along normal
            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const velAlongNormal = rvx * nx + rvy * ny;
            if (velAlongNormal < 0) {
              const restitution = 0.85;
              const jImp = (-(1 + restitution) * velAlongNormal) / invSum;
              a.vx -= jImp * invMassA * nx;
              a.vy -= jImp * invMassA * ny;
              b.vx += jImp * invMassB * nx;
              b.vy += jImp * invMassB * ny;

              const intensity = Math.min(1, Math.abs(velAlongNormal) / 2.2);
              if (intensity > 0.1) {
                soundEngine.playWoodHit(intensity, a.kind === 'striker' || b.kind === 'striker');
                if (intensity > 0.52) {
                  this.shakeIntensity = Math.max(this.shakeIntensity, intensity * 4);
                  this.spawnParticles(
                    (a.x + b.x) / 2,
                    (a.y + b.y) / 2,
                    '#fef3c7',
                    4,
                    0.5,
                    0.012,
                    0.22
                  );
                }
              }
            }
          }
        }
      }
    }
  }

  private updateSinkingCoins(dt: number): void {
    const bodies: CoinEntity[] = [...this.coins, this.striker];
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

  private areAllBodiesStopped(): boolean {
    const check = (b: CoinEntity) =>
      b.pocketed || (!b.sinking && Math.hypot(b.vx, b.vy) < 0.012);
    return check(this.striker) && this.coins.every(check);
  }

  private spawnParticles(
    x: number,
    y: number,
    color: string,
    count: number,
    speed: number,
    size: number,
    life: number
  ): void {
    let n = 0;
    for (let i = 0; i < this.particles.length && n < count; i++) {
      const pt = this.particles[i];
      if (!pt.active) {
        const a = Math.random() * Math.PI * 2;
        const spd = speed * (0.4 + Math.random() * 0.8);
        pt.active = true;
        pt.x = x;
        pt.y = y;
        pt.vx = Math.cos(a) * spd;
        pt.vy = Math.sin(a) * spd;
        pt.size = size * (0.7 + Math.random() * 0.6);
        pt.maxLife = life;
        pt.life = life;
        pt.color = color;
        n++;
      }
    }
  }

  private spawnPopup(x: number, y: number, text: string, color: string): void {
    this.popups.push({
      x: x * 0.85,
      y: y * 0.85,
      vy: -0.35,
      text,
      color,
      life: 0.95,
      maxLife: 0.95,
    });
  }

  private updateParticles(dt: number): void {
    for (const pt of this.particles) {
      if (!pt.active) continue;
      pt.life -= dt;
      if (pt.life <= 0) {
        pt.active = false;
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= Math.pow(0.2, dt);
      pt.vy *= Math.pow(0.2, dt);
    }
  }

  private updatePopups(dt: number): void {
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.life -= dt;
      pp.y += pp.vy * dt;
      pp.vy *= Math.pow(0.25, dt);
      if (pp.life <= 0) this.popups.splice(i, 1);
    }
  }

  private emitSnapshot(): void {
    const current = this.getCurrentPlayer();
    const playerSnaps: PlayerSnapshot[] = this.players.map((p) => ({
      id: p.id,
      label: p.label,
      name: p.name,
      isHost: p.isHost,
      seat: p.seat,
      color: p.color,
      darkColor: p.darkColor,
      isBot: p.isBot,
      score: p.score,
      coinsPocketed: p.coinsPocketed,
      queenPocketed: p.queenPocketed,
      fouls: p.fouls,
      assignedColor: p.assignedColor,
      teamIndex: p.teamIndex,
    }));

    this.onSnapshot({
      screen: this.screen,
      mode: this.mode,
      playerCount: this.playerCount,
      difficulty: this.difficulty,
      currentTurnId: current?.id ?? 0,
      turnPhase: this.turnPhase,
      strikerPos: this.strikerPos,
      strikerOverlapping: this.strikerOverlapping,
      pullPower: this.pullPower,
      whiteLeft: this.coins.filter((c) => !c.pocketed && c.kind === 'white').length,
      blackLeft: this.coins.filter((c) => !c.pocketed && c.kind === 'black').length,
      queenLeft: this.coins.some((c) => !c.pocketed && c.kind === 'queen'),
      queenHolderId: this.queenHolderId,
      lastEvent: this.lastEvent,
      lastEventTone: this.lastEventTone,
      players: playerSnaps,
      winnerIds: this.winnerIds,
      winningTeam: this.winningTeam,
      muted: soundEngine.isMuted(),
      turnNumber: this.turnNumber,
    });
  }

  // ---------- Rendering ----------

  private toPxX(bx: number): number {
    return this.centerX + bx * this.boardHalfPx;
  }

  private toPxY(by: number): number {
    return this.centerY + by * this.boardHalfPx;
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    const sx = this.shakeIntensity > 0.1 ? (Math.random() - 0.5) * this.shakeIntensity : 0;
    const sy = this.shakeIntensity > 0.1 ? (Math.random() - 0.5) * this.shakeIntensity : 0;

    ctx.save();
    ctx.translate(sx, sy);

    this.drawBoard(ctx);
    this.drawAimGuide(ctx);
    this.drawCoins(ctx);
    if (this.screen !== 'TITLE_MENU') {
      this.drawStriker(ctx);
    }
    this.drawParticles(ctx);
    this.drawPopups(ctx);

    ctx.restore();
  }

  private drawBoard(ctx: CanvasRenderingContext2D): void {
    const h = this.boardHalfPx;
    const cx = this.centerX;
    const cy = this.centerY;
    const frameThick = Math.max(14, h * 0.125);
    const outerR = Math.max(16, h * 0.11);

    // Table drop shadow
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - h - frameThick, cy - h - frameThick + 8, (h + frameThick) * 2, (h + frameThick) * 2, outerR);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.fill();
    ctx.restore();

    // Rich dark rosewood outer frame
    const frameGrad = ctx.createLinearGradient(cx - h - frameThick, cy - h - frameThick, cx + h + frameThick, cy + h + frameThick);
    frameGrad.addColorStop(0, '#5a321f');
    frameGrad.addColorStop(0.5, '#3b1e12');
    frameGrad.addColorStop(1, '#271209');
    ctx.beginPath();
    ctx.roundRect(cx - h - frameThick, cy - h - frameThick, (h + frameThick) * 2, (h + frameThick) * 2, outerR);
    ctx.fillStyle = frameGrad;
    ctx.fill();

    // Subtle brass corner pin bevel lines
    ctx.strokeStyle = 'rgba(214, 169, 94, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Pale honey birch playable surface
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - h, cy - h, h * 2, h * 2, Math.max(10, h * 0.06));
    ctx.clip();

    if (this.woodImg) {
      ctx.drawImage(this.woodImg, cx - h, cy - h, h * 2, h * 2);
    } else if (this.woodPattern) {
      ctx.fillStyle = this.woodPattern;
      ctx.fillRect(cx - h, cy - h, h * 2, h * 2);
    } else {
      ctx.fillStyle = '#efd6a8';
      ctx.fillRect(cx - h, cy - h, h * 2, h * 2);
    }

    // Subtle satin warm center vignette
    const boardGlow = ctx.createRadialGradient(cx, cy - h * 0.1, h * 0.1, cx, cy, h * 1.42);
    boardGlow.addColorStop(0, 'rgba(255, 248, 225, 0.24)');
    boardGlow.addColorStop(0.7, 'rgba(235, 200, 145, 0.04)');
    boardGlow.addColorStop(1, 'rgba(80, 42, 18, 0.24)');
    ctx.fillStyle = boardGlow;
    ctx.fillRect(cx - h, cy - h, h * 2, h * 2);

    // Classic Center Carrom Star & Circles
    ctx.save();
    ctx.translate(cx, cy);
    // Outer ring
    ctx.beginPath();
    ctx.arc(0, 0, h * 0.285, 0, Math.PI * 2);
    ctx.strokeStyle = '#261710';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    // Red middle ring
    ctx.beginPath();
    ctx.arc(0, 0, h * 0.258, 0, Math.PI * 2);
    ctx.strokeStyle = '#b91c1c';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // 8-point subtle compass star
    for (let i = 0; i < 8; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 4);
      ctx.beginPath();
      ctx.moveTo(0, -h * 0.245);
      ctx.lineTo(h * 0.042, -h * 0.065);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? 'rgba(185, 28, 28, 0.7)' : 'rgba(38, 23, 16, 0.72)';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -h * 0.245);
      ctx.lineTo(-h * 0.042, -h * 0.065);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? 'rgba(38, 23, 16, 0.72)' : 'rgba(185, 28, 28, 0.7)';
      ctx.fill();
      ctx.restore();
    }
    // Center red medallion
    ctx.beginPath();
    ctx.arc(0, 0, COIN_RADIUS * h * 1.15, 0, Math.PI * 2);
    ctx.fillStyle = '#b91c1c';
    ctx.fill();
    ctx.strokeStyle = '#261710';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    // 4 Diagonal Foul/Aim Arrows pointing to corner pockets
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((i * Math.PI) / 2 + Math.PI / 4);
      ctx.beginPath();
      ctx.moveTo(0, -h * 0.36);
      ctx.lineTo(0, -h * 0.92);
      ctx.strokeStyle = '#261710';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      // Small arc near center
      ctx.beginPath();
      ctx.arc(0, -h * 0.48, h * 0.075, -Math.PI * 0.8, -Math.PI * 0.2);
      ctx.strokeStyle = '#261710';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      // Arrowhead near pocket
      ctx.beginPath();
      ctx.moveTo(0, -h * 0.96);
      ctx.lineTo(-5, -h * 0.9);
      ctx.lineTo(5, -h * 0.9);
      ctx.closePath();
      ctx.fillStyle = '#b91c1c';
      ctx.fill();
      ctx.restore();
    }

    // 4 Side Baselines (highlight active player's baseline!)
    const activePlayer = this.getCurrentPlayer();
    const seats: SeatSide[] = ['bottom', 'top', 'right', 'left'];
    for (const seat of seats) {
      const isTurn = this.screen === 'PLAYING' && activePlayer?.seat === seat;
      const lineY = BASELINE_OFFSET * h;
      const halfLen = BASELINE_HALF * h;
      const band = STRIKER_RADIUS * h * 0.92;

      ctx.save();
      ctx.translate(cx, cy);
      if (seat === 'top') ctx.rotate(Math.PI);
      if (seat === 'right') ctx.rotate(-Math.PI / 2);
      if (seat === 'left') ctx.rotate(Math.PI / 2);

      // Soft warm highlight strip on active player's side
      if (isTurn) {
        ctx.fillStyle = 'rgba(254, 240, 138, 0.28)';
        ctx.fillRect(-halfLen - band, lineY - band, (halfLen + band) * 2, band * 2);
      }

      // Parallel black baseline bars
      ctx.strokeStyle = isTurn ? '#1f120b' : 'rgba(38, 23, 16, 0.72)';
      ctx.lineWidth = isTurn ? 2.4 : 1.7;
      ctx.beginPath();
      ctx.moveTo(-halfLen, lineY - band);
      ctx.lineTo(halfLen, lineY - band);
      ctx.moveTo(-halfLen, lineY + band);
      ctx.lineTo(halfLen, lineY + band);
      ctx.stroke();

      // End red circles
      for (const sx of [-halfLen, halfLen]) {
        ctx.beginPath();
        ctx.arc(sx, lineY, band, 0, Math.PI * 2);
        ctx.fillStyle = '#b91c1c';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#261710';
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4 Corner Black Pockets
    for (const pk of POCKETS) {
      const px = this.toPxX(pk.x);
      const py = this.toPxY(pk.y);
      const pr = POCKET_RADIUS * h;

      // Inner leather rim
      ctx.beginPath();
      ctx.arc(px, py, pr + 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#24130b';
      ctx.fill();

      // Deep dark well
      const well = ctx.createRadialGradient(px, py + 2, pr * 0.1, px, py, pr);
      well.addColorStop(0, '#070403');
      well.addColorStop(0.75, '#140c08');
      well.addColorStop(1, '#2d1c12');
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fillStyle = well;
      ctx.fill();
    }

    ctx.restore();
  }

  private drawAimGuide(ctx: CanvasRenderingContext2D): void {
    if (this.screen !== 'PLAYING') return;
    if (this.turnPhase !== 'aiming' && this.turnPhase !== 'bot_thinking') return;
    const isCharging = this.pullPower >= 0.04;
    if (!isCharging && (!this.showAimPreview || this.turnPhase !== 'aiming')) return;

    const sx = this.toPxX(this.striker.x);
    const sy = this.toPxY(this.striker.y);
    const h = this.boardHalfPx;
    const dx = Math.cos(this.aimAngle);
    const dy = Math.sin(this.aimAngle);
    const displayPower = isCharging ? this.pullPower : 0.3;

    // Compute first hit coin along aim ray for ghost-ball preview
    let hitT = 0.8 + displayPower * 0.85;
    let hitCoin: CoinEntity | null = null;
    for (const c of this.coins) {
      if (c.pocketed || c.sinking) continue;
      const ocx = c.x - this.striker.x;
      const ocy = c.y - this.striker.y;
      const proj = ocx * dx + ocy * dy;
      if (proj <= 0) continue;
      const perpSq = ocx * ocx + ocy * ocy - proj * proj;
      const rSum = STRIKER_RADIUS + c.radius;
      if (perpSq < rSum * rSum) {
        const t = proj - Math.sqrt(rSum * rSum - perpSq);
        if (t > 0 && t < hitT) {
          hitT = t;
          hitCoin = c;
        }
      }
    }

    // Clamp to inner board boundary if hitting wall first
    const maxTx = dx > 0.001 ? (BOARD_HALF - STRIKER_RADIUS - this.striker.x) / dx : dx < -0.001 ? (-BOARD_HALF + STRIKER_RADIUS - this.striker.x) / dx : 99;
    const maxTy = dy > 0.001 ? (BOARD_HALF - STRIKER_RADIUS - this.striker.y) / dy : dy < -0.001 ? (-BOARD_HALF + STRIKER_RADIUS - this.striker.y) / dy : 99;
    hitT = Math.min(hitT, maxTx, maxTy);

    const endX = this.toPxX(this.striker.x + dx * hitT);
    const endY = this.toPxY(this.striker.y + dy * hitT);

    const gaugeColor =
      displayPower < 0.45 ? '#10b981' : displayPower < 0.78 ? '#f59e0b' : '#ef4444';

    ctx.save();

    if (isCharging) {
      // Slingshot power rubber band behind striker
      const backDist = (0.09 + this.pullPower * 0.34) * h;
      const bx = sx - dx * backDist;
      const by = sy - dy * backDist;

      // Power ring around striker
      ctx.beginPath();
      ctx.arc(sx, sy, STRIKER_RADIUS * h * (1.28 + this.pullPower * 0.52), 0, Math.PI * 2);
      ctx.strokeStyle = gaugeColor;
      ctx.globalAlpha = 0.78;
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Pull handle line
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(bx, by);
      ctx.strokeStyle = gaugeColor;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Pull knob circle
      ctx.beginPath();
      ctx.arc(bx, by, 7, 0, Math.PI * 2);
      ctx.fillStyle = gaugeColor;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Forward dotted aim line (subtle when hovering, bold when charging)
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = '#1f120b';
    ctx.globalAlpha = isCharging ? 0.86 : 0.44;
    ctx.lineWidth = isCharging ? 2.8 : 2;
    ctx.stroke();

    // Ghost impact circle & target coin deflection line
    if (hitCoin) {
      const gx = this.striker.x + dx * hitT;
      const gy = this.striker.y + dy * hitT;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(endX, endY, STRIKER_RADIUS * h, 0, Math.PI * 2);
      ctx.strokeStyle = '#1f120b';
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const cnx = hitCoin.x - gx;
      const cny = hitCoin.y - gy;
      const cnLen = Math.max(0.001, Math.hypot(cnx, cny));
      const tx = this.toPxX(hitCoin.x + (cnx / cnLen) * 0.28);
      const ty = this.toPxY(hitCoin.y + (cny / cnLen) * 0.28);
      ctx.beginPath();
      ctx.moveTo(this.toPxX(hitCoin.x), this.toPxY(hitCoin.y));
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = '#b91c1c';
      ctx.globalAlpha = 0.78;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCoins(ctx: CanvasRenderingContext2D): void {
    const h = this.boardHalfPx;
    for (const c of this.coins) {
      if (c.pocketed) continue;
      const px = this.toPxX(c.x);
      const py = this.toPxY(c.y);
      const sinkScale = c.sinking ? Math.max(0.08, 1 - c.sinkProgress * 0.9) : 1;
      const r = c.radius * h * sinkScale;

      ctx.save();
      ctx.translate(px, py);
      if (c.sinking) ctx.globalAlpha = Math.max(0, 1 - c.sinkProgress * 0.85);

      // Soft drop shadow
      ctx.beginPath();
      ctx.ellipse(0, r * 0.16, r * 1.02, r * 0.96, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fill();

      // Coin edge & face colors
      let edgeColor = '#bfa372';
      let faceColor = '#fff7e0';
      let ringColor = '#a68754';
      if (c.kind === 'black') {
        edgeColor = '#171717';
        faceColor = '#332d29';
        ringColor = '#6b5e55';
      } else if (c.kind === 'queen') {
        edgeColor = '#7f1d1d';
        faceColor = '#dc2626';
        ringColor = '#fca5a5';
      }

      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = edgeColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, -r * 0.06, r * 0.88, 0, Math.PI * 2);
      ctx.fillStyle = faceColor;
      ctx.fill();

      // Turned wooden concentric groove
      ctx.beginPath();
      ctx.arc(0, -r * 0.06, r * 0.62, 0, Math.PI * 2);
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = Math.max(1.2, r * 0.12);
      ctx.stroke();

      // Center crown star dot for Queen
      if (c.kind === 'queen') {
        ctx.beginPath();
        ctx.arc(0, -r * 0.06, r * 0.25, 0, Math.PI * 2);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, -r * 0.06, r * 0.24, 0, Math.PI * 2);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawStriker(ctx: CanvasRenderingContext2D): void {
    const s = this.striker;
    if (s.pocketed) return;
    const px = this.toPxX(s.x);
    const py = this.toPxY(s.y);
    const h = this.boardHalfPx;
    const sinkScale = s.sinking ? Math.max(0.1, 1 - s.sinkProgress * 0.9) : 1;
    const r = s.radius * h * sinkScale;
    const activePlayer = this.getCurrentPlayer();
    const isAiming = this.turnPhase === 'aiming';

    ctx.save();
    ctx.translate(px, py);
    if (s.sinking) ctx.globalAlpha = Math.max(0, 1 - s.sinkProgress * 0.85);

    // Subtle pulsing grab ring when waiting for human drag
    if (isAiming && activePlayer && !activePlayer.isBot && this.pullPower === 0) {
      ctx.beginPath();
      ctx.arc(0, 0, r + 5 + Math.sin(this.clock * 6) * 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = this.strikerOverlapping ? '#ef4444' : activePlayer.color;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Shadow
    ctx.beginPath();
    ctx.ellipse(0, r * 0.16, r * 1.04, r * 0.96, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fill();

    // Ivory acrylic striker rim
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = this.strikerOverlapping ? '#dc2626' : '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = activePlayer ? activePlayer.color : '#1e293b';
    ctx.stroke();

    // Inner emblem ring
    ctx.beginPath();
    ctx.arc(0, -r * 0.04, r * 0.62, 0, Math.PI * 2);
    ctx.strokeStyle = activePlayer ? activePlayer.color : '#475569';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 4-point striker star
    ctx.fillStyle = activePlayer ? activePlayer.color : '#334155';
    ctx.beginPath();
    const star = r * 0.36;
    ctx.moveTo(0, -star);
    ctx.lineTo(star * 0.32, -star * 0.32);
    ctx.lineTo(star, 0);
    ctx.lineTo(star * 0.32, star * 0.32);
    ctx.lineTo(0, star);
    ctx.lineTo(-star * 0.32, star * 0.32);
    ctx.lineTo(-star, 0);
    ctx.lineTo(-star * 0.32, -star * 0.32);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const pt of this.particles) {
      if (!pt.active) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.beginPath();
      ctx.arc(this.toPxX(pt.x), this.toPxY(pt.y), pt.size * this.boardHalfPx, 0, Math.PI * 2);
      ctx.fillStyle = pt.color;
      ctx.fill();
      ctx.restore();
    }
  }

  private drawPopups(ctx: CanvasRenderingContext2D): void {
    for (const pp of this.popups) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pp.life / pp.maxLife);
      ctx.font = '800 15px "Bricolage Grotesque", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(20, 12, 8, 0.85)';
      const px = this.toPxX(pp.x);
      const py = this.toPxY(pp.y);
      ctx.strokeText(pp.text, px, py);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, px, py);
      ctx.restore();
    }
  }
}
