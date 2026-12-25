import { DEVICE_NAME_EXAMPLE, HOST_DEVICE, ON_ANDROID } from '@app/shared/device'
import { useCallback, useEffect, useState } from 'react'
import { WordsSetupButtons } from '@app/games/vana-words/ui/WordsSetup'
import { EspadaSetupForm } from '@app/games/vana-espada/ui/EspadaSetup'
import { CampSetupForm } from '@app/games/vana-camp/ui/CampSetup'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ShieldCheck, Lock, Unlock, RefreshCw, Play, ChevronDown, ChevronRight, LogOut, Loader2, ExternalLink, AlertTriangle } from 'lucide-react'
import { hostApi, hostBridge } from '../lib/host'
import { useShellStatus } from './HostShell'
import type { RoomInfo } from '@app/shared/types'

export interface OfficialStatus {
  status: 'none' | 'pending' | 'needs-pin' | 'active' | 'expired' | 'revoked' | 'needs-update' | 'no-package'
  clube: { id: string; nome: string; site: string; logoDataUrl: string | null } | null
  deviceName: string | null
  coordenadorNome: string | null
  expiraEm: string | null
  lastSyncAt: string | null
  lastError: string | null
  pending: { codigo: string; expiraEm: string; urlAtivacao: string; failed?: string } | null
  unlocked: boolean
  pinLockedForMs: number
  jogosAtivos?: string[]
  /** Modo Evento: o evento para que o PC foi ativado. */
  evento?: { id: string; nome: string; inicio: string; fim: string } | null
  /** Fila dos resultados dos jogos oficiais (fase 3). */
  results?: {
    pending: number
    rejected: { id: string; title: string; reason: string | null; played_at: string }[]
    needsUpdate: boolean
    lastError: string | null
    sending: boolean
  }
}

/** Estas peças servem os dois modos ativados: Oficial (site do clube) e Evento (hub nacional, EventPage.tsx). */
export type Base = '/official' | '/event' | '/duel'

/** "3 jogos por enviar ao clube" · Enviar agora · rejeitados com o motivo. */
export function ResultsBox({ o, onChanged, base = '/official' }: { o: Pick<OfficialStatus, 'results'>; onChanged: () => void; base?: Base }) {
  const dest = base === '/official' ? 'clube' : 'hub'
  const r = o.results
  const [busy, setBusy] = useState(false)
  if (!r || (r.pending === 0 && r.rejected.length === 0)) return null
  return (
    <div className="rounded-2xl border p-3 space-y-2 bg-stone-50">
      {r.pending > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-bold text-gray-900 flex-1">
            {r.pending} jogo{r.pending !== 1 ? 's' : ''} por enviar ao {dest}
          </p>
          <button
            disabled={busy || r.sending}
            onClick={async () => {
              setBusy(true)
              try {
                const s = await hostApi<OfficialStatus>('POST', `${base}/send-results`)
                if (s.results?.pending === 0) toast.success(base === '/official' ? 'Pontos enviados ao clube.' : 'Jogos enviados ao hub.')
                else toast.message(s.results?.lastError ?? 'Ainda há jogos por enviar.')
                onChanged()
              } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
            }}
            className="flex items-center gap-1.5 bg-blue-700 text-white text-sm font-bold px-3 py-1.5 rounded-xl disabled:opacity-50"
          >
            {busy || r.sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Enviar agora
          </button>
          {r.needsUpdate
            ? <p className="w-full text-xs text-amber-700 font-semibold">Atualiza a app para enviar os jogos. Eles ficam guardados.</p>
            : r.lastError && <p className="w-full text-xs text-gray-500">{r.lastError} Tenta outra vez sozinho.</p>}
        </div>
      )}
      {r.rejected.map((x) => (
        <div key={x.id} className="text-xs bg-red-50 border border-red-100 rounded-xl p-2.5 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0" />
          <div className="flex-1">
            <p className="font-semibold text-red-800">{x.title} ({fmt(x.played_at)}) — o {base === '/official' ? 'site recusou os pontos' : 'hub recusou o jogo'}</p>
            <p className="text-red-700">{x.reason}</p>
          </div>
          <button onClick={async () => { await hostApi('POST', `${base}/results/${x.id}/dismiss`).catch(() => {}); onChanged() }} className="text-red-700 underline">Ocultar</button>
        </div>
      ))}
    </div>
  )
}

export const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '—')

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : 'Erro'
}

/** PIN de 4 a 6 algarismos (escrever duas vezes ao escolher). */
function PinInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <input
      type="password"
      inputMode="numeric"
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      placeholder="••••"
      className="w-full border rounded-2xl px-4 py-3 text-2xl font-black tracking-[0.5em] text-center"
    />
  )
}

export function ChoosePin({ onDone, base = '/official' }: { onDone: () => void; base?: Base }) {
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-3">
      <p className="font-bold text-gray-900">Escolhe o PIN local</p>
      <p className="text-sm text-gray-600">4 a 6 algarismos. Serve para iniciar jogos {base === '/event' ? 'do evento e para ver as perguntas' : 'oficiais e para ver as quests oficiais'} neste {HOST_DEVICE}. Não é a palavra-passe da conta e nunca sai do {HOST_DEVICE}.</p>
      <PinInput value={pin} onChange={setPin} autoFocus />
      <PinInput value={again} onChange={setAgain} />
      <button
        disabled={busy || pin.length < 4 || pin !== again}
        onClick={async () => {
          setBusy(true)
          try { await hostApi('POST', `${base}/pin`, { pin }); toast.success(base === '/event' ? 'Evento pronto a jogar.' : 'Modo Oficial pronto.'); onDone() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
        }}
        className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl disabled:opacity-50"
      >
        {pin && again && pin !== again ? 'Os PINs não são iguais' : 'Guardar PIN'}
      </button>
    </div>
  )
}

/** "Ativar modo Oficial": escolher o clube e o nome do PC → código → (o coordenador confirma) → PIN. */
function ActivateForm({ onStarted }: { onStarted: () => void }) {
  const [clubs, setClubs] = useState<{ id: string; nome: string; site: string }[]>([])
  const [site, setSite] = useState('')
  const [other, setOther] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    hostApi<{ clubes: { id: string; nome: string; site: string }[] }>('GET', '/clubs').then((d) => {
      setClubs(d.clubes)
      setSite((s) => s || d.clubes[0]?.site || '')
    }).catch(() => {})
  }, [])
  const chosen = site === '__other' ? other : site
  return (
    <div className="space-y-3">
      <label className="block text-sm font-semibold text-gray-700">Clube
        <select value={site} onChange={(e) => setSite(e.target.value)} className="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white">
          {clubs.map((c) => <option key={c.id} value={c.site}>{c.nome}</option>)}
          <option value="__other">Outro clube…</option>
        </select>
      </label>
      {site === '__other' && (
        <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="https://site-do-clube.pt" className="w-full border rounded-xl px-3 py-2.5" />
      )}
      <label className="block text-sm font-semibold text-gray-700">Nome deste {HOST_DEVICE}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={DEVICE_NAME_EXAMPLE} className="mt-1 w-full border rounded-xl px-3 py-2.5" />
      </label>
      <button
        disabled={busy || !chosen || !name.trim()}
        onClick={async () => {
          setBusy(true)
          try {
            const o = await hostApi<OfficialStatus>('POST', '/official/activate', { site: chosen, deviceName: name })
            onStarted()
            if (o.pending) hostBridge()?.openExternal?.(o.pending.urlAtivacao)
          } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
        }}
        className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" />} Pedir código de ativação
      </button>
      <p className="text-xs text-gray-400">Precisa de internet só agora. Um coordenador confirma o código no site do clube; a app nunca pede a palavra-passe da conta.</p>
    </div>
  )
}

/** Cartão do modo Oficial no ecrã inicial. */
export function OfficialCard() {
  const { status, refresh } = useShellStatus()
  const o = (status as unknown as { official?: OfficialStatus } | null)?.official
  const [showActivate, setShowActivate] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!o) return null

  const act = async (path: string, ok?: string) => {
    setBusy(true)
    try { await hostApi('POST', path); if (ok) toast.success(ok); refresh() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }

  const header = (
    <div className="flex items-center gap-3">
      {o.clube?.logoDataUrl
        ? <img src={o.clube.logoDataUrl} alt="" className="w-11 h-11 object-contain" />
        : <div className="w-11 h-11 rounded-2xl bg-blue-100 flex items-center justify-center"><ShieldCheck className="w-6 h-6 text-blue-700" /></div>}
      <div>
        <h2 className="font-black text-xl text-gray-900">Modo Oficial</h2>
        <p className="text-sm text-gray-500">{o.clube ? o.clube.nome : 'Conteúdo do clube e pontos para o ranking.'}</p>
      </div>
    </div>
  )

  let body: React.ReactNode
  switch (o.status) {
    case 'none':
      body = showActivate ? <ActivateForm onStarted={() => { setShowActivate(false); refresh() }} /> : (
        <>
          <p className="text-sm text-gray-600">Um coordenador ativa a app uma vez, com internet. Depois joga-se sem net com o conteúdo do clube.</p>
          <button onClick={() => setShowActivate(true)} className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl">Ativar modo Oficial</button>
        </>
      )
      break
    case 'pending':
      body = (
        <div className="space-y-3 text-center">
          {o.pending?.failed ? (
            <p className="text-red-600 font-semibold">{o.pending.failed}</p>
          ) : (
            <>
              <p className="text-sm text-gray-600">Abre o site do teu clube e confirma o código <b>{o.pending?.codigo}</b>. O código é válido durante 10 minutos.</p>
              <p className="text-5xl font-black tracking-widest text-blue-900">{o.pending?.codigo}</p>
              <p className="text-xs text-gray-400 flex items-center justify-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> À espera da confirmação de um coordenador…</p>
              {o.pending && (
                <a href={o.pending.urlAtivacao} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-700 underline">
                  Abrir outra vez no browser <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </>
          )}
          <button onClick={() => act('/official/cancel')} disabled={busy} className="text-sm text-gray-500 underline">Cancelar</button>
        </div>
      )
      break
    case 'needs-pin':
    case 'no-package':
      body = (
        <>
          {o.status === 'no-package' && (
            <p className="text-sm text-amber-700">{ON_ANDROID ? 'Telemóvel' : 'PC'} ativado, mas o conteúdo do clube ainda não chegou ({o.lastError ?? 'sem ligação'}).{' '}
              <button onClick={() => act('/official/sync')} className="underline">Tentar outra vez</button></p>
          )}
          <ChoosePin onDone={refresh} />
        </>
      )
      break
    case 'active':
      body = (
        <>
          <p className="text-sm text-gray-600">
            {o.deviceName} · ativado por {o.coordenadorNome ?? '—'}. Válido até {fmt(o.expiraEm)} (renova-se sempre que houver internet).
          </p>
          <Link to="/oficial" className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl flex items-center justify-center gap-2">
            <Play className="w-4 h-4" /> Jogar em modo Oficial
          </Link>
        </>
      )
      break
    case 'expired':
      body = <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3">A ativação expirou. Liga-te à internet para renovar. O modo Comunidade continua disponível.</p>
      break
    case 'revoked':
      body = <p className="text-sm text-red-700 bg-red-50 rounded-xl p-3">A coordenação revogou este {HOST_DEVICE}. Para voltar a usar o modo Oficial, termina a ativação e ativa outra vez.</p>
      break
    case 'needs-update':
      body = <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3">Atualiza a app para usar o modo Oficial. O modo Comunidade continua disponível.</p>
      break
  }

  const activated = o.status !== 'none' && o.status !== 'pending'
  return (
    <section className="bg-white rounded-3xl border p-6 space-y-4">
      {header}
      {body}
      <ResultsBox o={o} onChanged={refresh} />
      {activated && (
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t text-xs text-gray-500">
          <span>Última ligação ao site: {fmt(o.lastSyncAt)}</span>
          <button onClick={() => act('/official/sync', 'Sincronizado.')} disabled={busy} className="flex items-center gap-1 font-semibold text-blue-700 hover:underline">
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> Sincronizar agora
          </button>
          <button
            onClick={() => {
              const n = o.results?.pending ?? 0
              const extra = n > 0 ? `\n\nAtenção: há ${n} jogo${n !== 1 ? 's' : ''} por enviar ao clube. Continuam guardados e a app tenta enviá-los quando houver internet.` : ''
              if (confirm(`Terminar a ativação deste ${HOST_DEVICE}? O conteúdo oficial é apagado e para voltar a usá-lo é preciso um coordenador.${extra}`)) act('/official/terminate', 'Ativação terminada.')
            }}
            disabled={busy}
            className="ml-auto flex items-center gap-1 font-semibold text-red-600 hover:underline"
          >
            <LogOut className="w-3.5 h-3.5" /> Terminar ativação
          </button>
        </div>
      )}
    </section>
  )
}

/** Pede o PIN local antes de mostrar o conteúdo oficial. */
export function PinGate({ status, onUnlocked, base = '/official' }: { status: OfficialStatus; onUnlocked: () => void; base?: Base }) {
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="max-w-sm mx-auto bg-white rounded-3xl border p-7 space-y-4 text-center">
      <Lock className="w-10 h-10 text-blue-700 mx-auto" />
      <h1 className="text-xl font-black text-gray-900">PIN local</h1>
      <p className="text-sm text-gray-600">{base === '/event' ? `Os VanaQuests trazem as respostas certas. Escreve o PIN escolhido para o evento neste ${HOST_DEVICE}.` : `As quests oficiais trazem as respostas certas. Escreve o PIN que o coordenador escolheu neste ${HOST_DEVICE}.`}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            const r = await hostApi<{ ok: boolean }>('POST', `${base}/unlock`, { pin })
            if (r.ok) onUnlocked()
            else { toast.error('PIN errado.'); setPin('') }
          } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
        }}
        className="space-y-3"
      >
        <PinInput value={pin} onChange={setPin} autoFocus />
        <button disabled={busy || pin.length < 4 || status.pinLockedForMs > 0} className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl disabled:opacity-50">
          {status.pinLockedForMs > 0 ? 'Demasiadas tentativas — espera um bocadinho' : 'Desbloquear'}
        </button>
      </form>
    </div>
  )
}

export interface OfficialQuest {
  id: string
  title: string
  description: string | null
  theme: string
  questions: { id: string; question_text: string; correct_option: string; option_a: string; option_b: string; option_c: string; option_d: string; time_seconds: number; points_multiplier: number }[]
}

/** Uma quest da lista: ver as perguntas e começar o jogo. */
export function QuestRow({ q, busy, onStart }: { q: OfficialQuest; busy: boolean; onStart: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="bg-white rounded-2xl border shadow-sm">
      <div className="flex items-center gap-3 p-4">
        <button onClick={() => setOpen(!open)} className="p-1 rounded-lg hover:bg-gray-100" aria-label="Ver perguntas">
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-gray-900 truncate">{q.theme === 'natal' ? '🎄 ' : ''}{q.title}</p>
          <p className="text-xs text-gray-500">{q.questions.length} pergunta{q.questions.length !== 1 ? 's' : ''}</p>
        </div>
        <button onClick={onStart} disabled={busy} className="flex items-center gap-1.5 bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-xl disabled:opacity-50">
          <Play className="w-4 h-4" /> Começar
        </button>
      </div>
      {open && (
        <ol className="border-t px-6 py-3 space-y-1.5 text-sm text-gray-700 list-decimal list-inside">
          {q.questions.map((x) => {
            const opts: Record<string, string> = { A: x.option_a, B: x.option_b, C: x.option_c, D: x.option_d }
            return <li key={x.id}>{x.question_text} <span className="text-green-700 font-semibold">→ {opts[x.correct_option]}</span>{x.points_multiplier > 1 && <span className="text-amber-600"> ×{x.points_multiplier}</span>}</li>
          })}
        </ol>
      )}
    </div>
  )
}

/** /oficial — quests do clube (só com o PIN) e começar um jogo oficial. */
export function OfficialPage() {
  const { status, refresh } = useShellStatus()
  const o = (status as unknown as { official?: OfficialStatus } | null)?.official
  const navigate = useNavigate()
  const [quests, setQuests] = useState<OfficialQuest[] | null>(null)
  const [espadaCounts, setEspadaCounts] = useState<Record<'any' | 'easy' | 'medium' | 'hard', number> | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    hostApi<OfficialQuest[]>('GET', '/official/quests').then(setQuests).catch(() => setQuests(null))
    hostApi<Record<'any' | 'easy' | 'medium' | 'hard', number>>('GET', '/official/verse-counts').then(setEspadaCounts).catch(() => setEspadaCounts(null))
  }, [])
  useEffect(() => { if (o?.unlocked) load() }, [o?.unlocked, load])

  if (!o) return <p className="text-gray-400">A carregar…</p>
  if (o.status !== 'active') {
    return (
      <div className="max-w-lg mx-auto bg-white rounded-3xl border p-7 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-gray-700">O modo Oficial não está disponível neste {HOST_DEVICE}.</p>
        <Link to="/" className="text-blue-700 underline">Voltar ao início</Link>
      </div>
    )
  }
  if (!o.unlocked) return <PinGate status={o} onUnlocked={() => { refresh(); load() }} />

  async function start(q: OfficialQuest) {
    setBusy(q.id)
    try {
      const room = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-quest', mode: 'official', contentId: q.id })
      navigate(`/sala/${room.roomId}`)
    } catch (e) {
      toast.error(errMsg(e))
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {o.clube?.logoDataUrl && <img src={o.clube.logoDataUrl} alt="" className="w-12 h-12 object-contain" />}
        <div className="mr-auto">
          <h1 className="text-2xl font-black text-gray-900">Jogos oficiais</h1>
          <p className="text-sm text-gray-500">{o.clube?.nome} · os pontos ficam guardados para enviar ao clube</p>
        </div>
        <button onClick={async () => { await hostApi('POST', '/official/lock'); refresh() }} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700">
          <Unlock className="w-4 h-4" /> Bloquear
        </button>
      </div>
      <h2 className="flex items-center gap-2 text-lg font-black text-gray-900 pt-1">
        <img src="/images/VanaQuest.png" alt="" className="w-8 h-8 object-contain" /> VanaQuest
      </h2>
      {!(o.jogosAtivos ?? []).includes('vana-quest') ? (
        <p className="text-gray-500 bg-white rounded-2xl border p-6 text-center">O VanaQuest está desligado no site do clube.</p>
      ) : quests === null ? <p className="text-gray-400">A carregar…</p> : quests.length === 0 ? (
        <p className="text-gray-500 bg-white rounded-2xl border p-6 text-center">O clube ainda não tem quests com perguntas.</p>
      ) : (
        <div className="space-y-2">
          {quests.map((q) => <QuestRow key={q.id} q={q} busy={!!busy} onStart={() => start(q)} />)}
        </div>
      )}

      <h2 className="flex items-center gap-2 text-lg font-black text-gray-900 pt-3">
        <img src="/images/VanaCamp.png" alt="" className="w-8 h-8 object-contain" /> VanaCamp: Infiltrados
      </h2>
      {(o.jogosAtivos ?? []).includes('vana-camp') ? (
        <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-3">
          <p className="text-sm text-gray-500">Só membros do clube (escolhem o nome no telemóvel). Mínimo 4 jogadores.</p>
          <CampSetupForm mode="official" />
        </div>
      ) : (
        <p className="text-gray-500 bg-white rounded-2xl border p-6 text-center">O VanaCamp está desligado no site do clube.</p>
      )}

      <h2 className="flex items-center gap-2 text-lg font-black text-gray-900 pt-3">
        <img src="/images/VanaEspada.jpeg" alt="" className="w-8 h-8 object-contain rounded" /> VanaEspada · Onde Está?
      </h2>
      {(o.jogosAtivos ?? []).includes('vana-espada') ? (
        <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-3">
          <p className="text-sm text-gray-500">Versículos do banco do clube. Membros escolhem o nome; convidados escolhem no fim a quem doam os prémios.</p>
          {espadaCounts ? <EspadaSetupForm mode="official" counts={espadaCounts} /> : <p className="text-gray-400 text-sm">A carregar…</p>}
        </div>
      ) : (
        <p className="text-gray-500 bg-white rounded-2xl border p-6 text-center">O VanaEspada está desligado no site do clube.</p>
      )}

      <h2 className="flex items-center gap-2 text-lg font-black text-gray-900 pt-3">
        <img src="/images/VanaWords.png" alt="" className="h-8 w-auto object-contain" /> VanaWords
      </h2>
      {(o.jogosAtivos ?? []).includes('vana-words') ? (
        <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-3">
          <p className="text-sm text-gray-500">Palavras do banco do clube. Só membros (escolhem o nome no telemóvel).</p>
          <WordsSetupButtons mode="official" wordCount={null} />
        </div>
      ) : (
        <p className="text-gray-500 bg-white rounded-2xl border p-6 text-center">O VanaWords está desligado no site do clube.</p>
      )}
    </div>
  )
}
