/**
 * Substituto de desbravadores-abrantes/lib/actions/vana-camp.ts (@ aca118e) para os ecrãs
 * copiados: as mesmas funções e respostas, mas cada uma é um pedido `camp:<nome>` ao
 * servidor local (src/games/vana-camp/server.ts), que confirma quem pode fazer o quê.
 * O primeiro argumento (sessionId) fica pela compatibilidade: a sala é a do socket.
 */
import { getActiveRoom } from '@app/renderer/lib/room'
import type { VanaCampRole, VanaCampSide, VanaCampPreviewData } from '@/types/vana-camp'
import type { VCPlayerReward } from '../server'

type E = { error?: string }
type PlayerLite = { id: string; display_name: string }

export type VanaCampPlayerReward = VCPlayerReward
export interface CreateSessionInput { chat_mode: string; mayor_mode: string; role_assignment_mode: string; is_test_session?: boolean }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = any

async function camp(name: string, args: Record<string, unknown> = {}): Promise<Reply> {
  // Sem tipo próprio, as respostas são { error?: string } (como as do site).
  const room = getActiveRoom()
  if (!room) return { error: 'Sem ligação ao jogo.' }
  try {
    const res = await room.action(`camp:${name}`, args)
    if (!res.ok) return { error: res.error ?? 'Erro.' }
    return res.reply ?? {}
  } catch {
    return { error: 'Sem ligação ao jogo. Tenta outra vez.' }
  }
}

// Ações sem dados de volta: { error?: string }
export const addTestPlayer = (_s: string, customName?: string) => camp('addTestPlayer', { customName })
export const removeTestPlayer = (_s: string, playerId: string) => camp('removeTestPlayer', { playerId })
export const getAllRolesForHost = (_s: string): Promise<E & { players?: { id: string; display_name: string; role: VanaCampRole | null; is_mayor: boolean; is_bot: boolean; is_alive: boolean }[] }> => camp('getAllRolesForHost')
export type VibrationTargetSpec = { kind: 'all' } | { kind: 'alive' } | { kind: 'role'; role: VanaCampRole } | { kind: 'players'; player_ids: string[] }
export const triggerVibration = (_s: string, target: VibrationTargetSpec, pattern: 'short' | 'alert' | 'urgent' | 'night_call' = 'alert') => camp('triggerVibration', { target, pattern })
export const getBotForImpersonation = (_s: string, playerId: string): Promise<E & { bot?: { id: string; display_name: string; role: VanaCampRole | null; is_mayor: boolean; is_alive: boolean } }> => camp('getBotForImpersonation', { playerId })
export const leaveSession = (_s: string) => camp('leaveSession')
export const cancelSession = (_s: string) => camp('cancelSession')
export const advanceToRolePreview = (_s: string) => camp('advanceToRolePreview')
export const getRolePreviewData = (_s: string): Promise<E & { data?: VanaCampPreviewData }> => camp('getRolePreviewData')
export const regenerateRoles = (_s: string) => camp('regenerateRoles')
export const updatePlayerRole = (_s: string, playerId: string, role: VanaCampRole) => camp('updatePlayerRole', { playerId, role })
export const swapPlayerRoles = (_s: string, playerAId: string, playerBId: string) => camp('swapPlayerRoles', { playerAId, playerBId })
export const setMayor = (_s: string, playerId: string | null) => camp('setMayor', { playerId })
export const confirmRolesAndReveal = (_s: string) => camp('confirmRolesAndReveal')
export const getMyRoleInSession = (_s: string, actAsPlayerId?: string): Promise<E & { role?: VanaCampRole | null; is_mayor?: boolean; is_alive?: boolean; fellow_infiltrators?: PlayerLite[] }> => camp('getMyRoleInSession', { actAsPlayerId })
export const startMayorElection = (_s: string) => camp('startMayorElection')
export const submitMayorVote = (_s: string, targetPlayerId: string, actAsPlayerId?: string) => camp('submitMayorVote', { targetPlayerId, actAsPlayerId })
export const getMyMayorVoteContext = (_s: string, actAsPlayerId?: string): Promise<E & { my_player_id?: string; current_target_id?: string | null; players?: PlayerLite[]; votes?: { voter_id: string; target_id: string }[] }> => camp('getMyMayorVoteContext', { actAsPlayerId })
export const resolveMayorElection = (_s: string) => camp('resolveMayorElection')
export const startNight = (_s: string) => camp('startNight')
export const advanceNightPhase = (_s: string) => camp('advanceNightPhase')
export const pausePhase = (_s: string) => camp('pausePhase')
export const resumePhase = (_s: string) => camp('resumePhase')
export const extendPhase = (_s: string, seconds: number) => camp('extendPhase', { seconds })
export const submitNightAction = (_s: string, targetPlayerId: string, actAsPlayerId?: string): Promise<E & { result?: 'fiel' | 'infiltrado' | null }> => camp('submitNightAction', { targetPlayerId, actAsPlayerId })
export const getMyNightContext = (_s: string, actAsPlayerId?: string): Promise<E & {
  my_player_id?: string; my_role?: VanaCampRole | null; is_alive?: boolean; current_target_id?: string | null; current_result?: 'fiel' | 'infiltrado' | null
  alive_players?: PlayerLite[]; guardian_last_target_id?: string | null; infiltrator_votes?: { actor_id: string; target_id: string }[]
}> => camp('getMyNightContext', { actAsPlayerId })
export const getNightProgress = (_s: string): Promise<E & { expected?: number; submitted?: number; pending_names?: string[]; eyes_closed_names?: string[] }> => camp('getNightProgress')
export const signalEyesState = (_s: string, closed: boolean, actAsPlayerId?: string) => camp('signalEyesState', { closed, actAsPlayerId })
export const startDayDiscussion = (_s: string) => camp('startDayDiscussion')
export const startDayVote = (_s: string) => camp('startDayVote')
export const submitDayVote = (_s: string, targetPlayerId: string, actAsPlayerId?: string) => camp('submitDayVote', { targetPlayerId, actAsPlayerId })
export const getMyDayVoteContext = (_s: string, actAsPlayerId?: string): Promise<E & {
  my_player_id?: string; is_alive?: boolean; is_mayor?: boolean; current_target_id?: string | null
  alive_players?: (PlayerLite & { is_mayor: boolean })[]; votes?: { voter_id: string; target_id: string }[]
}> => camp('getMyDayVoteContext', { actAsPlayerId })
export const getDayVoteProgress = (_s: string): Promise<E & { expected?: number; submitted?: number; pending_names?: string[]; tally?: Record<string, { count: number; name: string }> }> => camp('getDayVoteProgress')
export const getMayorElectionProgress = (_s: string): Promise<E & { players?: PlayerLite[]; votes?: { voter_id: string; target_id: string }[]; expected?: number }> => camp('getMayorElectionProgress')
export const resolveDayVote = (_s: string) => camp('resolveDayVote')
export const getDayResult = (_s: string, dayNumber: number): Promise<E & { eliminated?: { id: string; role: VanaCampRole | null; name: string } | null; mayor_tiebreak_used?: boolean; counts?: Record<string, number> }> => camp('getDayResult', { dayNumber })
export const previewRewards = (_s: string): Promise<E & { rewards: VCPlayerReward[]; already_awarded: boolean; winner_side: VanaCampSide | null }> =>
  camp('previewRewards').then((r: Reply) => ({ rewards: [], already_awarded: false, winner_side: null, ...r }))
export const getVictoryCardData = (_s: string): Promise<E & { winner_side?: VanaCampSide | null; winners?: { id: string; display_name: string; avatar_url: string | null; is_mayor: boolean }[] }> => camp('getVictoryCardData')
export const awardRewards = (_s: string): Promise<E & { ok?: boolean; awarded?: number; skipped_bots?: number }> => camp('awardRewards')
export const sendChatMessage = (_s: string, channel: 'lobby' | 'infiltrators' | 'day' | 'dead', content: string, actAsPlayerId?: string) =>
  camp('sendChatMessage', { channel, content, actAsPlayerId })

// Só da app
/** Modo Oficial: libertar um membro (mudou de telemóvel) — só no lobby. */
export async function releaseMember(participantId: string): Promise<{ error?: string }> {
  const room = getActiveRoom()
  if (!room) return { error: 'Sem ligação ao jogo.' }
  const res = await room.action('host:releaseMember', { participantId }).catch(() => null)
  if (!res) return { error: 'Sem ligação ao jogo.' }
  return res.ok ? {} : { error: res.error ?? 'Erro.' }
}

// Do site, sem uso na app (a sala abre-se nos menus do PC e entra-se pelo QR/PIN).
export const createSession = async (_i: CreateSessionInput): Promise<string> => { throw new Error('Abre a sala nos menus da app.') }
export const joinSessionByCode = async (_c: string): Promise<{ sessionId?: string; error?: string }> => ({ error: 'Entra pelo QR code do ecrã grande.' })
export const deleteVanaCampSession = async (_s: string): Promise<{ error?: string }> => ({})
