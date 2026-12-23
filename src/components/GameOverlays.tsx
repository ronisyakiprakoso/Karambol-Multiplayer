import { Bot, Crown, Home, LogOut, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { HudSnapshot, PlayerSnapshot } from '../game/types';

interface PlayerChipProps {
  player: PlayerSnapshot;
  isActive: boolean;
  mode: 'points' | 'classic';
  rotated?: boolean;
  isMe?: boolean;
}

export function PlayerChip({
  player,
  isActive,
  mode,
  rotated = false,
  isMe = false,
}: PlayerChipProps) {
  const displayName = player.name ? player.name : player.label;
  return (
    <div
      className={`rounded-xl border px-2.5 py-1.5 flex items-center gap-2 transition-all duration-150 ${
        rotated ? 'rotate-180' : ''
      }`}
      style={{
        backgroundColor: isActive ? `${player.color}38` : 'rgba(30, 19, 12, 0.85)',
        borderColor: isActive ? player.color : 'rgba(214, 169, 94, 0.28)',
        boxShadow: isActive ? `0 0 0 2px ${player.color}55` : 'none',
      }}
    >
      <span
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{ backgroundColor: player.color }}
      />
      <div className="flex items-center gap-1 min-w-0">
        <span className="font-display text-xs font-bold text-[#fef7e6] whitespace-nowrap truncate max-w-[82px]">
          {displayName}
          {isMe ? ' •' : ''}
        </span>
        {player.isHost && (
          <Crown className="w-3 h-3 text-[#fde047] fill-current shrink-0" aria-label="Room Master" />
        )}
        {player.isBot && <Bot className="w-3 h-3 text-[#d6a95e] shrink-0" aria-label="Bot" />}
        {mode === 'classic' && (
          <span
            className={`w-2.5 h-2.5 rounded-full border shrink-0 ${
              player.assignedColor === 'white'
                ? 'bg-[#fff7e0] border-[#bfa372]'
                : 'bg-[#2d2622] border-[#786b62]'
            }`}
          />
        )}
      </div>
      <span className="font-mono text-xs sm:text-sm font-bold tabular-nums text-[#fef7e6] ml-auto pl-1">
        {player.score}
      </span>
    </div>
  );
}

interface PlayingHudProps {
  snapshot: HudSnapshot;
  isOnline?: boolean;
  mySlotId?: number | null;
  roomCode?: string | null;
  onSliderChange: (norm: number) => void;
  onPause: () => void;
  onToggleMute: () => void;
}

export function PlayingHud({
  snapshot,
  isOnline = false,
  mySlotId = null,
  roomCode = null,
  onSliderChange,
  onPause,
  onToggleMute,
}: PlayingHudProps) {
  const current = snapshot.players.find((p) => p.id === snapshot.currentTurnId);
  const isMyTurn = isOnline
    ? Boolean(current && !current.isBot && current.id === mySlotId && snapshot.turnPhase === 'aiming')
    : Boolean(current && !current.isBot && snapshot.turnPhase === 'aiming');

  const topPlayers = snapshot.players.filter((p) => p.seat === 'top');
  const sidePlayers = snapshot.players.filter((p) => p.seat === 'left' || p.seat === 'right');
  const bottomPlayers = snapshot.players.filter((p) => p.seat === 'bottom');
  const currentLabel = current?.name || current?.label || '';

  return (
    <>
      {/* TOP BAR */}
      <div className="fixed top-2.5 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <div className="bg-[#1e130c]/88 border border-[#d6a95e]/35 rounded-xl px-2.5 py-1.5 flex items-center gap-2 text-[11px] font-mono font-bold tabular-nums text-[#fef7e6]">
            {isOnline && roomCode && (
              <span className="text-[#d6a95e] pr-1 border-r border-white/15">{roomCode}</span>
            )}
            <span className="flex items-center gap-1" title="Sisa keping putih">
              <span className="w-2.5 h-2.5 rounded-full bg-[#fff7e0] border border-[#bfa372]" />
              {snapshot.whiteLeft}
            </span>
            <span className="flex items-center gap-1" title="Sisa keping hitam">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2d2622] border border-[#786b62]" />
              {snapshot.blackLeft}
            </span>
            {snapshot.queenLeft && (
              <span
                className="w-2.5 h-2.5 rounded-full bg-[#dc2626] border border-[#fef08a]"
                title="Raja masih di papan"
              />
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          {topPlayers.map((p) => (
            <PlayerChip
              key={p.id}
              player={p}
              isActive={snapshot.currentTurnId === p.id}
              mode={snapshot.mode}
              isMe={isOnline && p.id === mySlotId}
              rotated={!isOnline && (snapshot.playerCount === 2 || snapshot.playerCount === 4)}
            />
          ))}
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={snapshot.muted ? 'Nyalakan suara' : 'Matikan suara'}
            className="w-9 h-9 rounded-full bg-[#1e130c]/88 border border-[#d6a95e]/40 text-[#fef7e6] flex items-center justify-center hover:bg-[#3a2216] transition-colors"
          >
            {snapshot.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onPause}
            aria-label={isOnline ? 'Menu room' : 'Jeda permainan'}
            className="w-9 h-9 rounded-full bg-[#1e130c]/88 border border-[#d6a95e]/40 text-[#fef7e6] flex items-center justify-center hover:bg-[#3a2216] transition-colors"
          >
            {isOnline ? <LogOut className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* SIDE PLAYERS (3P / 4P) */}
      {sidePlayers.length > 0 && (
        <div className="fixed top-14 inset-x-3 z-20 flex items-center justify-between pointer-events-none">
          {sidePlayers
            .filter((p) => p.seat === 'left')
            .map((p) => (
              <PlayerChip
                key={p.id}
                player={p}
                isActive={snapshot.currentTurnId === p.id}
                mode={snapshot.mode}
                isMe={isOnline && p.id === mySlotId}
              />
            ))}
          <div />
          {sidePlayers
            .filter((p) => p.seat === 'right')
            .map((p) => (
              <PlayerChip
                key={p.id}
                player={p}
                isActive={snapshot.currentTurnId === p.id}
                mode={snapshot.mode}
                isMe={isOnline && p.id === mySlotId}
              />
            ))}
        </div>
      )}

      {/* Event callout toast */}
      {snapshot.lastEvent && (
        <div className="fixed bottom-[106px] sm:bottom-[112px] left-1/2 -translate-x-1/2 z-10 pointer-events-none">
          <div
            className="rounded-xl px-3 py-1 text-xs font-bold shadow-md whitespace-nowrap border"
            style={{
              backgroundColor:
                snapshot.lastEventTone === 'foul'
                  ? 'rgba(127, 29, 29, 0.92)'
                  : snapshot.lastEventTone === 'queen'
                    ? 'rgba(120, 53, 15, 0.92)'
                    : 'rgba(30, 19, 12, 0.9)',
              borderColor:
                snapshot.lastEventTone === 'foul'
                  ? '#f87171'
                  : snapshot.lastEventTone === 'queen'
                    ? '#fde047'
                    : 'rgba(214, 169, 94, 0.45)',
              color: '#fef7e6',
            }}
          >
            {snapshot.lastEvent}
          </div>
        </div>
      )}

      {/* BOTTOM DOCK */}
      <div className="fixed bottom-3 inset-x-3 z-20 flex flex-col items-center gap-2 pointer-events-none">
        <div className="w-full max-w-md bg-[#1e130c]/92 border border-[#d6a95e]/45 rounded-2xl px-3.5 py-2.5 shadow-[0_10px_28px_rgba(0,0,0,0.48)] pointer-events-auto flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {bottomPlayers.map((p) => (
                <PlayerChip
                  key={p.id}
                  player={p}
                  isActive={snapshot.currentTurnId === p.id}
                  mode={snapshot.mode}
                  isMe={isOnline && p.id === mySlotId}
                />
              ))}
            </div>
            <div className="text-right min-w-0">
              <div className="text-[11px] font-bold text-[#fef7e6] leading-tight truncate">
                {current
                  ? isMyTurn
                    ? 'Giliran Anda!'
                    : current.isBot
                      ? `Giliran ${currentLabel} (Bot)...`
                      : `Giliran ${currentLabel}`
                  : ''}
              </div>
              <div className="text-[10px] text-[#d6a95e] leading-tight">
                {snapshot.strikerOverlapping
                  ? 'Geser gaco, posisi bertumpuk'
                  : isMyTurn
                    ? 'Tahan klik di papan · atau Space untuk tembak'
                    : snapshot.turnPhase === 'moving'
                      ? 'Menunggu keping berhenti'
                      : isOnline
                        ? `Menunggu ${currentLabel}...`
                        : 'Bot sedang membidik'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-[10px] font-semibold text-[#fef7e6]/65 whitespace-nowrap">
              Posisi
            </span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.01}
              value={snapshot.strikerPos}
              disabled={!isMyTurn}
              onChange={(e) => onSliderChange(Number(e.target.value))}
              aria-label="Geser posisi gaco"
              className="flex-1 h-7 accent-[#f59e0b] cursor-pointer disabled:opacity-35 disabled:cursor-default"
            />
          </div>
        </div>
      </div>
    </>
  );
}

interface PauseModalProps {
  muted: boolean;
  onResume: () => void;
  onRematch: () => void;
  onHome: () => void;
  onToggleMute: () => void;
}

export function PauseModal({
  muted,
  onResume,
  onRematch,
  onHome,
  onToggleMute,
}: PauseModalProps) {
  return (
    <div className="fixed inset-0 z-40 bg-black/68 flex items-center justify-center p-4">
      <div className="w-full max-w-xs rounded-2xl bg-[#1e130c] border border-[#d6a95e]/45 p-5 text-[#fef7e6] shadow-2xl animate-modal-pop space-y-3">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-display text-xl font-bold">Jeda</h2>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Nyalakan suara' : 'Matikan suara'}
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>

        <button
          type="button"
          onClick={onResume}
          className="w-full h-11 rounded-xl bg-[#10b981] hover:bg-[#059669] text-[#022c22] font-display font-bold flex items-center justify-center gap-2 transition-colors"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Lanjutkan</span>
        </button>

        <button
          type="button"
          onClick={onRematch}
          className="w-full h-11 rounded-xl bg-white/10 hover:bg-white/15 text-[#fef7e6] font-semibold flex items-center justify-center gap-2 transition-colors"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Ulangi Papan</span>
        </button>

        <button
          type="button"
          onClick={onHome}
          className="w-full h-11 rounded-xl bg-white/5 hover:bg-white/10 text-[#fef7e6]/80 font-semibold flex items-center justify-center gap-2 transition-colors"
        >
          <Home className="w-4 h-4" />
          <span>Menu Utama</span>
        </button>
      </div>
    </div>
  );
}

interface VictoryModalProps {
  snapshot: HudSnapshot;
  isOnline?: boolean;
  isHost?: boolean;
  onRematch: () => void;
  onBackLobby?: () => void;
  onHome: () => void;
}

export function VictoryModal({
  snapshot,
  isOnline = false,
  isHost = true,
  onRematch,
  onBackLobby,
  onHome,
}: VictoryModalProps) {
  const sorted = [...snapshot.players].sort((a, b) => b.score - a.score);
  const firstWinner = snapshot.players.find((p) => snapshot.winnerIds.includes(p.id));
  const titleText =
    snapshot.mode === 'classic' && snapshot.winningTeam
      ? snapshot.winningTeam === 'white'
        ? 'Tim Putih Menang!'
        : 'Tim Hitam Menang!'
      : snapshot.winnerIds.length > 1
        ? 'Seri! Juara Bersama'
        : `${firstWinner?.name || firstWinner?.label || 'P1'} Menang!`;

  return (
    <div className="fixed inset-0 z-40 bg-black/74 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#1e130c] border-2 border-[#d6a95e] p-5 text-[#fef7e6] shadow-2xl animate-modal-pop space-y-4">
        <div className="text-center space-y-1">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#f59e0b]/20 text-[#fde047]">
            <Crown className="w-6 h-6 fill-current" />
          </div>
          <div className="text-xs font-medium text-[#d6a95e]">
            {snapshot.mode === 'classic' ? 'Karambol Klasik' : 'Karambol Poin'} · {snapshot.turnNumber} giliran
          </div>
          <h2 className="font-display text-2xl font-extrabold">{titleText}</h2>
        </div>

        <div className="divide-y divide-white/10">
          {sorted.map((p, idx) => {
            const isWin = snapshot.winnerIds.includes(p.id);
            return (
              <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`font-mono text-xs font-bold w-5 tabular-nums ${
                      isWin ? 'text-[#fde047]' : 'text-[#fef7e6]/55'
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: p.color }}
                  />
                  <div className="min-w-0">
                    <div className="font-bold truncate">
                      {p.name || p.label} {p.isBot && !p.name ? '· Bot' : ''}
                    </div>
                    <div className="text-[11px] text-[#fef7e6]/60 tabular-nums">
                      {p.coinsPocketed} keping{p.queenPocketed ? ' · Raja' : ''}
                      {p.fouls > 0 ? ` · ${p.fouls} foul` : ''}
                    </div>
                  </div>
                </div>
                <div className="font-mono text-base font-bold tabular-nums text-[#fef3c7] shrink-0">
                  {p.score}
                </div>
              </div>
            );
          })}
        </div>

        {isOnline && !isHost ? (
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onHome}
              className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/15 font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span>Keluar</span>
            </button>
            <div className="flex-1 h-12 rounded-xl bg-white/8 border border-white/15 flex items-center justify-center text-xs font-medium text-[#fef7e6]/75">
              Menunggu Room Master...
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={isOnline && onBackLobby ? onBackLobby : onHome}
              className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/15 font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Home className="w-4 h-4" />
              <span>{isOnline ? 'Lobby' : 'Menu'}</span>
            </button>
            <button
              type="button"
              onClick={onRematch}
              className="flex-1 h-12 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] font-display text-base font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Main Lagi</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
