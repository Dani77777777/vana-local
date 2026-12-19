/**
 * Substituto de desbravadores-abrantes/lib/actions/vana-espada.ts (@ aca118e) para os
 * ecrãs copiados: as mesmas funções e respostas, mas pedidas ao servidor local
 * (src/games/vana-espada/server.ts) pelo socket da sala. O sessionId fica pela
 * compatibilidade: a sala é a do socket.
 */
import { getActiveRoom } from '@app/renderer/lib/room'
import { hostApi } from '@app/renderer/lib/host'
import type { EspadaDifficulty, EspadaGuess, LocateBreakdown } from '@/types/vana-espada'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = any

async function act(type: string, payload: Record<string, unknown> = {}): Promise<Reply> {
  const room = getActiveRoom()
  if (!room) return { ok: false, error: 'Sem ligação ao jogo.' }
  try {
    const res = await room.action(type, payload)
    if (!res.ok) return { ok: false, error: res.error ?? 'Erro.', ...(res.reply as object ?? {}) }
    return res.reply ?? { ok: true }
  } catch {
    return { ok: false, error: 'Sem ligação ao jogo. Tenta outra vez.' }
  }
}

// ── Máquina de estados ─────────────────────────────────────────────

export const startGame = (_s: string): Promise<{ ok: boolean; error?: string }> => act('espada:startGame')
export const beginRound = (_s: string, roundIndex: number): Promise<{ ok: boolean }> => act('espada:beginRound', { roundIndex })
export const closeRound = (_s: string, roundIndex: number, force = false): Promise<{ ok: boolean }> => act('espada:closeRound', { roundIndex, force })
export const advanceAfterReveal = (_s: string): Promise<{ ok: boolean; finished?: boolean }> => act('espada:advanceAfterReveal')
export const nextRound = (_s: string): Promise<{ ok: boolean; finished?: boolean }> => act('espada:nextRound')

// ── Responder ──────────────────────────────────────────────────────

export interface SubmitLocateResult {
  ok: boolean
  points?: number
  breakdown?: LocateBreakdown
  alreadyAnswered?: boolean
  error?: string
}

export const submitLocate = (_s: string, _playerId: string, roundIndex: number, guess: EspadaGuess): Promise<SubmitLocateResult> =>
  act('espada:submitLocate', { roundIndex, guess })

export const getMyAnswer = (_s: string, _playerId: string, roundIndex: number): Promise<{ answered: boolean; points?: number; breakdown?: LocateBreakdown }> =>
  act('espada:getMyAnswer', { roundIndex }).then((r: Reply) => ({ answered: !!r?.answered, points: r?.points, breakdown: r?.breakdown }))

// ── Gestão da sessão ───────────────────────────────────────────────

export const kickPlayer = (_s: string, playerId: string): Promise<{ ok: boolean; error?: string }> => act('host:kick', { participantId: playerId })

export async function setRewardsRecipient(_playerId: string, recipientId: string): Promise<void> {
  await act('player:setRecipient', { recipientId })
}

export async function skipRewards(_playerId: string): Promise<void> {
  await act('player:skipRewards')
}

/** "Atribuir XP e Gold" → na app guarda os prémios (modo Oficial) para enviar ao clube. */
export const awardSessionPoints = (_s: string): Promise<{ ok: boolean; alreadyAwarded?: boolean; error?: string }> => act('host:saveRewards')

/** Modo Oficial: libertar um membro (mudou de telemóvel). */
export const releaseMember = (participantId: string): Promise<{ ok: boolean; error?: string }> => act('host:releaseMember', { participantId })

// ── Banco de versículos (Conteúdo → Versículos, na janela do PC) ──

export interface VerseInput {
  id?: string
  bookId: number
  chapter: number
  verseStart: number
  verseEnd: number
  excerpt: string
  translation: string
  difficulty: EspadaDifficulty
  tags: string[]
}

export async function upsertVerse(input: VerseInput): Promise<{ ok: boolean; error?: string }> {
  try {
    await hostApi('POST', '/verses', input)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Erro' }
  }
}

export async function setVerseActive(verseId: string, active: boolean): Promise<void> {
  await hostApi('POST', `/verses/${encodeURIComponent(verseId)}/active`, { active })
}

export async function deleteVerse(verseId: string): Promise<void> {
  await hostApi('DELETE', `/verses/${encodeURIComponent(verseId)}`)
}
