import type { SocketAuth } from '@app/shared/types'

/**
 * O telemóvel guarda o jogador por PIN: { sessionId, participantId, playerKey }.
 * Serve para voltar ao jogo depois de recarregar a página ou perder o Wi-Fi.
 */
export interface StoredPlayer {
  sessionId: string
  participantId: string
  playerKey: string
}

export function storedPlayerKey(pin: string) {
  return `vana_player_${pin}`
}

export function readStoredPlayer(pin: string): StoredPlayer | null {
  try {
    const raw = localStorage.getItem(storedPlayerKey(pin))
    return raw ? (JSON.parse(raw) as StoredPlayer) : null
  } catch {
    return null
  }
}

export function writeStoredPlayer(pin: string, p: StoredPlayer) {
  localStorage.setItem(storedPlayerKey(pin), JSON.stringify(p))
}

export function forgetStoredPlayer(pin: string) {
  localStorage.removeItem(storedPlayerKey(pin))
}

/** A cada (re)ligação manda o jogador guardado neste aparelho para esta sala (id + chave secreta). */
export function playerAuth(pin: string, roomId: string | undefined): SocketAuth {
  const stored = readStoredPlayer(pin)
  return stored && stored.sessionId === roomId
    ? { role: 'player', pin, participantId: stored.participantId, playerKey: stored.playerKey }
    : { role: 'player', pin }
}
