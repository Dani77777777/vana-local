/**
 * Substituto de desbravadores-abrantes/lib/actions/vana-words.ts (@ aca118e) para os
 * ecrãs copiados: as mesmas funções e respostas, pedidas ao servidor local
 * (src/games/vana-words/server.ts) pelo socket da sala. O sessionId fica pela
 * compatibilidade: a sala é a do socket.
 */
import { ON_ANDROID } from '@app/shared/device'
import { getActiveRoom } from '@app/renderer/lib/room'
import type { TeamId } from '@/types/vana-words'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = any

async function words(name: string, args: Record<string, unknown> = {}): Promise<Reply> {
  const room = getActiveRoom()
  if (!room) return { error: 'Sem ligação ao jogo.' }
  try {
    const res = await room.action(`words:${name}`, args)
    if (!res.ok) return { error: res.error ?? 'Erro.' }
    return res.reply ?? {}
  } catch {
    return { error: 'Sem ligação ao jogo. Tenta outra vez.' }
  }
}

type E = Promise<{ error?: string }>

export const proposeVanaWordsTeams = (_s: string): E => words('proposeTeams')
export async function moveVanaWordsPlayer(_s: string, playerId: string, toTeam: TeamId): Promise<void> { await words('movePlayer', { playerId, toTeam }) }
export const requestVanaWordsSwap = (_s: string, requested: boolean): E => words('requestSwap', { requested })
export const respondVanaWordsSwap = (_s: string, playerId: string, accept: boolean): E => words('respondSwap', { playerId, accept })
export const confirmVanaWordsTeams = (_s: string): E => words('confirmTeams')
export const rerollArauto = (_s: string, team: TeamId, opts?: { playerId?: string; instant?: boolean }): E => words('rerollArauto', { team, opts })
export const respondArautoChoice = (_s: string, accept: boolean): E => words('respondArautoChoice', { accept })
export const confirmVanaWordsArautos = (_s: string): E => words('confirmArautos')
export const startVanaWordsGame = (_s: string): E => words('startGame')
export const submitHint = (_s: string, hintWord: string, hintNumber: number): E => words('submitHint', { hintWord, hintNumber })
export const toggleGuess = (_s: string, wordId: string, asBotId?: string): E => words('toggleGuess', { wordId, asBotId })
export const confirmWord = (_s: string, wordId: string): E => words('confirmWord', { wordId })
export const passTurn = (_s: string): E => words('passTurn')
/** "Atribuir XP e Gold" → na app guarda os prémios (modo Oficial) para enviar ao clube. */
export const awardVanaWordsPoints = (_s: string): E => words('awardPoints')
export const addVanaWordsBot = (_s: string, displayName: string): Promise<{ botId?: string; error?: string }> => words('addBot', { displayName })
export const getVanaWordsBotForImpersonation = (_s: string, playerId: string): Promise<{ bot?: { id: string; display_name: string; team: string | null; is_arauto: boolean }; error?: string }> =>
  words('getBot', { playerId })

/** Modo Oficial: libertar um membro (mudou de telemóvel) — só no lobby. */
export async function releaseMember(participantId: string): Promise<{ error?: string }> {
  const room = getActiveRoom()
  if (!room) return { error: 'Sem ligação ao jogo.' }
  const res = await room.action('host:releaseMember', { participantId }).catch(() => null)
  if (!res) return { error: 'Sem ligação ao jogo.' }
  return res.ok ? {} : { error: res.error ?? 'Erro.' }
}

/** Na app não se apaga a sessão no comando: fecha-se a sala na janela do PC. */
export async function deleteVanaWordsSession(_s: string): E {
  return { error: `Para terminar, fecha a sala ${ON_ANDROID ? 'no ecrã da apresentação' : 'na janela do PC'}.` }
}

// Do site, sem uso na app (a sala abre-se nos menus do PC e entra-se pelo QR/PIN).
export const createVanaWordsSession = async (_isTest = false): Promise<string> => { throw new Error('Abre a sala nos menus da app.') }
export const joinVanaWordsSession = async (_code: string): Promise<{ sessionId: string; error?: string }> => ({ sessionId: '', error: 'Entra pelo QR code do ecrã grande.' })
