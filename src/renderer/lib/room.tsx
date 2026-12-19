/**
 * Ligação de um ecrã (apresentação, comando ou jogador) a uma sala, por Socket.io.
 *
 * Substitui o Supabase (realtime + polling) dos ecrãs do site: o servidor local envia
 * o estado que este ecrã pode ver a cada mudança, e ao (re)ligar, ao voltar ao
 * separador e ao recuperar a rede pede-o outra vez.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { io, type Socket } from 'socket.io-client'
import type { ActionAck, RoomStateMessage, SocketAuth } from '@app/shared/types'

export type RoomStatus = 'connecting' | 'ok' | 'offline' | 'not-found' | 'forbidden' | 'closed'

export interface RoomApi {
  status: RoomStatus
  msg: RoomStateMessage | null
  /** Pede uma ação ao servidor (com resposta). Repete se a ligação falhar. */
  action: (type: string, payload?: unknown) => Promise<ActionAck>
  emit: (event: string, payload?: unknown, timeoutMs?: number) => Promise<unknown>
  socket: Socket | null
  /** O servidor disse que este jogador já não está na sala. */
  removed: null | { reason: 'inactive' | 'removed' }
}

// ── Relógio do servidor ───────────────────────────────────────────────
// O servidor local é o único relógio. Guardamos a diferença para o relógio deste
// aparelho: a maior diferença recente é a que teve menos atraso de rede.
let clockSamples: number[] = []
let clockOffset = 0

function addClockSample(serverNow: number) {
  clockSamples.push(serverNow - Date.now())
  if (clockSamples.length > 20) clockSamples = clockSamples.slice(-20)
  clockOffset = Math.max(...clockSamples)
}

/** "Agora" no relógio do servidor local. */
export function serverNow(): number {
  return Date.now() + clockOffset
}

// ── Sala ativa (para os módulos que não são componentes: actions.ts, reactions.ts) ──
let activeRoom: RoomApi | null = null
const activeListeners = new Set<() => void>()

export function getActiveRoom(): RoomApi | null {
  return activeRoom
}

export function onActiveRoomChange(fn: () => void) {
  activeListeners.add(fn)
  return () => { activeListeners.delete(fn) }
}

const RoomContext = createContext<RoomApi | null>(null)

export function useRoom(): RoomApi {
  const ctx = useContext(RoomContext)
  if (!ctx) throw new Error('useRoom fora de RoomProvider')
  return ctx
}

/** O que este ecrã pode ver (forma definida pelo publicState do módulo). */
export function useRoomView<V>(): V | null {
  return (useRoom().msg?.view as V | undefined) ?? null
}

export function RoomProvider({
  auth,
  getAuth,
  children,
}: {
  auth: SocketAuth | null
  /** Chamado a cada (re)ligação — o jogador pode ter entrado entretanto (id + chave). */
  getAuth?: () => SocketAuth
  children: ReactNode
}) {
  const [status, setStatus] = useState<RoomStatus>('connecting')
  const [msg, setMsg] = useState<RoomStateMessage | null>(null)
  const [removed, setRemoved] = useState<RoomApi['removed']>(null)
  const socketRef = useRef<Socket | null>(null)
  const authKey = JSON.stringify(auth)
  const getAuthRef = useRef(getAuth)
  getAuthRef.current = getAuth

  useEffect(() => {
    if (!auth) return
    setStatus('connecting')
    setRemoved(null)
    const s = io({
      auth: (cb) => cb((getAuthRef.current?.() ?? auth) as Record<string, unknown>),
      transports: ['websocket', 'polling'],
      reconnectionDelay: 500,
      reconnectionDelayMax: 3000,
    })
    socketRef.current = s

    s.on('connect', () => {
      setStatus('ok')
      s.emit('room:sync')
    })
    s.on('disconnect', () => setStatus((st) => (st === 'closed' ? st : 'offline')))
    s.on('connect_error', (err) => {
      if (err.message === 'room-not-found') { setStatus('not-found'); s.disconnect() }
      else if (err.message === 'forbidden') { setStatus('forbidden'); s.disconnect() }
      else setStatus('offline')
    })
    s.on('room:state', (m: RoomStateMessage) => {
      addClockSample(m.serverNow)
      setMsg(m)
    })
    s.on('room:removed', (r: { reason: 'inactive' | 'removed' }) => setRemoved(r))
    s.on('room:closed', () => { setStatus('closed'); s.disconnect() })

    const resync = () => { if (s.connected) s.emit('room:sync') }
    const onVisible = () => { if (document.visibilityState === 'visible') resync() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', resync)

    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', resync)
      s.removeAllListeners()
      s.disconnect()
      socketRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authKey])

  const api = useMemo<RoomApi>(() => {
    const emit = (event: string, payload?: unknown, timeoutMs = 4000) =>
      new Promise<unknown>((resolve, reject) => {
        const s = socketRef.current
        if (!s || !s.connected) return reject(new Error('offline'))
        s.timeout(timeoutMs).emit(event, payload, (err: Error | null, res: unknown) => (err ? reject(err) : resolve(res)))
      })
    return {
      status,
      msg,
      removed,
      socket: socketRef.current,
      emit,
      action: async (type, payload) => (await emit('room:action', { type, payload })) as ActionAck,
    }
  }, [status, msg, removed])

  useEffect(() => {
    activeRoom = api
    activeListeners.forEach((fn) => fn())
  }, [api])
  useEffect(() => () => {
    activeRoom = null
    activeListeners.forEach((fn) => fn())
  }, [])

  return <RoomContext.Provider value={api}>{children}</RoomContext.Provider>
}
