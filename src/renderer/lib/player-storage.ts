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
