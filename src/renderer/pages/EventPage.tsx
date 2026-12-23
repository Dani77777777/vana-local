/**
 * Evento nacional: jogos entre núcleos, sem internet, com os inscritos e os VanaQuests do hub.
 * A ativação é separada da do clube (outra identidade, outro PIN, outro pacote).
 */
import { DEVICE_NAME_EXAMPLE, HOST_DEVICE, ON_ANDROID } from '@app/shared/device'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { AlertTriangle, ExternalLink, Loader2, LogOut, Play, RefreshCw, Trophy, Unlock } from 'lucide-react'
import { hostApi, hostBridge } from '../lib/host'
import { useShellStatus } from './HostShell'
import { ChoosePin, PinGate, QuestRow, ResultsBox, errMsg, fmt, type OfficialQuest, type OfficialStatus } from './OfficialPage'
import type { RoomInfo } from '@app/shared/types'

function ActivateEvent({ onStarted }: { onStarted: () => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          const o = await hostApi<OfficialStatus>('POST', '/event/activate', { deviceName: name })
          onStarted()
          if (o.pending) hostBridge()?.openExternal?.(o.pending.urlAtivacao)
        } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
      }}
    >
      <label className="block text-sm font-semibold text-gray-700">Nome deste {HOST_DEVICE}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={DEVICE_NAME_EXAMPLE} className="mt-1 w-full border rounded-xl px-3 py-2.5" />
      </label>
      <button disabled={busy || !name.trim()} className="w-full bg-emerald-700 text-white font-bold py-3 rounded-2xl disabled:opacity-50 flex items-center justify-center gap-2">
        {busy && <Loader2 className="w-4 h-4 animate-spin" />} Pedir código de ativação
      </button>
      <p className="text-xs text-gray-500">Precisa de internet agora. Um super-admin do hub nacional confirma o código e escolhe o evento.</p>
    </form>
  )
}

/** Cartão do evento nacional no ecrã inicial. */
export function EventCard() {
  const { status, refresh } = useShellStatus()
  const o = status?.event
  const [showActivate, setShowActivate] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!o) return null

  const act = async (path: string, ok?: string) => {
    setBusy(true)
    try { await hostApi('POST', path); if (ok) toast.success(ok); refresh() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }

  let body: React.ReactNode
  switch (o.status) {
    case 'none':
      body = showActivate ? <ActivateEvent onStarted={() => { setShowActivate(false); refresh() }} /> : (
        <button onClick={() => setShowActivate(true)} className="w-full bg-emerald-700 text-white font-bold py-3 rounded-2xl">Ativar para um evento</button>
      )
      break
    case 'pending':
      body = (
        <div className="space-y-3 text-center">
          {o.pending?.failed ? <p className="text-red-600 font-semibold">{o.pending.failed}</p> : o.pending && (
            <>
              <p className="text-sm text-gray-600">Um super-admin confirma este código no hub nacional e escolhe o evento. É válido durante 10 minutos.</p>
              <p className="text-5xl font-black tracking-widest text-emerald-900">{o.pending.codigo}</p>
              <p className="text-xs text-gray-500 flex items-center justify-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> À espera da confirmação…</p>
              <a href={o.pending.urlAtivacao} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-emerald-800 underline">Abrir outra vez no browser <ExternalLink className="w-3.5 h-3.5" /></a>
            </>
          )}
          <button onClick={() => act('/event/cancel')} disabled={busy} className="block mx-auto text-sm text-gray-500 underline">{o.pending?.failed ? 'Fechar' : 'Cancelar'}</button>
        </div>
      )
      break
    case 'no-package':
      body = <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3">{ON_ANDROID ? 'Telemóvel' : 'PC'} ativado, mas o evento ainda não chegou ({o.lastError ?? 'sem ligação'}). Usa «Atualizar».</p>
      break
    case 'needs-pin':
      body = <ChoosePin base="/event" onDone={refresh} />
      break
    case 'active':
      body = (
        <>
          <p className="text-sm text-gray-600">{o.deviceName}. Atualiza antes de ires para um sítio sem internet, para teres os últimos inscritos. O evento apaga-se deste {HOST_DEVICE} a {fmt(o.expiraEm)}.</p>
          <Link to="/evento" className="w-full bg-emerald-700 text-white font-bold py-3 rounded-2xl flex items-center justify-center gap-2"><Play className="w-4 h-4" /> Jogar no evento</Link>
        </>
      )
      break
    case 'expired':
      body = <p className="text-sm text-gray-700 bg-stone-100 rounded-xl p-3">O evento terminou e os dados dele já saíram deste {HOST_DEVICE}. {o.results?.pending ? 'Liga-te à internet para enviar os jogos que faltam.' : 'Termina a ativação para usar outro evento.'}</p>
      break
    case 'revoked':
      body = <p className="text-sm text-red-700 bg-red-50 rounded-xl p-3">Este {HOST_DEVICE} foi revogado no hub nacional. Termina a ativação para pedir outra.</p>
      break
    case 'needs-update':
      body = <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3">Atualiza a app para jogar no evento.</p>
      break
  }

  const activated = o.status !== 'none' && o.status !== 'pending'
  return (
    <section className="bg-white rounded-3xl border p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl bg-emerald-100 flex items-center justify-center"><Trophy className="w-6 h-6 text-emerald-700" /></div>
        <div>
          <h2 className="font-black text-xl text-gray-900">Evento nacional</h2>
          <p className="text-sm text-gray-500">{o.evento?.nome ?? 'Jogos entre núcleos em acampamentos e encontros.'}</p>
        </div>
      </div>
      {body}
      <ResultsBox base="/event" o={o} onChanged={refresh} />
      {activated && (
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t text-xs text-gray-500">
          <span>Última ligação ao hub: {fmt(o.lastSyncAt)}{o.lastError && o.status === 'active' ? ` · ${o.lastError}` : ''}</span>
          {o.status !== 'expired' && o.status !== 'revoked' && (
            <button onClick={() => act('/event/sync')} disabled={busy} className="flex items-center gap-1 font-semibold text-emerald-800 hover:underline">
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> Atualizar
            </button>
          )}
          <button
            onClick={() => {
              const n = o.results?.pending ?? 0
              const extra = n > 0 ? `\n\nHá ${n} jogo${n !== 1 ? 's' : ''} por enviar ao hub. Continuam guardados e a app envia-os quando houver internet.` : ''
              if (confirm(`Terminar a ativação deste ${HOST_DEVICE} para o evento? Os inscritos e as perguntas são apagados. A ativação do clube não muda.${extra}`)) act('/event/terminate', 'Ativação do evento terminada.')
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

/** /evento — os VanaQuests do evento (só com o PIN) e começar um jogo. */
export function EventPage() {
  const { status, refresh } = useShellStatus()
  const o = status?.event
  const navigate = useNavigate()
  const [quests, setQuests] = useState<OfficialQuest[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (o?.unlocked) hostApi<OfficialQuest[]>('GET', '/event/quests').then(setQuests).catch(() => setQuests(null))
  }, [o?.unlocked, o?.lastSyncAt])

  if (!o) return <p className="text-gray-400">A carregar…</p>
  if (o.status !== 'active') {
    return (
      <div className="max-w-lg mx-auto bg-white rounded-3xl border p-7 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-gray-700">Este {HOST_DEVICE} não está pronto para jogar num evento nacional.</p>
        <Link to="/" className="text-blue-700 underline">Voltar ao início</Link>
      </div>
    )
  }
  if (!o.unlocked) return <PinGate base="/event" status={o} onUnlocked={refresh} />

  async function start(q: OfficialQuest) {
    setBusy(true)
    try {
      const room = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-quest', mode: 'event', contentId: q.id })
      navigate(`/sala/${room.roomId}`)
    } catch (e) {
      toast.error(errMsg(e))
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-black text-gray-900">{o.evento?.nome}</h1>
          <p className="text-sm text-gray-500">Os resultados ficam guardados neste {HOST_DEVICE} e vão para o hub quando houver internet.</p>
        </div>
        <button onClick={async () => { await hostApi('POST', '/event/lock'); refresh() }} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700"><Unlock className="w-4 h-4" /> Bloquear</button>
      </div>
      <h2 className="flex items-center gap-2 text-lg font-black text-gray-900"><img src="/images/VanaQuest.png" alt="" className="w-8 h-8 object-contain" /> VanaQuest</h2>
      {quests === null ? <p className="text-gray-400">A carregar…</p> : quests.length === 0 ? (
        <p className="text-gray-500 bg-white rounded-2xl border p-6 text-center">O evento ainda não tem VanaQuests. Quando forem carregados no hub, volta ao início e usa «Atualizar».</p>
      ) : <div className="space-y-2">{quests.map((q) => <QuestRow key={q.id} q={q} busy={busy} onStart={() => start(q)} />)}</div>}
    </div>
  )
}
