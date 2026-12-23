import { useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  Link2,
  LogOut,
  Play,
  Plus,
  User,
  UserMinus,
  X,
} from 'lucide-react';
import type { RoomLobbyState } from '../game/netTypes';
import { BOT_DIFFICULTY_LABELS, type BotDifficulty, type CarromMode } from '../game/types';

interface RoomLobbyProps {
  room: RoomLobbyState;
  mySlotId: number;
  connected: boolean;
  onUpdateSettings: (patch: {
    playerCount?: number;
    mode?: CarromMode;
    difficulty?: BotDifficulty;
  }) => void;
  onToggleBot: (slotId: number) => void;
  onKickSlot: (slotId: number) => void;
  onStart: () => void;
  onLeave: () => void;
}

export function RoomLobby({
  room,
  mySlotId,
  connected,
  onUpdateSettings,
  onToggleBot,
  onKickSlot,
  onStart,
  onLeave,
}: RoomLobbyProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const isHost = mySlotId === room.hostSlotId;

  const copyText = async (text: string, which: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
    if (which === 'code') {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    } else {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1600);
    }
  };

  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${room.code}`;
  const humanCount = room.slots.filter((s) => s && !s.isBot && s.connected).length;
  const botCount = room.slots.filter((s) => s && s.isBot).length;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-black/45">
      <div className="w-full max-w-md rounded-2xl bg-[#1e130c]/95 border border-[#d6a95e]/55 p-4 sm:p-5 text-[#fef7e6] shadow-2xl animate-modal-pop space-y-4">
        {/* Header: Room Code & Leave */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold text-[#d6a95e] flex items-center gap-1.5">
              <span>Lobby Room</span>
              <span aria-hidden="true">·</span>
              <span>{connected ? 'Terhubung' : 'Menghubungkan...'}</span>
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="font-mono text-2xl sm:text-3xl font-bold tracking-[0.14em] tabular-nums text-[#fef7e6]">
                {room.code}
              </span>
              <button
                type="button"
                onClick={() => void copyText(room.code, 'code')}
                aria-label="Salin kode room"
                className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-[#34d399]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Disalin' : 'Kode'}</span>
              </button>
              <button
                type="button"
                onClick={() => void copyText(inviteUrl, 'link')}
                aria-label="Salin link undangan"
                className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-[#34d399]" /> : <Link2 className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Disalin' : 'Link'}</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onLeave}
            aria-label="Keluar room"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {/* Player Slots */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#d6a95e]">
            <span>Pemain ({humanCount} orang · {botCount} bot)</span>
            {isHost && <span className="text-[#fde047]">Anda Room Master</span>}
          </div>

          <div className="grid grid-cols-1 gap-1.5">
            {room.slots.map((slot, idx) => {
              const isMe = idx === mySlotId;
              return (
                <div
                  key={idx}
                  className="h-12 rounded-xl border px-3 flex items-center justify-between gap-2"
                  style={{
                    backgroundColor: slot ? `${slot.color}22` : 'rgba(255,255,255,0.04)',
                    borderColor: slot ? `${slot.color}88` : 'rgba(255,255,255,0.12)',
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-7 h-7 rounded-lg flex items-center justify-center font-display text-xs font-bold shrink-0"
                      style={{
                        backgroundColor: slot ? slot.color : 'rgba(255,255,255,0.12)',
                        color: '#fef7e6',
                      }}
                    >
                      P{idx + 1}
                    </span>

                    {slot ? (
                      <div className="flex items-center gap-1.5 min-w-0">
                        {slot.isBot ? (
                          <Bot className="w-3.5 h-3.5 text-[#d6a95e] shrink-0" />
                        ) : (
                          <User className="w-3.5 h-3.5 text-[#fef7e6] shrink-0" />
                        )}
                        <span className="text-sm font-bold truncate">
                          {slot.name}
                          {isMe ? ' (Anda)' : ''}
                        </span>
                        {slot.isHost && (
                          <Crown
                            className="w-3.5 h-3.5 text-[#fde047] fill-current shrink-0"
                            aria-label="Room Master"
                          />
                        )}
                        {room.mode === 'classic' && (
                          <span
                            className={`w-2.5 h-2.5 rounded-full border shrink-0 ${
                              slot.assignedColor === 'white'
                                ? 'bg-[#fff7e0] border-[#bfa372]'
                                : 'bg-[#2d2622] border-[#786b62]'
                            }`}
                          />
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-[#fef7e6]/45">Menunggu pemain...</span>
                    )}
                  </div>

                  {/* Host slot management */}
                  {isHost && !isMe && (
                    <div className="flex items-center gap-1 shrink-0">
                      {!slot ? (
                        <button
                          type="button"
                          onClick={() => onToggleBot(idx)}
                          className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Bot</span>
                        </button>
                      ) : slot.isBot ? (
                        <button
                          type="button"
                          onClick={() => onToggleBot(idx)}
                          aria-label="Hapus bot"
                          className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onKickSlot(idx)}
                          aria-label="Keluarkan pemain"
                          className="w-8 h-8 rounded-lg bg-red-500/20 hover:bg-red-500/35 text-red-200 flex items-center justify-center"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Settings: interactive for Room Master, read-only summary for guests */}
        {isHost ? (
          <div className="space-y-2.5 pt-1 border-t border-white/10">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] font-semibold text-[#d6a95e] mb-1">Kapasitas</div>
                <div className="grid grid-cols-3 gap-1 bg-black/35 p-1 rounded-xl">
                  {[2, 3, 4].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => onUpdateSettings({ playerCount: cnt })}
                      className={`h-8 rounded-lg text-xs font-bold tabular-nums transition-colors ${
                        room.playerCount === cnt
                          ? 'bg-[#fef7e6] text-[#1e130c]'
                          : 'text-[#fef7e6]/70 hover:text-[#fef7e6]'
                      }`}
                    >
                      {cnt}P
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[#d6a95e] mb-1">Mode</div>
                <div className="grid grid-cols-2 gap-1 bg-black/35 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ mode: 'points' })}
                    className={`h-8 rounded-lg text-xs font-bold transition-colors ${
                      room.mode === 'points'
                        ? 'bg-[#f59e0b] text-[#1e130c]'
                        : 'text-[#fef7e6]/70 hover:text-[#fef7e6]'
                    }`}
                  >
                    Poin
                  </button>
                  <button
                    type="button"
                    disabled={room.playerCount === 3}
                    onClick={() => onUpdateSettings({ mode: 'classic' })}
                    className={`h-8 rounded-lg text-xs font-bold transition-colors ${
                      room.mode === 'classic'
                        ? 'bg-[#fef7e6] text-[#1e130c]'
                        : room.playerCount === 3
                          ? 'text-[#fef7e6]/30 cursor-not-allowed'
                          : 'text-[#fef7e6]/70 hover:text-[#fef7e6]'
                    }`}
                  >
                    Klasik
                  </button>
                </div>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-[#d6a95e] mb-1">Level Bot</div>
              <div className="grid grid-cols-3 gap-1 bg-black/35 p-1 rounded-xl">
                {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => onUpdateSettings({ difficulty: d })}
                    className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                      room.difficulty === d
                        ? 'bg-[#d6a95e] text-[#1e130c]'
                        : 'text-[#fef7e6]/70 hover:text-[#fef7e6]'
                    }`}
                  >
                    {BOT_DIFFICULTY_LABELS[d]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center text-xs text-[#fef7e6]/75 pt-2 border-t border-white/10">
            {room.playerCount} Pemain · Mode {room.mode === 'classic' ? 'Klasik' : 'Poin'} · Bot{' '}
            {BOT_DIFFICULTY_LABELS[room.difficulty]}
          </div>
        )}

        {/* Primary Action */}
        {isHost ? (
          <button
            type="button"
            onClick={onStart}
            className="w-full h-12 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] active:scale-[0.98] text-[#fef7e6] font-display text-base font-bold flex items-center justify-center gap-2 transition-all"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Mulai Permainan</span>
          </button>
        ) : (
          <div className="h-12 rounded-xl bg-white/8 border border-white/15 flex items-center justify-center text-sm font-medium text-[#fef7e6]/80">
            Menunggu Room Master memulai...
          </div>
        )}
      </div>
    </div>
  );
}
