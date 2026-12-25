import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'sonner'
import { Smartphone, Monitor, MonitorPlay, Maximize, Home, X, Settings2, Gamepad2 } from 'lucide-react'
import { RoomProvider, useRoom } from '../lib/room'
import { hostApi, hostBridge } from '../lib/host'
import { UI_MODULES } from '@app/games/registry.ui'
import type { RoomInfo } from '@app/shared/types'
import { ControlRoom } from './ControlPage'
import { playerAuth, readStoredPlayer } from '../lib/player-storage'

/** Fecha a sala, a avisar antes se o jogo não acabou ou se faltam guardar os prémios. */
function useCloseRoom(info: RoomInfo) {
  const { msg } = useRoom()
  const navigate = useNavigate()
  return async () => {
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
    if (status === 'finished' && info.mode === 'event' && !v?.rewards_saved_at
      && !confirm('Ainda não carregaste em "Guardar resultados". Se fechares agora, este jogo não vai para o hub nacional. Fechar mesmo assim?')) return
    try {
      await hostApi('POST', `/rooms/${info.roomId}/close`)
      navigate('/')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro')
    }
  }
}

/** O QR para dar o comando a outro telemóvel. */
function ControlQr({ url, onClose, className }: { url: string; onClose: () => void; className: string }) {
  return (
    <div className={`fixed z-[2147482000] bg-white rounded-3xl p-4 shadow-2xl w-64 animate-in fade-in duration-300 ${className}`}>
      <div className="flex items-start justify-between gap-2 mb-2">
        <p className="font-black text-gray-900 text-sm leading-tight">Comando do anfitrião</p>
        <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100" aria-label="Fechar"><X className="w-4 h-4 text-gray-500" /></button>
      </div>
      <QRCodeSVG value={url} size={224} style={{ width: '100%', height: 'auto' }} />
      <p className="text-[11px] text-gray-500 mt-2 leading-snug">
        Lê com o telemóvel de quem vai conduzir o jogo. Quem ler este código fica com o comando (o anterior fica só a ver).
      </p>
    </div>
  )
}

/** O QR do comando: aberto quando se pede e escondido sozinho ao fim de 60 s. */
function useControlQr(info: RoomInfo) {
  const { msg } = useRoom()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => setOpen(false), 60_000)
    return () => clearTimeout(t)
  }, [open])
  const url = msg ? `${msg.lanBase}/control?room=${encodeURIComponent(info.roomId)}&token=${encodeURIComponent(info.controlToken)}` : ''
  return { url: open ? url : '', setOpen }
}

/**
 * Barra discreta do anfitrião por cima da apresentação (canto inferior esquerdo).
 * O QR do comando só aparece quando se pede: se estivesse sempre no projetor, qualquer
 * jogador o podia ler e ficar com o comando.
 */
function HostOverlay({ info }: { info: RoomInfo }) {
  const navigate = useNavigate()
  const closeRoom = useCloseRoom(info)
  const qr = useControlQr(info)

  // No telemóvel não há rato: o toque abre as opções (que ficam visíveis) em vez de mostrar logo o QR.
  const android = hostBridge()?.platform === 'android'
  const btn = 'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-black/50 hover:bg-black/80 backdrop-blur transition-colors'

  return (
    <>
      {/* Fechada é só um botão pequeno e quase transparente; abre ao passar o rato. */}
      <div className="group fixed left-2 bottom-2 z-[2147482000] flex items-center gap-1.5">
        <button
          className="w-9 h-9 rounded-full bg-black/40 text-white/80 flex items-center justify-center opacity-30 pointer-coarse:opacity-80 group-hover:opacity-100 transition-opacity"
          aria-label="Opções do anfitrião"
          onClick={() => { if (!android) qr.setOpen((v) => !v) }}
        >
          <Settings2 className="w-4 h-4" />
        </button>
        <div className="hidden group-hover:flex group-focus-within:flex flex-wrap gap-1.5">
          {!android && <button className={btn} onClick={() => qr.setOpen((v) => !v)}><Smartphone className="w-3.5 h-3.5" /> Comando do anfitrião</button>}
          {android
            ? <button className={btn} onClick={() => navigate(-1)}><Smartphone className="w-3.5 h-3.5" /> Voltar ao comando</button>
            : <button className={btn} onClick={() => hostBridge()?.openControl?.(info.roomId, info.controlToken)}><Monitor className="w-3.5 h-3.5" /> Comando no PC</button>}
          {!android && UI_MODULES[info.gameId]?.HostPlayer && <button className={btn} onClick={() => navigate('?ver=jogar')}><Gamepad2 className="w-3.5 h-3.5" /> Jogar neste PC</button>}
          <button className={btn} onClick={() => hostBridge()?.toggleFullscreen()}><Maximize className="w-3.5 h-3.5" /> Ecrã inteiro</button>
          <button className={btn} onClick={() => navigate('/')}><Home className="w-3.5 h-3.5" /> Menu</button>
          <button className={btn} onClick={closeRoom}><X className="w-3.5 h-3.5" /> Fechar sala</button>
        </div>
      </div>
      {qr.url && <ControlQr url={qr.url} onClose={() => qr.setOpen(false)} className="left-3 bottom-16" />}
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

// ── Android: o telemóvel fica com o comando ───────────────────────────

/** Há uma TV ou um projetor ligado ao telemóvel, a mostrar a apresentação? */
function useExternalScreen(): boolean {
  return useSyncExternalStore(
    (fn) => { window.addEventListener('vana-ecra', fn); return () => window.removeEventListener('vana-ecra', fn) },
    () => hostBridge()?.screen?.connected() ?? false,
  )
}

/** A sala no telemóvel do anfitrião: o comando do jogo, com uma barra por cima. */
function PhoneControl({ info }: { info: RoomInfo }) {
  const { status } = useRoom()
  const navigate = useNavigate()
  const connected = useExternalScreen()
  const closeRoom = useCloseRoom(info)
  const qr = useControlQr(info)

  useEffect(() => {
    if (status === 'closed' || status === 'not-found') navigate('/')
  }, [status, navigate])

  const btn = 'flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl text-[11px] font-semibold text-sky-100 active:bg-white/10'
  return (
    <div className="h-[100dvh] flex flex-col bg-blue-950">
      <div className="flex-shrink-0 h-14 flex items-center gap-1 px-2 border-b border-white/10">
        <button className={btn} onClick={() => navigate('/')}><Home className="w-4 h-4" /> Menu</button>
        <div className="flex-1 min-w-0 flex justify-center">
          {connected
            ? <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-300 text-center leading-tight"><MonitorPlay className="w-4 h-4 flex-shrink-0" /> Jogo no ecrã ligado</p>
            : <button className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 active:bg-white/20 text-xs font-bold text-white leading-tight" onClick={() => navigate('?ver=apresentacao')}><MonitorPlay className="w-4 h-4 flex-shrink-0" /> Ver apresentação</button>}
        </div>
        <button className={btn} onClick={() => qr.setOpen((v) => !v)}><Smartphone className="w-4 h-4" /> Passar</button>
        <button className={btn} onClick={closeRoom}><X className="w-4 h-4" /> Fechar</button>
      </div>
      {/* O `transform` faz com que as barras fixas dos comandos fiquem dentro desta zona, e não por cima da barra. */}
      <div className="vl-host-control relative flex-1 min-h-0 [transform:translateZ(0)]">
        <div className="h-full overflow-y-auto"><ControlRoom /></div>
      </div>
      {qr.url && <ControlQr url={qr.url} onClose={() => qr.setOpen(false)} className="right-3 top-16" />}
    </div>
  )
}

/** Com um ecrã ligado a apresentação já está lá: o telemóvel volta ao comando. */
function PhonePresentation({ info }: { info: RoomInfo }) {
  const navigate = useNavigate()
  const connected = useExternalScreen()
  useEffect(() => {
    if (connected) navigate(-1)
  }, [connected, navigate])
  return <RoomScreen info={info} />
}

/** O anfitrião a jogar no próprio aparelho: a ligação é a de um jogador, com um menu de anfitrião. */
function HostPlaying({ info }: { info: RoomInfo }) {
  const { status } = useRoom()
  const navigate = useNavigate()
  const closeRoom = useCloseRoom(info)
  const Screen = UI_MODULES[info.gameId]!.HostPlayer!
  useEffect(() => {
    if (status === 'closed' || status === 'not-found') navigate('/')
  }, [status, navigate])
  return <Screen pin={info.pin} roomId={info.roomId} onShowRoom={() => navigate('?ver=sala', { replace: true })} onClose={closeRoom} />
}

/** Largura da página no ecrã externo: a de um portátil, seja qual for a densidade que o Android lhe dá. */
const EXTERNAL_WIDTH = 1440

function ExternalRoom({ info }: { info: RoomInfo }) {
  const { msg, status } = useRoom()
  const mod = UI_MODULES[info.gameId]
  const ready = !!msg

  // Neste ecrã ninguém pode tocar: o "clica para ativar o áudio" dos jogos é respondido aqui
  // (o WebView já deixa tocar som sem um toque verdadeiro).
  useEffect(() => {
    if (ready) document.body.click()
  }, [ready])

  useEffect(() => {
    if (status === 'closed' || status === 'not-found') hostBridge()?.screen?.roomClosed(info.roomId)
  }, [status, info.roomId])

  return mod && msg ? <mod.Presentation /> : null
}

/** A apresentação num ecrã ligado ao telemóvel (aberta por ExternalScreen.java). */
export function ExternalRoomPage() {
  const { roomId = '' } = useParams()
  useEffect(() => {
    document.querySelector('meta[name=viewport]')?.setAttribute('content', `width=${EXTERNAL_WIDTH}`)
  }, [])
  const info = useRoomInfo(roomId)
  const auth = useMemo(() => {
    const bridge = hostBridge()
    return bridge && info ? { role: 'presentation' as const, hostSecret: bridge.secret, roomId } : null
  }, [info, roomId])
  useEffect(() => {
    if (info === null) hostBridge()?.screen?.roomClosed(roomId)
  }, [info, roomId])
  if (!info) return <div className="min-h-screen bg-blue-950" />
  return <RoomProvider auth={auth}><ExternalRoom info={info} /></RoomProvider>
}

/** undefined: a carregar; null: a sala já não existe. */
function useRoomInfo(roomId: string) {
  const [info, setInfo] = useState<RoomInfo | null | undefined>(undefined)
  useEffect(() => {
    hostApi<{ rooms: RoomInfo[] }>('GET', '/status')
      .then((s) => setInfo(s.rooms.find((r) => r.roomId === roomId) ?? null))
      .catch(() => setInfo(null))
  }, [roomId])
  return info
}

export function RoomPage() {
  const { roomId = '' } = useParams()
  const [params] = useSearchParams()
  const info = useRoomInfo(roomId)
  const screen = hostBridge()?.screen
  const onPhone = !!screen
  // Quem já estava a jogar neste aparelho volta ao jogo (ex.: depois de a app fechar).
  const canPlay = !!info && !!UI_MODULES[info.gameId]?.HostPlayer
  const view = params.get('ver') ?? (canPlay && readStoredPlayer(info.pin)?.sessionId === roomId ? 'jogar' : 'sala')
  const playing = canPlay && view === 'jogar'
  const presentation = !onPhone || view === 'apresentacao'

  const auth = useMemo(() => {
    const bridge = hostBridge()
    if (!bridge || !info) return null
    if (playing) return { role: 'player' as const, pin: info.pin }
    return presentation
      ? { role: 'presentation' as const, hostSecret: bridge.secret, roomId }
      : { role: 'control' as const, roomId, token: info.controlToken }
  }, [info, roomId, presentation, playing])

  // Android: se houver um ecrã ligado (ou quando houver), a apresentação desta sala vai para lá.
  useEffect(() => {
    if (info) screen?.showRoom(info.roomId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info])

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
    // A chave recomeça a ligação ao trocar entre o comando, a apresentação e o jogo: cada um vê coisas diferentes.
    <RoomProvider key={`${presentation}${playing}`} auth={auth} getAuth={playing ? () => playerAuth(info.pin, roomId) : undefined}>
      {playing ? <HostPlaying info={info} /> : !onPhone ? <RoomScreen info={info} /> : presentation ? <PhonePresentation info={info} /> : <PhoneControl info={info} />}
    </RoomProvider>
  )
}
