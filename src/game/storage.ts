import type { BotDifficulty, CarromMode } from './types';

export interface CarromPrefs {
  playerCount: number;
  botFlags: boolean[];
  difficulty: BotDifficulty;
  mode: CarromMode;
  muted: boolean;
  musicMuted: boolean;
}

export interface CarromStats {
  matchesPlayed: number;
  highestScore: number;
  queensPocketed: number;
}

const PREFS_KEY = 'karambol_prefs_v1';
const STATS_KEY = 'karambol_stats_v1';

const DEFAULT_PREFS: CarromPrefs = {
  playerCount: 2,
  botFlags: [false, true, true, true],
  difficulty: 'medium',
  mode: 'points',
  muted: false,
  musicMuted: false,
};

const DEFAULT_STATS: CarromStats = {
  matchesPlayed: 0,
  highestScore: 0,
  queensPocketed: 0,
};

export function loadPrefs(): CarromPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS, botFlags: [...DEFAULT_PREFS.botFlags] };
    const p = JSON.parse(raw) as Partial<CarromPrefs>;
    return {
      playerCount:
        typeof p.playerCount === 'number' && p.playerCount >= 2 && p.playerCount <= 4
          ? p.playerCount
          : 2,
      botFlags:
        Array.isArray(p.botFlags) && p.botFlags.length === 4
          ? p.botFlags.map(Boolean)
          : [...DEFAULT_PREFS.botFlags],
      difficulty:
        p.difficulty === 'easy' || p.difficulty === 'medium' || p.difficulty === 'hard'
          ? p.difficulty
          : 'medium',
      mode: p.mode === 'classic' || p.mode === 'points' ? p.mode : 'points',
      muted: Boolean(p.muted),
      musicMuted: Boolean(p.musicMuted),
    };
  } catch {
    return { ...DEFAULT_PREFS, botFlags: [...DEFAULT_PREFS.botFlags] };
  }
}

export function savePrefs(prefs: CarromPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function loadStats(): CarromStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { ...DEFAULT_STATS };
    const s = JSON.parse(raw) as Partial<CarromStats>;
    return {
      matchesPlayed: typeof s.matchesPlayed === 'number' ? s.matchesPlayed : 0,
      highestScore: typeof s.highestScore === 'number' ? s.highestScore : 0,
      queensPocketed: typeof s.queensPocketed === 'number' ? s.queensPocketed : 0,
    };
  } catch {
    return { ...DEFAULT_STATS };
  }
}

export function recordCarromMatch(bestScore: number, queensCount: number): CarromStats {
  const s = loadStats();
  s.matchesPlayed += 1;
  if (bestScore > s.highestScore) s.highestScore = bestScore;
  s.queensPocketed += queensCount;
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
  return s;
}
