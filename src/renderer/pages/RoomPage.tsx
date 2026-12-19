import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'sonner'
import { Smartphone, Monitor, Maximize, Home, X, Settings2 } from 'lucide-react'
import { RoomProvider, useRoom } from '../lib/room'
import { hostApi, hostBridge } from '../lib/host'
import { UI_MODULES } from '@app/games/registry.ui'
import type { RoomInfo } from '@app/shared/types'

/**
 * Barra discreta do anfitrião por cima da apresentação (canto inferior esquerdo).
 * O QR do comando só aparece quando se pede: se estivesse sempre no projetor, qualquer
 * jogador o podia ler e ficar com o comando.
 */
function HostOverlay({ info }: { info: RoomInfo }) {
  const { msg } = useRoom()
  const navigate = useNavigate()
  const [showQr, setShowQr] = useState(false)
  const controlUrl = msg ? `${msg.lanBase}/control?room=${encodeURIComponent(info.roomId)}&token=${encodeURIComponent(info.controlToken)}` : ''

  // Esconde o QR do comando sozinho ao fim de 60 s.
  useEffect(() => {
    if (!showQr) return
    const t = setTimeout(() => setShowQr(false), 60_000)
    return () => clearTimeout(t)
  }, [showQr])

  async function closeRoom() {
    const v = msg?.view as {
      session?: { status?: string }
      // VanaCamp, VanaEspada…: a sessão vem na "tabela" <jogo>_sessions
      tables?: Record<string, { status?: string }[]>
      rewards_saved_at?: string | null
    } | undefined
    const camp = Object.entries(v?.tables ?? {}).find(([k]) => k.endsWith('_sessions'))?.[1]?.[0]
    const status = v?.session?.status ?? camp?.status
    const finished = status === 'finished' || status === 'cancelled'
    if (!finished && !confirm('O jogo ainda não acabou. Fechar a sala termina o jogo para todos. Continuar?')) return
    if (status === 'finished' && info.mode === 'official' && !v?.rewards_saved_at
      && !confirm('Ainda não carregaste em "Guardar prémios". Se fechares agora, os pontos deste jogo não vão para o clube. Fechar mesmo assim?')) return
    try {
      await hostApi('POST', `/rooms/${info.roomId}/close`)
      navigate('/')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro')
    }
  }

  const btn = 'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-black/50 hover:bg-black/80 backdrop-blur transition-colors'

  return (
    <>
      {/* Fechada é só um botão pequeno e quase transparente; abre ao passar o rato. */}
      <div className="group fixed left-2 bottom-2 z-[2147482000] flex items-center gap-1.5">
        <button
          className="w-9 h-9 rounded-full bg-black/40 text-white/80 flex items-center justify-center opacity-30 group-hover:opacity-100 transition-opacity"
          aria-label="Opções do anfitrião"
          onClick={() => setShowQr((v) => !v)}
        >
          <Settings2 className="w-4 h-4" />
        </button>
        <div className="hidden group-hover:flex group-focus-within:flex flex-wrap gap-1.5">
          <button className={btn} onClick={() => setShowQr((v) => !v)}><Smartphone className="w-3.5 h-3.5" /> Comando do anfitrião</button>
          <button className={btn} onClick={() => hostBridge()?.openControl(info.roomId, info.controlToken)}><Monitor className="w-3.5 h-3.5" /> Comando no PC</button>
          <button className={btn} onClick={() => hostBridge()?.toggleFullscreen()}><Maximize className="w-3.5 h-3.5" /> Ecrã inteiro</button>
          <button className={btn} onClick={() => navigate('/')}><Home className="w-3.5 h-3.5" /> Menu</button>
          <button className={btn} onClick={closeRoom}><X className="w-3.5 h-3.5" /> Fechar sala</button>
        </div>
      </div>
      {showQr && controlUrl && (
        <div className="fixed left-3 bottom-16 z-[2147482000] bg-white rounded-3xl p-4 shadow-2xl w-64 animate-in fade-in slide-in-from-bottom-2 duration-300">
          <div className="flex items-start justify-between gap-2 mb-2">
            <p className="font-black text-gray-900 text-sm leading-tight">Comando do anfitrião</p>
            <button onClick={() => setShowQr(false)} className="p-1 rounded-lg hover:bg-gray-100" aria-label="Fechar"><X className="w-4 h-4 text-gray-500" /></button>
          </div>
          <QRCodeSVG value={controlUrl} size={224} style={{ width: '100%', height: 'auto' }} />
          <p className="text-[11px] text-gray-500 mt-2 leading-snug">
            Lê com o telemóvel de quem vai conduzir o jogo. Quem ler este código fica com o comando (o anterior fica só a ver).
          </p>
        </div>
      )}
    </>
  )
}

function RoomScreen({ info }: { info: RoomInfo }) {
  const { msg, status } = useRoom()
  const navigate = useNavigate()
  const mod = UI_MODULES[info.gameId]

  useEffect(() => {
    if (status === 'closed' || status === 'not-found') navigate('/')
  }, [status, navigate])

  if (!mod) return <div className="p-10 text-white">Jogo indisponível.</div>
  if (!msg) return <div className="min-h-screen bg-blue-950 flex items-center justify-center text-sky-200">A abrir a sala…</div>
  return (
    <>
      <mod.Presentation />
      <HostOverlay info={info} />
    </>
  )
}

export function RoomPage() {
  const { roomId = '' } = useParams()
  const [info, setInfo] = useState<RoomInfo | null | undefined>(undefined)

  useEffect(() => {
    hostApi<{ rooms: RoomInfo[] }>('GET', '/status')
      .then((s) => setInfo(s.rooms.find((r) => r.roomId === roomId) ?? null))
      .catch(() => setInfo(null))
  }, [roomId])

  const auth = useMemo(() => {
    const bridge = hostBridge()
    return bridge && info ? { role: 'presentation' as const, hostSecret: bridge.secret, roomId } : null
  }, [info, roomId])

  if (info === undefined) return <div className="min-h-screen bg-blue-950" />
  if (info === null) {
    return (
      <div className="min-h-screen bg-blue-950 flex flex-col items-center justify-center gap-4 text-white">
        <p className="text-2xl font-bold">Esta sala já não está aberta.</p>
        <a href="/" className="underline text-sky-300">Voltar ao início</a>
      </div>
    )
  }
  return (
    <RoomProvider auth={auth}>
      <RoomScreen info={info} />
    </RoomProvider>
  )
}
