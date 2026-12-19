/**
 * Ids dos temas do VanaQuest, sem React (o servidor usa isto para validar).
 * Têm de bater certo com VANA_QUEST_THEMES em ui/themes/index.ts (há um teste).
 */
export const VANA_QUEST_THEME_IDS = ['normal', 'natal'] as const

export function normalizeThemeId(id: unknown): string {
  return typeof id === 'string' && (VANA_QUEST_THEME_IDS as readonly string[]).includes(id) ? id : 'normal'
}
