import { useState } from 'react';
import { Bot, HelpCircle, Music, Play, User, Volume2, VolumeX, X } from 'lucide-react';
import {
  BASE_PLAYER_SLOTS,
  BOT_DIFFICULTY_LABELS,
  getClassicTeam,
  type BotDifficulty,
  type CarromMode,
} from '../game/types';
import type { CarromStats } from '../game/storage';

interface TitleScreenProps {
  playerCount: number;
  botFlags: boolean[];
  difficulty: BotDifficulty;
  mode: CarromMode;
  muted: boolean;
  musicMuted: boolean;
  stats: CarromStats;
  onChangePlayerCount: (count: number) => void;
  onToggleBot: (playerId: number) => void;
  onChangeDifficulty: (diff: BotDifficulty) => void;
  onChangeMode: (mode: CarromMode) => void;
  onToggleMute: () => void;
  onToggleMusic: () => void;
  onStartLocal: () => void;
}

export function CarromLogoLockup({ className = 'w-[216px] sm:w-[258px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 96" className={className} role="img" aria-label="Karambol">
      <g transform="translate(160, 20)">
        <circle cx="-26" cy="0" r="9.5" fill="#fff7e0" stroke="#452515" strokeWidth="2" />
        <circle cx="-26" cy="0" r="5" fill="none" stroke="#bfa372" strokeWidth="1.2" />
        <circle cx="26" cy="0" r="9.5" fill="#2d2622" stroke="#120c09" strokeWidth="2" />
        <circle cx="26" cy="0" r="5" fill="none" stroke="#786b62" strokeWidth="1.2" />
        <circle cx="0" cy="-2" r="10.5" fill="#dc2626" stroke="#450a0a" strokeWidth="2" />
        <circle cx="0" cy="-2" r="3" fill="#fef08a" />
      </g>
      <text
        x="160"
        y="71"
        textAnchor="middle"
        fontFamily="Bricolage Grotesque, system-ui, sans-serif"
        fontWeight="800"
        fontSize="50"
        letterSpacing="-1.2"
        fill="#241208"
        transform="translate(0, 4)"
      >
        Karambol
      </text>
      <text
        x="160"
        y="71"
        textAnchor="middle"
        fontFamily="Bricolage Grotesque, system-ui, sans-serif"
        fontWeight="800"
        fontSize="50"
        letterSpacing="-1.2"
        fill="#fef7e6"
        stroke="#4a2614"
        strokeWidth="2.5"
        paintOrder="stroke fill"
      >
        Karambol
      </text>
      <rect x="86" y="83" width="148" height="3.5" rx="2" fill="#d6a95e" />
    </svg>
  );
}

export function TitleScreen({
  playerCount,
  botFlags,
  difficulty,
  mode,
  muted,
  musicMuted,
  stats,
  onChangePlayerCount,
  onToggleBot,
  onChangeDifficulty,
  onChangeMode,
  onToggleMute,
  onToggleMusic,
  onStartLocal,
}: TitleScreenProps) {
  const [showRules, setShowRules] = useState(false);

  const activeSlots = BASE_PLAYER_SLOTS.slice(0, playerCount);
  const humanCount = activeSlots.filter((s) => !botFlags[s.id]).length;
  const hasAnyBot = humanCount < playerCount;

  return (
    <div className="fixed inset-0 z-30 flex flex-col items-center justify-between p-4 sm:p-6 pointer-events-none">
      {/* Top quiet controls */}
      <div className="w-full max-w-md flex items-center justify-between pointer-events-auto">
        <div className="text-xs font-medium text-[#fef7e6]/85 drop-shadow-sm whitespace-nowrap">
          {playerCount} Pemain · {humanCount} Manusia · {playerCount - humanCount} Bot
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRules(true)}
            aria-label="Aturan dan statistik"
            className="w-10 h-10 rounded-full bg-[#24150d]/85 border border-[#d6a95e]/45 text-[#fef7e6] flex items-center justify-center hover:bg-[#3a2216] transition-colors"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMusic}
            aria-label={musicMuted ? 'Nyalakan musik' : 'Matikan musik'}
            title={musicMuted ? 'Musik mati' : 'Musik aktif'}
            className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors ${
              musicMuted || muted
                ? 'bg-[#24150d]/65 border-[#d6a95e]/25 text-[#fef7e6]/45 hover:bg-[#3a2216]'
                : 'bg-[#24150d]/85 border-[#d6a95e]/55 text-[#fde68a] hover:bg-[#3a2216]'
            }`}
          >
            <Music className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Nyalakan suara' : 'Matikan suara'}
            className="w-10 h-10 rounded-full bg-[#24150d]/85 border border-[#d6a95e]/45 text-[#fef7e6] flex items-center justify-center hover:bg-[#3a2216] transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Center Lockup floating over crisp Carrom board */}
      <div className="my-auto py-1 drop-shadow-[0_6px_18px_rgba(0,0,0,0.68)]">
        <CarromLogoLockup />
      </div>

      {/* Setup Card */}
      <div className="w-full max-w-md pointer-events-auto animate-modal-pop bg-[#1e130c]/93 border border-[#d6a95e]/45 rounded-2xl p-4 sm:p-5 shadow-[0_18px_44px_rgba(0,0,0,0.58)] space-y-3.5">
        {/* Jumlah Pemain & Mode */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] font-semibold text-[#d6a95e] mb-1.5">
              Jumlah Pemain
            </div>
            <div className="grid grid-cols-3 gap-1 bg-black/35 p-1 rounded-xl">
              {[2, 3, 4].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => onChangePlayerCount(cnt)}
                  className={`h-9 rounded-lg text-sm font-bold tabular-nums transition-colors whitespace-nowrap ${
                    playerCount === cnt
                      ? 'bg-[#fef7e6] text-[#1e130c]'
                      : 'text-[#fef7e6]/75 hover:text-[#fef7e6]'
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold text-[#d6a95e] mb-1.5">
              Mode Main
            </div>
            <div className="grid grid-cols-2 gap-1 bg-black/35 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => onChangeMode('points')}
                className={`h-9 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                  mode === 'points'
                    ? 'bg-[#f59e0b] text-[#1e130c]'
                    : 'text-[#fef7e6]/75 hover:text-[#fef7e6]'
                }`}
              >
                Poin
              </button>
              <button
                type="button"
                disabled={playerCount === 3}
                onClick={() => onChangeMode('classic')}
                className={`h-9 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                  mode === 'classic'
                    ? 'bg-[#fef7e6] text-[#1e130c]'
                    : playerCount === 3
                      ? 'text-[#fef7e6]/30 cursor-not-allowed'
                      : 'text-[#fef7e6]/75 hover:text-[#fef7e6]'
                }`}
              >
                Klasik
              </button>
            </div>
          </div>
        </div>

        {hasAnyBot && (
          <div>
            <div className="text-[11px] font-semibold text-[#d6a95e] mb-1.5">
              Level Bot
            </div>
            <div className="grid grid-cols-3 gap-1 bg-black/35 p-1 rounded-xl">
              {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onChangeDifficulty(d)}
                  className={`h-9 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    difficulty === d
                      ? 'bg-[#d6a95e] text-[#1e130c]'
                      : 'text-[#fef7e6]/75 hover:text-[#fef7e6]'
                  }`}
                >
                  {BOT_DIFFICULTY_LABELS[d]}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="text-[11px] font-semibold text-[#d6a95e] mb-1.5">
            Ketuk slot untuk ganti Pemain / Bot
          </div>
          <div
            className={`grid gap-2 ${
              playerCount === 2 ? 'grid-cols-2' : playerCount === 3 ? 'grid-cols-3' : 'grid-cols-4'
            }`}
          >
            {activeSlots.map((slot) => {
              const isBot = Boolean(botFlags[slot.id]);
              const team = getClassicTeam(slot.id, playerCount);
              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => onToggleBot(slot.id)}
                  className="h-[58px] rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-transform active:scale-95"
                  style={{
                    backgroundColor: isBot ? 'rgba(255,255,255,0.06)' : `${slot.color}30`,
                    borderColor: isBot ? 'rgba(255,255,255,0.18)' : slot.color,
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: slot.color }}
                    />
                    <span className="font-display text-xs font-bold text-[#fef7e6]">
                      {slot.label}
                    </span>
                    {mode === 'classic' && (
                      <span
                        className={`w-2.5 h-2.5 rounded-full border shrink-0 ${
                          team === 'white'
                            ? 'bg-[#fff7e0] border-[#bfa372]'
                            : 'bg-[#2d2622] border-[#786b62]'
                        }`}
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1 text-[11px] font-medium text-[#fef7e6]/88 whitespace-nowrap">
                    {isBot ? (
                      <>
                        <Bot className="w-3 h-3 text-[#d6a95e]" />
                        <span>Bot</span>
                      </>
                    ) : (
                      <>
                        <User className="w-3 h-3 text-[#fef7e6]" />
                        <span>Pemain</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={onStartLocal}
          className="w-full h-12 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] active:scale-[0.98] text-[#fef7e6] font-display text-base font-bold flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(220,38,38,0.35)] transition-all whitespace-nowrap"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Mulai Karambol</span>
        </button>

        <p className="text-center text-[11px] text-[#fef7e6]/65 leading-snug">
          HP: tarik mundur gaco · Laptop: arahkan mouse & tahan klik kiri / Space
        </p>
      </div>

      {/* Rules Modal */}
      {showRules && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 pointer-events-auto"
          onClick={() => setShowRules(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#1e130c] border border-[#d6a95e]/50 p-5 text-[#fef7e6] shadow-2xl animate-modal-pop space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Cara Main Karambol</h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label="Tutup"
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-[#fef7e6]/85 leading-relaxed">
              <p>
                <strong className="text-[#fef7e6]">Di Smartphone:</strong> Geser slider atau ketuk garis sisi Anda, lalu sentuh & tarik mundur gaco untuk membidik.
              </p>
              <p>
                <strong className="text-[#fef7e6]">Di Laptop:</strong> Arahkan mouse & tahan klik kiri di papan untuk mengisi tenaga tembak (atau pakai A/D geser, W/S putar, tahan Space).
              </p>
              <p>
                <strong className="text-[#f59e0b]">Poin vs Klasik:</strong> Mode Poin (Putih 10, Hitam 20, Raja 50). Mode Klasik (Putih vs Hitam, wajib tutup Raja).
              </p>
            </div>

            <div className="pt-3 border-t border-white/15 flex items-center justify-between text-xs text-[#d6a95e] tabular-nums">
              <span>Main: {stats.matchesPlayed}x</span>
              <span>Skor tertinggi: {stats.highestScore}</span>
              <span>Raja: {stats.queensPocketed}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
