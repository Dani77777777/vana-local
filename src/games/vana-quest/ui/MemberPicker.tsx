/**
 * Modo Oficial: "Quem és tu?" — o jogador escolhe o nome na lista de membros do clube
 * (com foto e pesquisa) ou entra como convidado. Quem já está na sala fica a cinzento;
 * o anfitrião pode libertá-lo (mudou de telemóvel).
 */
import { useMemo, useState } from 'react'
import { Search, UserPlus } from 'lucide-react'
import { PlayerAvatar } from './PlayerAvatar'
import { shortDisplayName } from '@/utils/display-name'

interface Member { id: string; nome: string; avatar_url: string | null; taken: boolean }

const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function MemberPicker({ members, onPick, onGuest, error, gameStarted, logo = '/images/VanaQuest.png' }: {
  members: Member[]
  onPick: (id: string) => Promise<string | null>
  /** Sem isto não há "Entrar como convidado" (o VanaCamp oficial é só para membros). */
  onGuest?: () => void
  logo?: string
  error?: string
  gameStarted: boolean
}) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const visible = useMemo(() => {
    const q = norm(query.trim())
    return q ? members.filter((m) => norm(m.nome).includes(q)) : members
  }, [members, query])

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-900 via-blue-900 to-indigo-900 px-4 py-6">
      <div className="max-w-md mx-auto space-y-4">
        <div className="text-center">
          <img src={logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" />
          <h1 className="text-3xl font-black text-white">Quem és tu?</h1>
          <p className="text-sky-200 text-sm mt-1">{gameStarted ? 'Se mudaste de telemóvel, escolhe o teu nome depois de o anfitrião te libertar.' : 'Toca no teu nome.'}</p>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-white/50 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Procurar o teu nome…"
            className="w-full bg-white/15 border border-white/25 text-white placeholder-white/40 rounded-2xl pl-10 pr-4 py-3 focus:outline-none focus:ring-2 focus:ring-white/40"
          />
        </div>
        {(err || error) && <div className="bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 text-red-200 text-sm font-medium">{err || error}</div>}
        <div className="grid grid-cols-3 gap-2.5">
          {visible.map((m) => (
            <button
              key={m.id}
              disabled={m.taken || !!busy}
              onClick={async () => {
                setBusy(m.id)
                setErr('')
                const e = await onPick(m.id)
                if (e) setErr(e)
                setBusy(null)
              }}
              className={`flex flex-col items-center gap-1.5 rounded-2xl p-2.5 border transition-all ${
                m.taken ? 'bg-white/5 border-white/5 opacity-35' : 'bg-white/10 border-white/15 active:scale-95'
              } ${busy === m.id ? 'ring-2 ring-white' : ''}`}
            >
              <PlayerAvatar name={m.nome} avatarUrl={m.avatar_url} className="w-14 h-14" textClassName="text-xl" fallbackBg="bg-blue-500" />
              <span className="text-white text-xs font-bold leading-tight text-center line-clamp-2">{shortDisplayName(m.nome)}</span>
              {m.taken && <span className="text-[9px] text-sky-300 uppercase tracking-wider">na sala</span>}
            </button>
          ))}
        </div>
        {visible.length === 0 && <p className="text-center text-sky-300 text-sm">Ninguém com esse nome.</p>}
        {onGuest && (
        <button onClick={onGuest} disabled={gameStarted} className="w-full flex items-center justify-center gap-2 bg-white text-blue-900 font-black py-3.5 rounded-2xl disabled:opacity-40">
          <UserPlus className="w-5 h-5" /> Sou convidado
        </button>
        )}
      </div>
    </div>
  )
}
