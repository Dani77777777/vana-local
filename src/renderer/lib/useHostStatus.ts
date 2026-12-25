import { useCallback, useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { hostApi, hostBridge } from './host'
import type { RoomInfo } from '@app/shared/types'
import type { GameId, } from '@app/shared/constants'

export interface HostStatus {
  version: string
  port: number
  lanOpen: boolean
  address: string
  lanBase: string
  interfaces: { name: string; address: string; score: number; hint: string }[]
  rooms: RoomInfo[]
  recoverable: { roomId: string; gameId: GameId; mode: RoomInfo['mode']; title: string; finished: boolean; createdAt: string; updatedAt: string }[]
  firewallExplained: boolean
  official: import('../pages/OfficialPage').OfficialStatus
  event: import('../pages/OfficialPage').OfficialStatus
  duel: import('../../main/duelistas').DuelistasPublicStatus & { results: import('../../main/results-queue').QueueStatus }
  updater:
    | { status: 'idle' | 'checking' | 'none' | 'disabled'; roomOpen: boolean }
    | { status: 'downloading'; version: string; percent: number; roomOpen: boolean }
    | { status: 'ready'; version: string; notes: string; roomOpen: boolean }
    | { status: 'error'; message: string; roomOpen: boolean }
    /** Android: o APK novo descarrega-se no browser. */
    | { status: 'available'; version: string; url: string; roomOpen: boolean }
}

/** Estado geral para os menus do PC; atualiza-se quando o servidor avisa (salas, atualizações). */
export function useHostStatus() {
  const [status, setStatus] = useState<HostStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    hostApi<HostStatus>('GET', '/status')
      .then((s) => { setStatus(s); setError(null) })
      .catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    refresh()
    const bridge = hostBridge()
    if (!bridge) return
    const s = io({ auth: { role: 'host', hostSecret: bridge.secret }, transports: ['websocket', 'polling'] })
    s.on('host:changed', refresh)
    s.on('connect', refresh)
    const t = setInterval(refresh, 10_000)
    return () => {
      clearInterval(t)
      s.disconnect()
    }
  }, [refresh])

  return { status, error, refresh }
}
