// Copiado de desbravadores-abrantes/utils/vana-quest.ts @ aca118e — para voltar a sincronizar, comparar com esse commit.
/** Duração do ecrã "Bem-vindo ao …" antes da 1.ª pergunta. */
export const QUEST_INTRO_MS = 4000
/** Duração do aviso ×2/×3 que aparece antes da contagem da intro. */
export const MULTIPLIER_WARNING_MS = 2800

/**
 * Quanto tempo fica a intro de uma pergunta ("Prepara-te…") antes das opções
 * aparecerem: tempo de leitura + o aviso ×2/×3, se houver. Usado pelo anfitrião,
 * pelo projetor e pelo servidor (que valida os avanços automáticos).
 */
export function introDurationMs(q: { question_text: string; points_multiplier: number }): number {
  return getIntroSeconds(q.question_text) * 1000 + (q.points_multiplier > 1 ? MULTIPLIER_WARNING_MS : 0)
}

const STAGE_ORDER: Record<string, number> = {
  waiting: 0,
  quest_intro: 1,
  question_intro: 2,
  question_active: 3,
  question_results: 4,
  question_leaderboard: 5,
}

/**
 * Posição de um estado da sessão na linha do tempo do jogo. O jogo só anda para a
 * frente, por isso um estado com posição MENOR do que o que já se mostra é uma
 * resposta atrasada (ex.: um polling que partiu antes da mudança) e deve ser ignorado.
 */
export function sessionStageRank(row: { status?: string; current_question_index?: number }): number {
  if (row.status === 'finished') return Number.MAX_SAFE_INTEGER
  const stage = STAGE_ORDER[row.status ?? ''] ?? 0
  return ((row.current_question_index ?? -1) + 1) * 10 + stage
}

/**
 * Calcula o tempo de leitura da pergunta no ecrã de intro (em segundos)
 * baseado no número de caracteres.
 *
 * Pressupõe ~25 caracteres por segundo de leitura confortável + 3s de buffer.
 * Mínimo 4s, máximo 10s.
 */
export function getIntroSeconds(questionText: string): number {
  const len = (questionText || '').length
  const seconds = Math.round(3 + len / 25)
  return Math.max(4, Math.min(10, seconds))
}

/**
 * Calcula o tamanho da fonte da pergunta com base no comprimento do texto.
 * Quanto maior o texto, menor a fonte — para evitar que faça overflow.
 * Retorna uma string CSS clamp() pronta para usar.
 */
export function questionFontSize(text: string): string {
  const len = (text || '').length
  if (len <= 40) return 'clamp(2.5rem, 6.5vw, 7rem)'
  if (len <= 70) return 'clamp(2.25rem, 5vw, 5.5rem)'
  if (len <= 110) return 'clamp(1.75rem, 4vw, 4.5rem)'
  if (len <= 160) return 'clamp(1.5rem, 3.2vw, 3.75rem)'
  if (len <= 220) return 'clamp(1.25rem, 2.6vw, 3rem)'
  return 'clamp(1.1rem, 2.2vw, 2.5rem)'
}

/**
 * Tamanho de fonte para o texto de cada opção (presentation question_active).
 * Considera o texto mais longo das opções para dimensionar todas igualmente.
 */
export function optionFontSize(longestText: string): string {
  const len = (longestText || '').length
  if (len <= 15) return 'clamp(1.75rem, 3.5vw, 4rem)'
  if (len <= 30) return 'clamp(1.5rem, 3vw, 3.25rem)'
  if (len <= 50) return 'clamp(1.25rem, 2.5vw, 2.5rem)'
  if (len <= 80) return 'clamp(1.1rem, 2vw, 2rem)'
  return 'clamp(1rem, 1.6vw, 1.5rem)'
}

/**
 * Multiplicador de pontos por streak — cresce com a sequência de respostas
 * certas, para recompensar quem se mantém numa streak longa:
 * 3-4 seguidas ×2 · 5-6 ×3 · 7-9 ×4 · 10+ ×5 (máximo).
 */
export function streakMultiplier(streak: number): number {
  if (streak >= 10) return 5
  if (streak >= 7) return 4
  if (streak >= 5) return 3
  if (streak >= 3) return 2
  return 1
}

export function calcPoints(
  timeSeconds: number,
  elapsedMs: number,
  pointsMultiplier: number,
  streak: number
): { speedPoints: number; streakBonus: number; finalPoints: number } {
  const maxPoints = 10 * pointsMultiplier
  const speedPoints = Math.max(0, maxPoints * (1 - elapsedMs / (timeSeconds * 1000)))
  const roundedSpeed = Math.round(speedPoints * 1000) / 1000

  const multiplier = streakMultiplier(streak)

  const streakBonus = Math.round(roundedSpeed * (multiplier - 1) * 1000) / 1000
  const finalPoints = Math.round((roundedSpeed + streakBonus) * 1000) / 1000

  return { speedPoints: roundedSpeed, streakBonus, finalPoints }
}

/** Limites máximos de prémios por sessão de VanaQuest. */
export const MAX_SESSION_GOLD = 150
export const MAX_SESSION_XP = 300 // = MAX_SESSION_GOLD * 2 (XP é sempre gold × 2)

/**
 * Converte os pontos do jogo em Gold/XP, com limite máximo por sessão.
 *
 * Gold = round(pontos), XP = gold × 2. Se o melhor jogador da sessão
 * ultrapassar o limite (150 gold / 300 XP), ele recebe exatamente o máximo
 * e todos os outros são reduzidos na mesma proporção — mantém a
 * classificação relativa sem prémios exorbitantes.
 */
export function calcSessionRewards(
  totalPoints: number,
  topPoints: number
): { gold: number; xp: number } {
  const pts = Math.max(0, totalPoints)
  const top = Math.max(pts, topPoints)
  const scale = Math.round(top) > MAX_SESSION_GOLD ? MAX_SESSION_GOLD / top : 1
  const gold = Math.round(pts * scale)
  return { gold, xp: gold * 2 }
}
