// Copiado de desbravadores-abrantes/components/vana-quest/JoinForm.tsx @ aca118e — para voltar a sincronizar, comparar com esse commit.

import { useState } from 'react'
import { Play, RotateCcw } from 'lucide-react'
import { PlayerAvatar } from './PlayerAvatar'

interface ActiveSession {
  id: string
  pin: string
  status: string
  title: string
}

interface Props {
  user: any
  profile: any
  initialPin: string
  activeSessions?: ActiveSession[]
  /** Entra no jogo; devolve a mensagem de erro, ou null se correu bem. */
  onJoin: (pin: string, guestName: string) => Promise<string | null>
  /** Erro vindo de fora (ex.: PIN que não existe). */
  externalError?: string
}

const STATUS_LABEL: Record<string, string> = {
  waiting: 'Sala de espera',
  quest_intro: 'A começar',
  question_intro: 'A decorrer',
  question_active: 'Pergunta activa',
  question_results: 'A revelar resposta',
  question_leaderboard: 'Classificação',
}

export function JoinForm({ user, profile, initialPin, activeSessions = [], onJoin, externalError = '' }: Props) {
  const [pin, setPin] = useState(initialPin)
  const [guestName, setGuestName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const shownError = error || externalError

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    const result = await onJoin(pin.trim(), guestName.trim() || 'Convidado')

    if (result) {
      setError(result)
      setLoading(false)
    }
  }

  return (
    <div className="flex items-center justify-center min-h-[calc(100dvh-4rem)] px-4 py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img
            src="/images/VanaQuest.png"
            alt="VanaQuest"
            className="w-24 h-24 object-contain mx-auto mb-4 drop-shadow-2xl"
          />
          <h1 className="text-4xl font-black text-white tracking-tight">VanaQuest</h1>
          <p className="text-sky-200 mt-1">Entra no jogo com o teu PIN</p>
        </div>

        <form onSubmit={handleJoin} className="bg-white/10 backdrop-blur-sm rounded-3xl p-8 border border-white/20 space-y-4">
          <div>
            <label className="block text-xs font-bold text-sky-200 uppercase tracking-wider mb-2">
              PIN do jogo
            </label>
            <input
              type="text"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              required
              maxLength={6}
              className="w-full bg-white/20 border border-white/30 text-white placeholder-white/40 rounded-2xl px-5 py-4 text-3xl font-black text-center tracking-[0.5em] focus:outline-none focus:ring-2 focus:ring-white/50"
            />
          </div>

          {!user && (
            <div>
              <label className="block text-xs font-bold text-sky-200 uppercase tracking-wider mb-2">
                O teu nome
              </label>
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Como te chamas?"
                required
                maxLength={30}
                className="w-full bg-white/20 border border-white/30 text-white placeholder-white/40 rounded-2xl px-5 py-3.5 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-white/50"
              />
              <p className="text-xs text-sky-300 mt-1.5">
                O nome aparece no ecrã grande e na classificação.
              </p>
            </div>
          )}

          {user && (
            <div className="bg-white/10 rounded-2xl px-4 py-3 flex items-center gap-3">
              <PlayerAvatar
                name={profile?.full_name || '?'}
                avatarUrl={profile?.avatar_url || user?.user_metadata?.avatar_url}
                className="w-9 h-9"
                textClassName="text-sm"
                fallbackBg="bg-white/20"
              />
              <div>
                <p className="text-white font-semibold text-sm">{profile?.full_name}</p>
                <p className="text-sky-300 text-xs">Desbravador registado</p>
              </div>
            </div>
          )}

          {shownError && (
            <div className="bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 text-red-200 text-sm font-medium">
              {shownError}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || pin.length !== 6 || (!user && guestName.trim().length < 2)}
            className="w-full bg-white text-blue-900 font-black text-lg py-4 rounded-2xl hover:bg-sky-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all active:scale-95"
          >
            {loading ? 'A entrar...' : 'Entrar no jogo'}
          </button>
        </form>

        {/* Failsafe: jogos a decorrer onde já estás como participante */}
        {activeSessions.length > 0 && (
          <div className="mt-6 space-y-3">
            <div className="flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-sky-300" />
              <p className="text-sky-300 text-xs font-black uppercase tracking-widest">
                Jogo{activeSessions.length !== 1 ? 's' : ''} a decorrer
              </p>
            </div>
            {activeSessions.map((s) => (
              <a
                key={s.id}
                href={`/play?pin=${s.pin}`}
                className="block bg-gradient-to-r from-green-500/20 to-emerald-500/20 border border-green-400/40 rounded-2xl p-4 hover:from-green-500/30 hover:to-emerald-500/30 transition-all active:scale-[0.98]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-green-400/30 flex items-center justify-center flex-shrink-0">
                    <Play className="w-5 h-5 text-green-300 fill-green-300" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-green-300 bg-green-500/20 rounded-full px-2 py-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
                        {STATUS_LABEL[s.status] || 'A decorrer'}
                      </span>
                      <span className="text-white/40 text-[10px] font-mono">PIN {s.pin}</span>
                    </div>
                    <p className="text-white font-bold text-sm truncate">{s.title}</p>
                  </div>
                  <span className="text-white/60 text-xs font-bold flex-shrink-0">Voltar →</span>
                </div>
              </a>
            ))}
            <p className="text-sky-300/60 text-[11px] text-center pt-1">
              Reentras no jogo onde estavas, com a tua pontuação intacta.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
