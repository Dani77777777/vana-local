import { AndroidUpdate } from '../components/AndroidUpdate'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Users, Play, X, RotateCcw, Download, RefreshCw, MonitorPlay } from 'lucide-react'
import { GAME_CARDS } from '@app/games/registry.ui'
import { GAME_NAMES } from '@app/shared/constants'
import { hostApi, hostBridge } from '../lib/host'
import { useShellStatus } from './HostShell'
import { OfficialCard } from './OfficialPage'
import { EventCard } from './EventPage'

function UpdateCard() {
  const { status } = useShellStatus()
  const u = status?.updater
  if (u?.status === 'available') {
    return (
      <div className="bg-blue-50 border border-blue-200 rounded-2xl px-5 py-3 space-y-2">
        <p className="text-sm font-bold text-blue-900">Há uma versão nova ({u.version}).</p>
        <AndroidUpdate {...u} />
      </div>
    )
  }
  if (!u) return null
  if (u.status === 'downloading') {
    return (
      <div className="bg-white rounded-2xl border p-4 flex items-center gap-3 text-sm text-gray-600">
        <Download className="w-5 h-5 text-blue-600" />
        A descarregar a versão {u.version || 'nova'}… {u.percent}%
      </div>
    )
  }
  if (u.status !== 'ready') return null
  return (
    <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-center gap-3">
      <RefreshCw className="w-5 h-5 text-blue-700 flex-shrink-0" />
      <div className="flex-1 text-sm">
        <p className="font-bold text-blue-900">Há uma versão nova ({u.version}).</p>
        <p className="text-blue-800/80">Vai ser instalada quando fechares a app.</p>
      </div>
      <button
        disabled={u.roomOpen}
        title={u.roomOpen ? 'Fecha a sala antes de atualizar' : undefined}
        onClick={async () => {
          const res = await hostBridge()?.installUpdate()
          if (res && !res.ok && res.error) toast.error(res.error)
        }}
        className="bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-xl disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Reiniciar e atualizar
      </button>
    </div>
  )
}

export function HomePage() {
  const { status, refresh } = useShellStatus()
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const openRoom = status?.rooms[0]

  async function closeRoom(roomId: string, finished: boolean, event = false) {
    if (finished && event && !confirm('Se ainda não carregaste em "Guardar resultados", este jogo não vai para o hub nacional. Fechar mesmo assim?')) return
    if (!finished && !confirm('O jogo ainda não acabou. Fechar a sala termina o jogo para todos. Continuar?')) return
    setBusy(roomId)
    try {
      await hostApi('POST', `/rooms/${roomId}/close`)
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro')
    } finally {
      setBusy(null)
    }
  }

  async function resume(roomId: string) {
    setBusy(roomId)
    try {
      await hostApi('POST', `/rooms/${roomId}/resume`)
      navigate(`/sala/${roomId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro')
      setBusy(null)
    }
  }

  return (
    <div className="space-y-7">
      <UpdateCard />

      {/* Sala aberta */}
      {openRoom && (
        <div className="bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-3xl p-5 flex flex-wrap items-center gap-4 shadow-lg">
          <MonitorPlay className="w-8 h-8 flex-shrink-0" />
          <div className="flex-1 min-w-[12rem]">
            <p className="text-xs font-black uppercase tracking-widest text-white/80">Sala aberta · {{ official: 'Oficial', event: 'Evento nacional', community: 'Comunidade', duel: 'Duelo' }[openRoom.mode]} · PIN {openRoom.pin}</p>
            <p className="font-black text-xl">{GAME_NAMES[openRoom.gameId]} — {openRoom.title}</p>
          </div>
          <Link to={`/sala/${openRoom.roomId}`} className="bg-white text-green-800 font-black px-5 py-2.5 rounded-xl">Voltar à sala</Link>
          <button
            onClick={() => closeRoom(openRoom.roomId, openRoom.finished, openRoom.mode === 'event')}
            disabled={busy === openRoom.roomId}
            className="bg-white/15 hover:bg-white/25 font-bold px-4 py-2.5 rounded-xl flex items-center gap-1.5"
          >
            <X className="w-4 h-4" /> Fechar sala
          </button>
        </div>
      )}

      {/* A app fechou à força a meio de um jogo */}
      {!openRoom && status?.recoverable.map((r) => (
        <div key={r.roomId} className="bg-amber-50 border border-amber-300 rounded-3xl p-5 flex flex-wrap items-center gap-4">
          <RotateCcw className="w-7 h-7 text-amber-600 flex-shrink-0" />
          <div className="flex-1 min-w-[12rem]">
            <p className="font-black text-amber-900">A app fechou a meio de um jogo</p>
            <p className="text-sm text-amber-800">
              {GAME_NAMES[r.gameId]} — {r.title} · {new Date(r.updatedAt).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })}
              {r.finished ? ' · já tinha terminado' : ''}
            </p>
          </div>
          <button onClick={() => resume(r.roomId)} disabled={!!busy} className="bg-amber-500 hover:bg-amber-400 text-white font-black px-5 py-2.5 rounded-xl">
            Retomar
          </button>
          <button onClick={() => closeRoom(r.roomId, true, r.mode === 'event')} disabled={!!busy} className="text-amber-800 font-bold px-4 py-2.5 rounded-xl hover:bg-amber-100">
            Terminar
          </button>
        </div>
      ))}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-5">
        {/* Comunidade */}
        <section className="bg-white rounded-3xl border p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-100 flex items-center justify-center"><Users className="w-6 h-6 text-amber-700" /></div>
            <div>
              <h2 className="font-black text-xl text-gray-900">Jogar em modo Comunidade</h2>
              <p className="text-sm text-gray-500">Conteúdo criado por vocês. Sem XP nem Gold.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {GAME_CARDS.map((g) => {
              const available = !g.fase
              const card = (
                <div className={`rounded-2xl border p-3 h-full flex flex-col items-center gap-2 text-center ${available ? 'hover:border-blue-400 hover:shadow-md transition-all' : 'opacity-50'}`}>
                  {g.logo ? <img src={g.logo} alt="" className="w-14 h-14 object-contain" /> : <div className="w-14 h-14 rounded-2xl bg-gray-100 flex items-center justify-center text-2xl">🎮</div>}
                  <p className="font-bold text-sm text-gray-900">{g.nome}</p>
                  {available ? (
                    <span className="text-[11px] font-bold text-blue-700 flex items-center gap-1"><Play className="w-3 h-3" /> Escolher</span>
                  ) : (
                    <span className="text-[11px] font-semibold text-gray-400">{g.fase}</span>
                  )}
                </div>
              )
              return available
                ? <Link key={g.id} to={g.href ?? `/conteudo/${g.id}`} className="block">{card}</Link>
                : <div key={g.id}>{card}</div>
            })}
          </div>
        </section>

        {/* VanaDuelo: não é de nenhum modo — cada jogo vale pontos ou não conforme as contas que lá estão */}
        <Link to="/jogar/vana-duelo" className="flex items-center gap-4 bg-white rounded-3xl border p-6 hover:border-orange-400 hover:shadow-md transition-all">
          <img src="/images/VanaDuelo.svg" alt="" className="w-16 h-16" />
          <div className="flex-1 min-w-0">
            <h2 className="font-black text-xl text-gray-900">VanaDuelo</h2>
            <p className="text-sm text-gray-600">Duelos rápidos de 2 a 8 jogadores, sem projetor. Com contas dos clubes ligadas, podem valer XP e Gold.</p>
          </div>
          <Play className="w-5 h-5 text-orange-600 flex-shrink-0" />
        </Link>
        </div>

        {/* Oficial (clube) e evento nacional: cada um com a sua ativação */}
        <div className="space-y-5">
          <OfficialCard />
          <EventCard />
        </div>
      </div>
    </div>
  )
}
