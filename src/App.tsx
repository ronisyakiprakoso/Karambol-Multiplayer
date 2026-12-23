import { useCallback, useEffect, useRef, useState } from 'react';
import { PauseModal, PlayingHud, VictoryModal } from './components/GameOverlays';
import { RoomLobby } from './components/RoomLobby';
import { TitleScreen } from './components/TitleScreen';
import { CarromEngine } from './game/engine';
import { CarromNetClient } from './game/netClient';
import type { RoomLobbyState } from './game/netTypes';
import { loadPrefs, loadStats, savePrefs, type CarromStats } from './game/storage';
import type { BotDifficulty, CarromMode, HudSnapshot } from './game/types';

const TABLETOP_IMG = '/src/assets/images/game_tabletop_felt_1798038352128.jpg';

const INITIAL_PREFS = loadPrefs();

function getInviteCodeFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('room') || '';
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  } catch {
    return '';
  }
}

const INVITE_CODE = getInviteCodeFromUrl();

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
  turnNumber: 1,
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CarromEngine | null>(null);
  const netRef = useRef<CarromNetClient | null>(null);

  const [snapshot, setSnapshot] = useState<HudSnapshot>(INITIAL_SNAPSHOT);
  const [playerCount, setPlayerCount] = useState<number>(INITIAL_PREFS.playerCount);
  const [botFlags, setBotFlags] = useState<boolean[]>(INITIAL_PREFS.botFlags);
  const [difficulty, setDifficulty] = useState<BotDifficulty>(INITIAL_PREFS.difficulty);
  const [mode, setMode] = useState<CarromMode>(INITIAL_PREFS.mode);
  const [stats, setStats] = useState<CarromStats>(() => loadStats());
  const [bgFailed, setBgFailed] = useState(false);

  // Online Room state
  const [room, setRoom] = useState<RoomLobbyState | null>(null);
  const [mySlotId, setMySlotId] = useState<number | null>(null);
  const [netConnected, setNetConnected] = useState(false);
  const [netError, setNetError] = useState<string | null>(null);
  const [netBusy, setNetBusy] = useState<'create' | 'join' | null>(null);
  const prevRoomStatusRef = useRef<RoomLobbyState['status'] | null>(null);

  const isOnline = room !== null;
  const isHost = Boolean(room && mySlotId === room.hostSlotId);

  // Sync local prefs to localStorage
  useEffect(() => {
    savePrefs({
      playerCount,
      botFlags,
      difficulty,
      mode,
      muted: snapshot.muted,
    });
  }, [playerCount, botFlags, difficulty, mode, snapshot.muted]);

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
    engine.applyConfig(
      INITIAL_PREFS.playerCount,
      INITIAL_PREFS.botFlags,
      INITIAL_PREFS.difficulty,
      INITIAL_PREFS.mode
    );
    engine.setNetworkCallbacks({
      onAim: (strikerPos, aimAngle, pullPower, showAimPreview) => {
        netRef.current?.send({
          type: 'aim_update',
          strikerPos,
          aimAngle,
          pullPower,
          showAimPreview,
        });
      },
      onFire: (angle, power) => {
        netRef.current?.send({ type: 'fire', angle, power });
      },
    });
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

  // Mount WebSocket client once
  useEffect(() => {
    const client = new CarromNetClient({
      onWelcome: (info) => {
        setMySlotId(info.slotId);
        setNetError(null);
        engineRef.current?.setOnlineMode(true, info.slotId);
      },
      onRoomState: (msg) => {
        const prevStatus = prevRoomStatusRef.current;
        prevRoomStatusRef.current = msg.room.status;
        setRoom(msg.room);
        if (msg.room.status === 'LOBBY' && prevStatus !== null && prevStatus !== 'LOBBY') {
          engineRef.current?.returnToTitle();
        }
      },
      onGameFrame: (msg) => {
        engineRef.current?.applyNetworkFrame(msg.frame);
      },
      onAimUpdate: (msg) => {
        engineRef.current?.applyRemoteAim(
          msg.slotId,
          msg.strikerPos,
          msg.aimAngle,
          msg.pullPower,
          msg.showAimPreview,
          msg.strikerOverlapping
        );
      },
      onError: (message) => {
        setNetError(message);
      },
      onLeftRoom: () => {
        prevRoomStatusRef.current = null;
        setRoom(null);
        setMySlotId(null);
        setNetBusy(null);
        engineRef.current?.setOnlineMode(false, null);
        engineRef.current?.returnToTitle();
      },
      onConnectionChange: (connected) => {
        setNetConnected(connected);
      },
    });
    netRef.current = client;
    return () => {
      client.disconnect();
      netRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isOnline) {
      engineRef.current?.applyConfig(playerCount, botFlags, difficulty, mode);
    }
  }, [playerCount, botFlags, difficulty, mode, isOnline]);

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
    engineRef.current?.setOnlineMode(false, null);
    engineRef.current?.startMatch(playerCount, botFlags, difficulty, mode);
  }, [playerCount, botFlags, difficulty, mode]);

  const handleCreateRoom = useCallback(
    async (name: string) => {
      if (!netRef.current || netBusy) return;
      setNetError(null);
      setNetBusy('create');
      try {
        await netRef.current.createRoom({
          name,
          playerCount,
          mode: playerCount === 3 ? 'points' : mode,
          difficulty,
        });
      } finally {
        setNetBusy(null);
      }
    },
    [playerCount, mode, difficulty, netBusy]
  );

  const handleJoinRoom = useCallback(
    async (code: string, name: string) => {
      if (!netRef.current || netBusy) return;
      setNetError(null);
      setNetBusy('join');
      try {
        await netRef.current.joinRoom(code, name);
      } finally {
        setNetBusy(null);
      }
    },
    [netBusy]
  );

  const handleLeaveRoom = useCallback(() => {
    netRef.current?.send({ type: 'leave_room' });
    prevRoomStatusRef.current = null;
    setRoom(null);
    setMySlotId(null);
    setNetBusy(null);
    engineRef.current?.setOnlineMode(false, null);
    engineRef.current?.returnToTitle();
  }, []);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleMute();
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
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

      if (snapshot.screen === 'TITLE_MENU' && !room && !e.repeat && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        handleStartLocal();
        return;
      }
      if (e.code === 'Escape' && !e.repeat && !isOnline) {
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
  }, [snapshot.screen, handleStartLocal, room, isOnline]);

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

  const isInLobby = Boolean(room && room.status === 'LOBBY');
  const isPlayView =
    !isInLobby &&
    (snapshot.screen === 'PLAYING' ||
      snapshot.screen === 'PAUSED' ||
      snapshot.screen === 'GAME_OVER');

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

      {/* Title Screen (hidden when in room lobby or active play) */}
      {!room && snapshot.screen === 'TITLE_MENU' && (
        <TitleScreen
          playerCount={playerCount}
          botFlags={botFlags}
          difficulty={difficulty}
          mode={mode}
          muted={snapshot.muted}
          stats={stats}
          initialTab={INVITE_CODE ? 'online' : 'local'}
          initialRoomCode={INVITE_CODE}
          netError={netError}
          netBusy={netBusy}
          onClearNetError={() => setNetError(null)}
          onChangePlayerCount={handleChangePlayerCount}
          onToggleBot={handleToggleBot}
          onChangeDifficulty={setDifficulty}
          onChangeMode={setMode}
          onToggleMute={handleToggleMute}
          onStartLocal={handleStartLocal}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
        />
      )}

      {/* Real-time Room Lobby */}
      {isInLobby && room && (
        <RoomLobby
          room={room}
          mySlotId={mySlotId ?? room.hostSlotId}
          connected={netConnected}
          onUpdateSettings={(patch) =>
            netRef.current?.send({ type: 'update_settings', ...patch })
          }
          onToggleBot={(slotId) =>
            netRef.current?.send({ type: 'toggle_slot_bot', slotId })
          }
          onKickSlot={(slotId) =>
            netRef.current?.send({ type: 'kick_slot', slotId })
          }
          onStart={() => netRef.current?.send({ type: 'start_game' })}
          onLeave={handleLeaveRoom}
        />
      )}

      {/* Playing HUD */}
      {isPlayView && (
        <PlayingHud
          snapshot={snapshot}
          isOnline={isOnline}
          mySlotId={mySlotId}
          roomCode={room?.code ?? null}
          onSliderChange={handleSliderChange}
          onPause={() => {
            if (isOnline) {
              handleLeaveRoom();
            } else {
              engineRef.current?.pauseGame();
            }
          }}
          onToggleMute={handleToggleMute}
        />
      )}

      {/* Pause Modal (local mode) */}
      {!isOnline && snapshot.screen === 'PAUSED' && (
        <PauseModal
          muted={snapshot.muted}
          onResume={() => engineRef.current?.resumeGame()}
          onRematch={() => engineRef.current?.rematch()}
          onHome={() => engineRef.current?.returnToTitle()}
          onToggleMute={handleToggleMute}
        />
      )}

      {/* Victory Modal */}
      {snapshot.screen === 'GAME_OVER' && !isInLobby && (
        <VictoryModal
          snapshot={snapshot}
          isOnline={isOnline}
          isHost={isHost}
          onRematch={() => {
            if (isOnline) {
              netRef.current?.send({ type: 'rematch' });
            } else {
              engineRef.current?.rematch();
            }
          }}
          onBackLobby={
            isOnline ? () => netRef.current?.send({ type: 'return_lobby' }) : undefined
          }
          onHome={() => {
            if (isOnline) {
              handleLeaveRoom();
            } else {
              engineRef.current?.returnToTitle();
            }
          }}
        />
      )}
    </main>
  );
}
