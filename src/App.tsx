import { useCallback, useEffect, useRef, useState } from 'react';
import { PauseModal, PlayingHud, VictoryModal } from './components/GameOverlays';
import { TitleScreen } from './components/TitleScreen';
import { soundEngine } from './game/audio';
import { CarromEngine } from './game/engine';
import { loadPrefs, loadStats, savePrefs, type CarromStats } from './game/storage';
import type { BotDifficulty, CarromMode, HudSnapshot } from './game/types';

const TABLETOP_IMG = '/src/assets/images/game_tabletop_felt_1798038352128.jpg';

const INITIAL_PREFS = loadPrefs();

const INITIAL_SNAPSHOT: HudSnapshot = {
  screen: 'TITLE_MENU',
  mode: INITIAL_PREFS.mode,
  playerCount: INITIAL_PREFS.playerCount,
  difficulty: INITIAL_PREFS.difficulty,
  currentTurnId: 0,
  turnPhase: 'aiming',
  strikerPos: 0,
  strikerOverlapping: false,
  pullPower: 0,
  whiteLeft: 9,
  blackLeft: 9,
  queenLeft: true,
  queenHolderId: null,
  lastEvent: null,
  lastEventTone: 'neutral',
  players: [],
  winnerIds: [],
  winningTeam: null,
  muted: INITIAL_PREFS.muted,
  musicMuted: INITIAL_PREFS.musicMuted,
  turnNumber: 1,
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CarromEngine | null>(null);

  const [snapshot, setSnapshot] = useState<HudSnapshot>(INITIAL_SNAPSHOT);
  const [playerCount, setPlayerCount] = useState<number>(INITIAL_PREFS.playerCount);
  const [botFlags, setBotFlags] = useState<boolean[]>(INITIAL_PREFS.botFlags);
  const [difficulty, setDifficulty] = useState<BotDifficulty>(INITIAL_PREFS.difficulty);
  const [mode, setMode] = useState<CarromMode>(INITIAL_PREFS.mode);
  const [stats, setStats] = useState<CarromStats>(() => loadStats());
  const [bgFailed, setBgFailed] = useState(false);

  // Sync local prefs to localStorage
  useEffect(() => {
    savePrefs({
      playerCount,
      botFlags,
      difficulty,
      mode,
      muted: snapshot.muted,
      musicMuted: snapshot.musicMuted,
    });
  }, [playerCount, botFlags, difficulty, mode, snapshot.muted, snapshot.musicMuted]);

  // Unlock background music smoothly on first user interaction (autoplay policy)
  useEffect(() => {
    const unlockOnce = () => {
      soundEngine.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce);
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, []);

  // Mount isolated Carrom canvas engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new CarromEngine(canvas, (snap) => {
      setSnapshot(snap);
      if (snap.screen === 'GAME_OVER') {
        setStats(loadStats());
      }
    });
    engineRef.current = engine;
    engine.setMuted(INITIAL_PREFS.muted);
    engine.setMusicMuted(INITIAL_PREFS.musicMuted);
    engine.applyConfig(
      INITIAL_PREFS.playerCount,
      INITIAL_PREFS.botFlags,
      INITIAL_PREFS.difficulty,
      INITIAL_PREFS.mode
    );
    engine.start();

    const ro = new ResizeObserver(() => engine.resize());
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const onResize = () => engine.resize();
    const onBlur = () => engine.cancelDrag();
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.applyConfig(playerCount, botFlags, difficulty, mode);
  }, [playerCount, botFlags, difficulty, mode]);

  const handleChangePlayerCount = useCallback((cnt: number) => {
    setPlayerCount(cnt);
    if (cnt === 3) {
      setMode('points');
    }
  }, []);

  const handleToggleBot = useCallback((id: number) => {
    setBotFlags((prev) => {
      const next = [...prev];
      next[id] = !next[id];
      return next;
    });
  }, []);

  const handleStartLocal = useCallback(() => {
    engineRef.current?.startMatch(playerCount, botFlags, difficulty, mode);
  }, [playerCount, botFlags, difficulty, mode]);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleMute();
  }, []);

  const handleToggleMusic = useCallback(() => {
    engineRef.current?.toggleMusic();
  }, []);

  const handleSliderChange = useCallback((norm: number) => {
    engineRef.current?.setStrikerPosition(norm);
  }, []);

  // Keyboard shortcuts & full laptop controls
  useEffect(() => {
    const controlKeys = new Set([
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'KeyA',
      'KeyD',
      'KeyW',
      'KeyS',
      'Space',
    ]);

    const onKeyDown = (e: KeyboardEvent) => {
      if (snapshot.screen === 'TITLE_MENU' && !e.repeat && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        handleStartLocal();
        return;
      }
      if (e.code === 'Escape' && !e.repeat) {
        if (snapshot.screen === 'PLAYING') {
          engineRef.current?.pauseGame();
        } else if (snapshot.screen === 'PAUSED') {
          engineRef.current?.resumeGame();
        }
        return;
      }
      if (snapshot.screen === 'PLAYING' && controlKeys.has(e.code)) {
        e.preventDefault();
        if (!e.repeat || e.code !== 'Space') {
          engineRef.current?.setKeyState(e.code, true);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (controlKeys.has(e.code)) {
        engineRef.current?.setKeyState(e.code, false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [snapshot.screen, handleStartLocal]);

  // Direct canvas slingshot / hover aim pointer handlers
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (snapshot.screen !== 'PLAYING') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    engineRef.current?.handlePointerDown(e.pointerId, e.clientX, e.clientY, e.pointerType);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    engineRef.current?.handlePointerMove(e.pointerId, e.clientX, e.clientY);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    engineRef.current?.handlePointerUp(e.pointerId);
  };

  const isPlayView =
    snapshot.screen === 'PLAYING' ||
    snapshot.screen === 'PAUSED' ||
    snapshot.screen === 'GAME_OVER';

  return (
    <main className="relative w-screen h-[100dvh] overflow-hidden tabletop-fallback select-none">
      {/* Deep emerald felt room backdrop */}
      {!bgFailed && (
        <img
          src={TABLETOP_IMG}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setBgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
        />
      )}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(16,58,52,0.12) 0%, rgba(7,22,20,0.62) 100%)',
        }}
      />

      {/* Isolated 60fps Carrom Board Canvas */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          className={`relative w-full h-full ${
            isPlayView ? 'pt-[54px] pb-[106px] sm:pt-[62px] sm:pb-[116px]' : 'max-w-[780px]'
          }`}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onPointerUp}
            onContextMenu={(e) => e.preventDefault()}
            className={`block w-full h-full ${
              isPlayView ? 'touch-none cursor-grab active:cursor-grabbing' : 'pointer-events-none'
            }`}
          />
        </div>
      </div>

      {/* Title Screen */}
      {snapshot.screen === 'TITLE_MENU' && (
        <TitleScreen
          playerCount={playerCount}
          botFlags={botFlags}
          difficulty={difficulty}
          mode={mode}
          muted={snapshot.muted}
          musicMuted={snapshot.musicMuted}
          stats={stats}
          onChangePlayerCount={handleChangePlayerCount}
          onToggleBot={handleToggleBot}
          onChangeDifficulty={setDifficulty}
          onChangeMode={setMode}
          onToggleMute={handleToggleMute}
          onToggleMusic={handleToggleMusic}
          onStartLocal={handleStartLocal}
        />
      )}

      {/* Playing HUD */}
      {isPlayView && (
        <PlayingHud
          snapshot={snapshot}
          onSliderChange={handleSliderChange}
          onPause={() => engineRef.current?.pauseGame()}
          onToggleMute={handleToggleMute}
          onToggleMusic={handleToggleMusic}
        />
      )}

      {/* Pause Modal */}
      {snapshot.screen === 'PAUSED' && (
        <PauseModal
          muted={snapshot.muted}
          musicMuted={snapshot.musicMuted}
          onResume={() => engineRef.current?.resumeGame()}
          onRematch={() => engineRef.current?.rematch()}
          onHome={() => engineRef.current?.returnToTitle()}
          onToggleMute={handleToggleMute}
          onToggleMusic={handleToggleMusic}
        />
      )}

      {/* Victory Modal */}
      {snapshot.screen === 'GAME_OVER' && (
        <VictoryModal
          snapshot={snapshot}
          onRematch={() => engineRef.current?.rematch()}
          onHome={() => engineRef.current?.returnToTitle()}
        />
      )}
    </main>
  );
}
