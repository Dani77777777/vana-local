// Adaptado de desbravadores-abrantes/components/vana-quest/useLiveSession.ts @ aca118e —
// a mesma assinatura, mas o estado chega pelo Socket.io do servidor local.

import { useCallback, useEffect, useRef } from 'react'
import { sessionStageRank } from '@/utils/vana-quest'
import { useRoom } from '@app/renderer/lib/room'

/**
 * Mantém o estado da sessão VanaQuest sincronizado.
 *
 * O servidor local envia o estado deste ecrã a cada mudança e outra vez ao
 * (re)ligar, ao voltar ao separador e ao recuperar a rede (ver RoomProvider).
 *
 * Ordem: o jogo só anda para a frente, por isso uma linha com fase anterior à que já
 * se mostra é ignorada (regra igual à do site).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- linha da sessão, cada ecrã tipa a sua
type SessionRow = Record<string, any>

export function useLiveSession(
  sessionId: string,
  onSession: (row: SessionRow) => void,
  // Opções do site (polling, Postgres Changes) — aqui não fazem falta.
  _opts: { paused?: boolean; pollMs?: number; postgresChanges?: boolean } = {}
) {
  const cbRef = useRef(onSession)
  useEffect(() => { cbRef.current = onSession })
  const rankRef = useRef(-1)
  const room = useRoom()

  /** Aplica uma linha da sessão se não for mais antiga do que a que já se mostra. */
  const apply = useCallback((row: SessionRow | null | undefined) => {
    if (!row || row.id !== sessionId) return
    const rank = sessionStageRank(row)
    if (rank < rankRef.current) return
    rankRef.current = rank
    cbRef.current(row)
  }, [sessionId])

  /** Quem mudou a fase aplica logo a linha nova (o servidor envia-a a todos os ecrãs). */
  const publish = useCallback((row: SessionRow | null | undefined) => {
    apply(row)
  }, [apply])

  const session = (room.msg?.view as { session?: SessionRow } | undefined)?.session
  useEffect(() => {
    apply(session)
  }, [session, apply])

  return { publish, apply }
}
