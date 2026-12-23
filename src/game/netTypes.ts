import type { BotDifficulty, CarromMode, CoinKind, SeatSide } from './types.ts';

export type RoomStatus = 'LOBBY' | 'PLAYING' | 'GAME_OVER';

export interface RoomMemberView {
  slotId: number; // 0..3
  label: string; // P1..P4
  name: string;
  color: string;
  darkColor: string;
  seat: SeatSide;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  score: number;
  coinsPocketed: number;
  queenPocketed: boolean;
  fouls: number;
  assignedColor: 'white' | 'black' | 'any';
  teamIndex: number | null;
}

export interface RoomLobbyState {
  code: string;
  status: RoomStatus;
  mode: CarromMode;
  playerCount: number;
  difficulty: BotDifficulty;
  hostSlotId: number;
  slots: (RoomMemberView | null)[]; // length = playerCount
}

export interface NetCoinState {
  id: number;
  kind: CoinKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pocketed: boolean;
  sinking: boolean;
  sinkTargetX: number;
  sinkTargetY: number;
  sinkProgress: number;
}

export interface NetGameEvent {
  type: 'wood_hit' | 'rail_hit' | 'flick' | 'pocket' | 'foul' | 'win';
  intensity?: number;
  isStriker?: boolean;
  isQueen?: boolean;
  x?: number;
  y?: number;
  text?: string;
  color?: string;
}

export interface NetGameFrame {
  code: string;
  status: RoomStatus;
  mode: CarromMode;
  playerCount: number;
  difficulty: BotDifficulty;
  currentTurnId: number;
  turnPhase: 'aiming' | 'bot_thinking' | 'moving' | 'settling';
  strikerPos: number;
  strikerOverlapping: boolean;
  aimAngle: number;
  pullPower: number;
  showAimPreview: boolean;
  whiteLeft: number;
  blackLeft: number;
  queenLeft: number;
  queenHolderId: number | null;
  lastEvent: string | null;
  lastEventTone: 'neutral' | 'good' | 'queen' | 'foul';
  turnNumber: number;
  winnerIds: number[];
  winningTeam: 'white' | 'black' | null;
  coins: NetCoinState[];
  striker: NetCoinState;
  players: RoomMemberView[];
  events: NetGameEvent[];
}

export type ServerToClientMsg =
  | { type: 'welcome'; clientId: string; roomCode: string; slotId: number; token: string; isHost: boolean }
  | { type: 'room_state'; room: RoomLobbyState }
  | { type: 'game_frame'; frame: NetGameFrame }
  | { type: 'aim_update'; slotId: number; strikerPos: number; aimAngle: number; pullPower: number; showAimPreview: boolean; strikerOverlapping: boolean }
  | { type: 'error'; message: string }
  | { type: 'left_room' };

export type ClientToServerMsg =
  | { type: 'create_room'; name: string; playerCount: number; mode: CarromMode; difficulty: BotDifficulty }
  | { type: 'join_room'; code: string; name: string; reconnectToken?: string }
  | { type: 'leave_room' }
  | { type: 'update_settings'; playerCount?: number; mode?: CarromMode; difficulty?: BotDifficulty }
  | { type: 'toggle_slot_bot'; slotId: number }
  | { type: 'kick_slot'; slotId: number }
  | { type: 'start_game' }
  | { type: 'rematch' }
  | { type: 'return_lobby' }
  | { type: 'striker_pos'; pos: number }
  | { type: 'aim_update'; strikerPos: number; aimAngle: number; pullPower: number; showAimPreview: boolean }
  | { type: 'fire'; angle: number; power: number };
