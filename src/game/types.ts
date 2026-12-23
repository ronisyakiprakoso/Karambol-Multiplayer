export type GameScreen = 'TITLE_MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

export type BotDifficulty = 'easy' | 'medium' | 'hard';

/**
 * points: Bebas masukkan keping apa pun (Putih 10, Hitam 20, Merah/Raja 50).
 * classic: Putih vs Hitam (2P: P1=Putih vs P2=Hitam; 4P: P1&P2 Tim Putih vs P3&P4 Tim Hitam).
 */
export type CarromMode = 'points' | 'classic';

export type CoinKind = 'white' | 'black' | 'queen' | 'striker';

export type SeatSide = 'bottom' | 'top' | 'right' | 'left';

export interface PlayerSlotConfig {
  id: number; // 0..3
  label: string; // P1..P4
  color: string;
  darkColor: string;
  isBot: boolean;
}

export interface PlayerSnapshot {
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
  teamIndex: number | null; // 0 = Putih, 1 = Hitam (classic mode)
}

export interface HudSnapshot {
  screen: GameScreen;
  mode: CarromMode;
  playerCount: number;
  difficulty: BotDifficulty;
  currentTurnId: number;
  turnPhase: 'aiming' | 'bot_thinking' | 'moving' | 'settling';
  strikerPos: number; // -1..1 along baseline
  strikerOverlapping: boolean;
  pullPower: number; // 0..1
  whiteLeft: number;
  blackLeft: number;
  queenLeft: boolean;
  queenHolderId: number | null; // pending cover in classic or holder
  lastEvent: string | null;
  lastEventTone: 'neutral' | 'good' | 'queen' | 'foul';
  players: PlayerSnapshot[];
  winnerIds: number[];
  winningTeam: 'white' | 'black' | null;
  muted: boolean;
  turnNumber: number;
}

export const BASE_PLAYER_SLOTS: PlayerSlotConfig[] = [
  {
    id: 0,
    label: 'P1',
    color: '#dc2626',
    darkColor: '#7f1d1d',
    isBot: false,
  },
  {
    id: 1,
    label: 'P2',
    color: '#2563eb',
    darkColor: '#1e3a8a',
    isBot: true,
  },
  {
    id: 2,
    label: 'P3',
    color: '#d97706',
    darkColor: '#78350f',
    isBot: true,
  },
  {
    id: 3,
    label: 'P4',
    color: '#059669',
    darkColor: '#064e3b',
    isBot: true,
  },
];

export const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
  easy: 'Santai',
  medium: 'Cerdas',
  hard: 'Pro',
};

export const COIN_POINTS: Record<'white' | 'black' | 'queen', number> = {
  white: 10,
  black: 20,
  queen: 50,
};

/**
 * Returns the physical edge of the Carrom board for each player index.
 * 2P: P1 Bottom vs P2 Top (face-to-face)
 * 3P: P1 Bottom, P2 Right, P3 Left
 * 4P: P1 Bottom, P2 Top (partner in Classic), P3 Right, P4 Left
 */
export function getSeatForPlayer(playerId: number, playerCount: number): SeatSide {
  if (playerCount === 2) {
    return playerId === 0 ? 'bottom' : 'top';
  }
  if (playerCount === 3) {
    return playerId === 0 ? 'bottom' : playerId === 1 ? 'right' : 'left';
  }
  // 4 players: across seats share classic team
  switch (playerId) {
    case 0:
      return 'bottom';
    case 1:
      return 'top';
    case 2:
      return 'right';
    default:
      return 'left';
  }
}

export function getClassicTeam(playerId: number, playerCount: number): 'white' | 'black' {
  if (playerCount === 2) return playerId === 0 ? 'white' : 'black';
  return playerId === 0 || playerId === 1 ? 'white' : 'black';
}

export function getTurnOrder(playerCount: number): number[] {
  // Clockwise around the board feels natural for passing turns on 1 phone
  if (playerCount === 2) return [0, 1];
  if (playerCount === 3) return [0, 2, 1]; // bottom -> left -> right
  return [0, 3, 1, 2]; // bottom -> left -> top -> right (clockwise!)
}
