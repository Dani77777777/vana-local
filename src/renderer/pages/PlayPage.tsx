import { HOST_DEVICE } from '@app/shared/device'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { RoomProvider, useRoom } from '../lib/room'
import { readStoredPlayer } from '../lib/player-storage'
import { UI_MODULES } from '@app/games/registry.ui'
import type { GameId } from '@app/shared/constants'
import type { SocketAuth } from '@app/shared/types'

interface RoomLookup {
  exists: boolean
  roomId?: string
  gameId?: GameId
  title?: string
}

/** Sem PIN (ou PIN errado): pede o PIN. */
function PinEntry({ error }: { error?: string }) {
  const navigate = useNavigate()
  const [pin, setPin] = useState('')
  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-blue-900 via-blue-900 to-indigo-900 flex items-center justify-center px-4">
      <form
        onSubmit={(e) => { e.preventDefault(); if (pin.length === 6) navigate(`/play?pin=${pin}`) }}
        className="w-full max-w-sm bg-white/10 backdrop-blur-sm rounded-3xl p-8 border border-white/20 space-y-4 text-center"
      >
        <h1 className="text-3xl font-black text-white">Entrar no jogo</h1>
        <p className="text-sky-200 text-sm">Escreve o PIN que aparece no ecrã grande.</p>
        <input
          type="text"
          inputMode="numeric"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000"
          className="w-full bg-white/20 border border-white/30 text-white placeholder-white/40 rounded-2xl px-5 py-4 text-3xl font-black text-center tracking-[0.5em] focus:outline-none focus:ring-2 focus:ring-white/50"
        />
        {error && <div className="bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 text-red-200 text-sm font-medium">{error}</div>}
        <button disabled={pin.length !== 6} className="w-full bg-white text-blue-900 font-black text-lg py-4 rounded-2xl disabled:opacity-50">
          Continuar
        </button>
      </form>
    </div>
  )
}

function Gone({ title, text }: { title: string; text: string }) {
  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-blue-900 to-indigo-950 flex flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-2xl font-black text-white">{title}</p>
      <p className="text-sky-200 text-sm max-w-xs">{text}</p>
      <a href="/play" className="mt-2 rounded-2xl bg-white text-blue-950 font-black px-6 py-3">Entrar noutro jogo</a>
    </div>
  )
}

function PlayerRoom({ pin, gameId }: { pin: string; gameId: GameId }) {
  const { status } = useRoom()
  const mod = UI_MODULES[gameId]
  if (status === 'closed') return <Gone title="O jogo terminou" text="O anfitrião fechou a sala. Obrigado por jogares!" />
  if (status === 'not-found') return <Gone title="Esta sala já não existe" text="Confirma o PIN no ecrã grande." />
  if (!mod) return <Gone title="Jogo indisponível" text={`Atualiza a app no ${HOST_DEVICE} do anfitrião.`} />
  return (
    <>
      <mod.Player pin={pin} />
      {status === 'offline' && (
        <div className="fixed bottom-3 inset-x-3 z-[2147482500] bg-black/80 text-white text-sm font-semibold rounded-2xl px-4 py-2.5 text-center">
          Sem ligação ao jogo… a tentar outra vez
        </div>
      )}
    </>
  )
}

export function PlayPage() {
  const [params] = useSearchParams()
  const pin = (params.get('pin') ?? '').replace(/\D/g, '').slice(0, 6)
  const [lookup, setLookup] = useState<RoomLookup | null>(null)

  useEffect(() => {
    setLookup(null)
    if (pin.length !== 6) return
    let cancelled = false
    const ask = () => fetch(`/api/play/room?pin=${pin}`)
      .then((r) => r.json())
      .then((d: RoomLookup) => { if (!cancelled) setLookup(d) })
      .catch(() => { if (!cancelled) setTimeout(ask, 2000) })
    ask()
    return () => { cancelled = true }
  }, [pin])

  if (pin.length !== 6) return <PinEntry />
  if (!lookup) return <div className="min-h-[100dvh] bg-gradient-to-br from-blue-900 to-indigo-900" />
  if (!lookup.exists || !lookup.gameId) return <PinEntry error="PIN inválido ou sessão não encontrada." />

  // A cada (re)ligação manda o jogador guardado neste telemóvel (id + chave secreta).
  const getAuth = (): SocketAuth => {
    const stored = readStoredPlayer(pin)
    return stored && stored.sessionId === lookup.roomId
      ? { role: 'player', pin, participantId: stored.participantId, playerKey: stored.playerKey }
      : { role: 'player', pin }
  }

  return (
    <RoomProvider auth={{ role: 'player', pin }} getAuth={getAuth}>
      <PlayerRoom pin={pin} gameId={lookup.gameId} />
    </RoomProvider>
  )
}
