/**
 * Fase 6 (só da app, não vem do site):
 *  - "Do clube": as VanaQuests que o clube partilhou com a comunidade, para quem tem a conta
 *    desse clube ligada ao PC. São jogos da Comunidade (aviso no ecrã, nunca XP nem Gold).
 *  - "Enviar ao clube": manda uma quest da comunidade para as sugestões do site.
 */
import { HOST_DEVICE } from '@app/shared/device'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Play, RefreshCw, Copy, Send, X, Users } from 'lucide-react'
import { hostApi } from '@app/renderer/lib/host'
import { useShellStatus } from '@app/renderer/pages/HostShell'
import type { CommunityQuest, RoomInfo } from '@app/shared/types'

interface ClubQuests {
  clube: { id: string; nome: string }
  fetchedAt: string
  quests: CommunityQuest[]
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Erro')

function useAccountLinked() {
  const { status } = useShellStatus()
  const a = (status as unknown as { account?: { status: string; nome: string | null } } | null)?.account
  return a?.status === 'linked' ? a : null
}

export function ClubQuestsSection({ onCopied }: { onCopied: () => void }) {
  const account = useAccountLinked()
  const navigate = useNavigate()
  const [data, setData] = useState<ClubQuests | null | undefined>(undefined)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    hostApi<ClubQuests | null>('GET', '/club-quests').then(setData).catch(() => setData(null))
  }, [])
  useEffect(() => { load() }, [load, account?.nome])

  if (!account) {
    return (
      <section className="rounded-2xl border border-dashed bg-white p-4 flex flex-wrap items-center gap-3">
        <Users className="w-5 h-5 text-blue-700" />
        <p className="flex-1 min-w-48 text-sm text-gray-600"><b>Do clube:</b> liga a tua conta do clube para jogares as VanaQuests que o teu clube partilhou.</p>
        <Link to="/definicoes" className="text-sm font-bold px-3 py-2 rounded-xl border hover:bg-gray-50">Ligar conta</Link>
      </section>
    )
  }

  const refresh = async () => {
    setBusy('refresh')
    try { setData(await hostApi<ClubQuests>('POST', '/club-quests/refresh')); toast.success('Quests do clube atualizadas.') } catch (e) { toast.error(errMsg(e)) } finally { setBusy(null) }
  }
  const play = async (q: CommunityQuest) => {
    setBusy(q.id)
    try {
      const room = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-quest', mode: 'community', source: 'club', contentId: q.id })
      navigate(`/sala/${room.roomId}`)
    } catch (e) { toast.error(errMsg(e)) } finally { setBusy(null) }
  }
  const copy = async (q: CommunityQuest) => {
    setBusy(q.id)
    try { await hostApi('POST', `/club-quests/${q.id}/copy`); toast.success('Copiada para as tuas quests (podes editá-la).'); onCopied() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(null) }
  }

  return (
    <section className="rounded-2xl border bg-blue-50/60 border-blue-100 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold text-blue-950 flex items-center gap-2 mr-auto">
          <Users className="w-4 h-4" /> Do clube{data?.clube ? ` · ${data.clube.nome}` : ''}
        </h2>
        <button onClick={refresh} disabled={busy !== null} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          <RefreshCw className={`w-3.5 h-3.5 ${busy === 'refresh' ? 'animate-spin' : ''}`} /> Atualizar
        </button>
      </div>
      {data === undefined ? (
        <p className="text-sm text-gray-400">A carregar…</p>
      ) : !data || data.quests.length === 0 ? (
        <p className="text-sm text-gray-500">
          {data ? 'O clube ainda não partilhou nenhuma VanaQuest.' : `Ainda não há quests do clube neste ${HOST_DEVICE}. Carrega em Atualizar (precisa de internet).`}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {data.quests.map((q) => (
            <li key={q.id} className="bg-white rounded-xl border p-3 flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-gray-900 line-clamp-2 break-words">{q.title}</p>
                <p className="text-xs text-gray-400">{q.questions.length} pergunta{q.questions.length !== 1 ? 's' : ''}</p>
              </div>
              <button onClick={() => copy(q)} disabled={busy !== null} title="Copiar para as minhas quests" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-50"><Copy className="w-4 h-4" /></button>
              <button onClick={() => play(q)} disabled={busy !== null} className="flex items-center gap-1 px-3 py-2 rounded-xl bg-green-600 text-white text-sm font-bold hover:bg-green-500 disabled:opacity-50">
                <Play className="w-3.5 h-3.5 fill-current" /> Jogar
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-gray-400">Jogos da Comunidade: não dão XP nem Gold.</p>
    </section>
  )
}

/** Botão "Enviar ao clube" (só com a conta ligada): escolher uma quest e mandá-la para as sugestões do site. */
export function SuggestToClubButton({ quests }: { quests: CommunityQuest[] }) {
  const account = useAccountLinked()
  const [open, setOpen] = useState(false)
  if (!account) return null
  return (
    <>
      <button onClick={() => setOpen(true)} disabled={!quests.some((q) => q.questions.length > 0)} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
        <Send className="w-4 h-4" /> Enviar ao clube…
      </button>
      {open && <SuggestDialog quests={quests.filter((q) => q.questions.length > 0)} author={account.nome} onClose={() => setOpen(false)} />}
    </>
  )
}

function SuggestDialog({ quests, author, onClose }: { quests: CommunityQuest[]; author: string | null; onClose: () => void }) {
  const [chosen, setChosen] = useState(quests[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true)
    try {
      const r = await hostApi<{ titulo: string }>('POST', `/quests/${chosen}/suggest`)
      toast.success(`«${r.titulo}» enviada ao clube. Recebes um aviso no site quando for revista.`)
      onClose()
    } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-gray-900">Enviar ao clube</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-sm text-gray-500">
          A quest vai para as sugestões do site em nome de <b>{author ?? 'a tua conta'}</b>. Se a Gestão a aprovar, passa a ser uma VanaQuest do clube e ganhas XP.
        </p>
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {quests.map((q) => (
            <label key={q.id} className="flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer hover:bg-gray-50">
              <input type="radio" name="sugerir" checked={chosen === q.id} onChange={() => setChosen(q.id)} className="w-4 h-4" />
              <span className="flex-1 text-sm font-semibold text-gray-800 truncate">{q.title}</span>
              <span className="text-xs text-gray-400">{q.questions.length} perg.</span>
            </label>
          ))}
        </div>
        <button onClick={send} disabled={busy || !chosen} className="w-full bg-blue-600 text-white font-bold rounded-xl py-2.5 disabled:opacity-50 flex items-center justify-center gap-2">
          <Send className="w-4 h-4" /> {busy ? 'A enviar…' : 'Enviar sugestão'}
        </button>
      </div>
    </div>
  )
}
