// Adaptado de desbravadores-abrantes/components/game-lobby/reactions.ts @ aca118e —
// a mesma API (onReactionTaps / sendReactionTaps / parseTapBatch), mas pelo Socket.io
// do servidor local em vez do broadcast do Supabase.

import { getActiveRoom, onActiveRoomChange } from '@app/renderer/lib/room'

// Reações em emoji (sala de espera + resto do jogo).
//
// Os telemóveis só ENVIAM e só a apresentação RECEBE (o servidor encaminha cada lote
// só para os ecrãs de apresentação) — cada toque chega a UM cliente, nunca a todos.
// Os lotes são de no máximo 1/s.

/** Limites anti-abuso por lote/telemóvel (o cliente já respeita, o projetor confirma). */
export const MAX_TAPS_PER_BATCH = 12
const MIN_BATCH_GAP_MS = 700

type TapHandler = (payload: unknown) => void

/** PROJETOR: ouvir os lotes de toques. Devolve a função para deixar de ouvir. */
export function onReactionTaps(_topic: string, handler: TapHandler): () => void {
  let bound: ReturnType<typeof getActiveRoom> = null
  const listener = (payload: unknown) => handler(payload)
  const bind = () => {
    const room = getActiveRoom()
    if (bound?.socket === room?.socket) return
    bound?.socket?.off('reaction:taps', listener)
    bound = room
    room?.socket?.on('reaction:taps', listener)
  }
  bind()
  const stop = onActiveRoomChange(bind)
  return () => {
    stop()
    bound?.socket?.off('reaction:taps', listener)
  }
}

/** TELEMÓVEL: enviar um lote de índices de emoji. */
export function sendReactionTaps(_topic: string, _pid: string, taps: number[]) {
  if (!taps.length) return
  getActiveRoom()?.socket?.emit('reaction:taps', { e: taps.slice(0, MAX_TAPS_PER_BATCH) })
}

/**
 * PROJETOR: valida um lote recebido. Só conta jogadores da sessão, no máximo um
 * lote por jogador a cada 700 ms, e só índices da lista de emojis (ninguém
 * consegue pôr texto no ecrã). Devolve null se o lote não vale.
 */
export function parseTapBatch<P>(
  payload: unknown,
  players: Map<string, P>,
  lastBatch: Map<string, number>,
  emojiCount: number,
): { player: P; taps: number[] } | null {
  const p = payload as { pid?: unknown; e?: unknown } | null
  const pid = p?.pid
  const player = typeof pid === 'string' ? players.get(pid) : undefined
  if (!player || !Array.isArray(p?.e)) return null

  const now = Date.now()
  if (now - (lastBatch.get(pid as string) ?? 0) < MIN_BATCH_GAP_MS) return null
  lastBatch.set(pid as string, now)

  const taps = (p.e as unknown[])
    .slice(0, MAX_TAPS_PER_BATCH)
    .filter((i): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < emojiCount)
  return taps.length ? { player, taps } : null
}
