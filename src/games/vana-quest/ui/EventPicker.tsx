/**
 * Modo Evento: "De que núcleo és?" → o nome (com pesquisa), ou entrar como convidado, que pode
 * dizer o núcleo. Quem já está na sala fica a cinzento, como no modo Oficial (MemberPicker).
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ChevronRight, Search, UserPlus } from 'lucide-react'

interface Nucleo { id: string; nome: string }
interface Inscrito { id: string; nome: string; taken: boolean }

const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** "Desbravadores de Braga" → "Braga": na lista dos núcleos o começo repete-se e só atrapalha. */
const curto = (nome: string) => nome.replace(/^desbravadores\s+(?:de|do|da|dos|das)\s+/i, '')

const input = 'w-full bg-white/15 border border-white/25 text-white placeholder-white/40 rounded-2xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-white/40'
const row = 'w-full flex items-center gap-3 rounded-2xl px-4 py-3.5 border text-left font-bold text-white transition-all'

export function EventPicker({ pin, nucleos, gameStarted, onPick, onGuest }: {
  pin: string
  nucleos: Nucleo[]
  gameStarted: boolean
  onPick: (id: string) => Promise<string | null>
  onGuest: (name: string, nucleoId: string | null) => Promise<string | null>
}) {
  const [step, setStep] = useState<'nucleo' | 'nome' | 'convidado'>('nucleo')
  const [nucleo, setNucleo] = useState<Nucleo | null>(null)
  const [people, setPeople] = useState<Inscrito[] | null>(null)
  const [query, setQuery] = useState('')
  const [guestName, setGuestName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Os nomes do núcleo pedem-se à parte (não vêm no estado do jogo) e renovam-se enquanto se escolhe.
  useEffect(() => {
    if (step !== 'nome' || !nucleo) return
    let stop = false
    const load = () => fetch(`/api/play/roster?pin=${pin}&nucleo=${encodeURIComponent(nucleo.id)}`)
      .then((r) => r.json())
      .then((d: Inscrito[]) => { if (!stop) setPeople(d) })
      .catch(() => {})
    load()
    const t = setInterval(load, 5000)
    return () => { stop = true; clearInterval(t) }
  }, [step, nucleo, pin])

  const go = (to: typeof step) => { setStep(to); setQuery(''); setError('') }
  const send = async (fn: () => Promise<string | null>) => {
    setBusy(true)
    setError('')
    setError((await fn()) ?? '')
    setBusy(false)
  }
  const q = norm(query.trim())
  const shownNucleos = useMemo(() => (q ? nucleos.filter((n) => norm(n.nome).includes(q)) : nucleos), [nucleos, q])
  const shownPeople = useMemo(() => (q ? (people ?? []).filter((m) => norm(m.nome).includes(q)) : people ?? []), [people, q])

  const title = { nucleo: 'De que núcleo és?', nome: 'Quem és tu?', convidado: 'Entrar como convidado' }[step]
  const hint = {
    nucleo: 'Toca no teu núcleo.',
    nome: gameStarted ? 'Se mudaste de telemóvel, escolhe o teu nome depois de o anfitrião te libertar.' : nucleo?.nome,
    convidado: 'Para quem não está inscrito no evento.',
  }[step]

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-blue-900 via-blue-900 to-indigo-900 px-4 py-6">
      <div className="max-w-md mx-auto space-y-4">
        {step !== 'nucleo' && (
          <button onClick={() => { go('nucleo'); setPeople(null) }} className="flex items-center gap-1.5 text-sky-200 text-sm font-bold py-1"><ArrowLeft className="w-4 h-4" /> Escolher outro núcleo</button>
        )}
        <div className="text-center">
          <img src="/images/VanaQuest.png" alt="" className="w-16 h-16 object-contain mx-auto mb-2" />
          <h1 className="text-3xl font-black text-white">{title}</h1>
          <p className="text-sky-200 text-sm mt-1">{hint}</p>
        </div>
        {error && <div role="alert" className="bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 text-red-200 text-sm font-medium">{error}</div>}

        {(step === 'nome' || (step === 'nucleo' && nucleos.length > 8)) && (
          <div className="relative">
            <Search className="w-4 h-4 text-white/50 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Procurar" placeholder={step === 'nome' ? 'Procurar o teu nome…' : 'Procurar o teu núcleo…'} className={`${input} pl-10`} />
          </div>
        )}

        {step === 'nucleo' && (
          <div className="space-y-2">
            {shownNucleos.map((n) => (
              <button key={n.id} onClick={() => { setNucleo(n); setPeople(null); go('nome') }} className={`${row} bg-white/10 border-white/15 active:scale-[0.98]`}>
                <span className="flex-1 min-w-0">{curto(n.nome)}</span><ChevronRight className="w-5 h-5 text-white/40" />
              </button>
            ))}
            {shownNucleos.length === 0 && <p className="text-center text-sky-300 text-sm">Nenhum núcleo com esse nome.</p>}
          </div>
        )}

        {step === 'nome' && (people === null ? <p className="text-center text-sky-300 text-sm">A carregar os nomes…</p> : (
          <div className="space-y-2">
            {shownPeople.map((m) => (
              <button key={m.id} disabled={m.taken || busy} onClick={() => send(() => onPick(m.id))} className={`${row} ${m.taken ? 'bg-white/5 border-white/5 opacity-40' : 'bg-white/10 border-white/15 active:scale-[0.98]'}`}>
                <span className="flex-1 min-w-0">{m.nome}</span>
                {m.taken && <span className="text-[10px] text-sky-300 uppercase tracking-wider">na sala</span>}
              </button>
            ))}
            {shownPeople.length === 0 && <p className="text-center text-sky-300 text-sm">Ninguém com esse nome. Se não estás inscrito, entra como convidado.</p>}
          </div>
        ))}

        {step === 'convidado' ? (
          <form onSubmit={(e) => { e.preventDefault(); send(() => onGuest(guestName, nucleo?.id ?? null)) }} className="space-y-3">
            <label className="block text-sm font-bold text-sky-200">O teu nome
              <input value={guestName} onChange={(e) => setGuestName(e.target.value)} maxLength={30} placeholder="Como te chamas?" className={`${input} mt-1.5 text-lg`} />
            </label>
            <label className="block text-sm font-bold text-sky-200">O teu núcleo (se tiveres)
              <select value={nucleo?.id ?? ''} onChange={(e) => setNucleo(nucleos.find((n) => n.id === e.target.value) ?? null)} className={`${input} mt-1.5`}>
                <option value="" className="text-gray-900">Nenhum ou não está na lista</option>
                {nucleos.map((n) => <option key={n.id} value={n.id} className="text-gray-900">{n.nome}</option>)}
              </select>
            </label>
            <button disabled={busy || gameStarted || guestName.trim().length < 2} className="w-full bg-white text-blue-900 font-black text-lg py-4 rounded-2xl disabled:opacity-40">
              {gameStarted ? 'O jogo já começou' : busy ? 'A entrar…' : 'Entrar no jogo'}
            </button>
          </form>
        ) : (
          <button onClick={() => go('convidado')} disabled={gameStarted} className="w-full flex items-center justify-center gap-2 bg-white text-blue-900 font-black py-3.5 rounded-2xl disabled:opacity-40">
            <UserPlus className="w-5 h-5" /> Não estou inscrito
          </button>
        )}
      </div>
    </div>
  )
}
