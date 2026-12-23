/**
 * Substituto de desbravadores-abrantes/lib/actions/vana-quest.ts (@ aca118e) para os
 * ecrãs copiados: as mesmas funções, mas em vez de server actions do Next:
 *  - gestão das quests → API local do PC (`/api/host/...`, só na janela da app);
 *  - jogo ao vivo → eventos Socket.io para os handlers do módulo (src/games/vana-quest/server.ts).
 */
import { formToObject, hostApi } from '@app/renderer/lib/host'
import { getActiveRoom } from '@app/renderer/lib/room'
import type { CommunityQuest, RoomInfo } from '@app/shared/types'

// ── Gestão das quests (comunidade) ──────────────────────────────────

export async function createVanaQuest(formData: FormData): Promise<CommunityQuest> {
  return hostApi<CommunityQuest>('POST', '/quests', formToObject(formData))
}

export async function updateVanaQuest(id: string, formData: FormData) {
  await hostApi('PUT', `/quests/${id}`, formToObject(formData))
}

export async function duplicateVanaQuest(id: string): Promise<string> {
  return (await hostApi<{ id: string }>('POST', `/quests/${id}/duplicate`)).id
}

export async function deleteVanaQuest(id: string) {
  await hostApi('DELETE', `/quests/${id}`)
}

export async function addQuestion(vanaQuestId: string, formData: FormData) {
  await hostApi('POST', `/quests/${vanaQuestId}/questions`, formToObject(formData))
}

export async function updateQuestion(questionId: string, vanaQuestId: string, formData: FormData) {
  await hostApi('PUT', `/quests/${vanaQuestId}/questions/${questionId}`, formToObject(formData))
}

export async function deleteQuestion(questionId: string, vanaQuestId: string) {
  await hostApi('DELETE', `/quests/${vanaQuestId}/questions/${questionId}`)
}

export async function reorderQuestions(vanaQuestId: string, orderedIds: string[]) {
  await hostApi('POST', `/quests/${vanaQuestId}/reorder`, { ids: orderedIds })
}

/** Abre uma sala com esta quest (modo Comunidade). Devolve o id da sala. */
export async function startSession(vanaQuestId: string): Promise<string> {
  const room = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-quest', mode: 'community', contentId: vanaQuestId })
  return room.roomId
}

// ── Jogo ao vivo ────────────────────────────────────────────────────

type SessionRow = Record<string, unknown>

function room() {
  const r = getActiveRoom()
  if (!r) throw new Error('Sem ligação à sala')
  return r
}

/** Avança uma fase (condicional à fase que o anfitrião está a ver). */
export async function nextStage(_sessionId: string, expected?: { status: string; index: number }): Promise<SessionRow | null> {
  const res = await room().action('host:next', expected)
  if (!res.ok) throw new Error(res.error || 'Não foi possível avançar')
  return ((res.reply as { row?: SessionRow })?.row) ?? null
}

export async function kickParticipant(participantId: string, _sessionId: string): Promise<{ ok: boolean; error?: string }> {
  const res = await room().action('host:kick', { participantId })
  return { ok: res.ok, error: res.error }
}

/** No servidor local a saída da sala de espera é tratada pela presença do socket. */
export async function leaveSession(_participantId: string, _sessionId: string): Promise<{ ok: boolean }> {
  return { ok: false }
}

/** "Guardar prémios" (modo Oficial) ou "Guardar resultados" (modo Evento). */
export async function awardSessionPoints(_sessionId: string): Promise<{ ok: boolean; alreadyAwarded?: boolean; error?: string }> {
  const res = await room().action('host:saveRewards')
  const reply = res.reply as { alreadyAwarded?: boolean } | undefined
  return { ok: res.ok, alreadyAwarded: reply?.alreadyAwarded, error: res.error }
}

/**
 * Resposta do jogador. O tempo de resposta é medido pelo servidor (desde o início da
 * pergunta até à receção); `elapsedMs` fica só pela compatibilidade com o ecrã do site.
 * A correção só é revelada nos resultados da pergunta.
 */
export async function submitAnswer(
  _participantId: string,
  _sessionId: string,
  questionId: string,
  chosenOption: string,
  _elapsedMs: number
): Promise<{ ok: boolean; isCorrect?: boolean; finalPoints?: number; alreadyAnswered?: boolean; error?: string }> {
  const res = await room().action('player:answer', { questionId, option: chosenOption })
  const reply = res.reply as { alreadyAnswered?: boolean } | undefined
  if (reply?.alreadyAnswered) return { ok: false, alreadyAnswered: true }
  return { ok: res.ok, error: res.error }
}

export async function setRewardsRecipient(_participantId: string, recipientId: string): Promise<void> {
  await room().action('player:setRecipient', { recipientId })
}

export async function skipRewards(_participantId: string): Promise<void> {
  await room().action('player:skipRewards')
}

/** Entrar com o PIN (o socket do jogador já está ligado à sala desse PIN). */
export async function joinSession(
  _pin: string,
  guestName: string | null,
  /** Modo Oficial: o membro escolhido na lista "Quem és tu?". */
  userId: string | null = null,
  /** Modo Evento: o núcleo que o convidado indicou. */
  nucleoId: string | null = null
): Promise<{ participantId: string; sessionId: string; playerKey: string } | { error: string }> {
  try {
    const res = (await room().emit('play:join', { name: guestName, userId, nucleoId })) as { ok: boolean; error?: string; reply?: { participantId: string; sessionId: string; playerKey: string } }
    if (!res.ok || !res.reply) return { error: res.error || 'Erro ao entrar na sessão.' }
    return res.reply
  } catch {
    return { error: 'Sem ligação ao jogo. Confirma que estás na mesma rede Wi-Fi.' }
  }
}
