/** Nome da app (provisório — muda-se só aqui). */
export const APP_NAME = 'Vana Local'

/** Porta preferida do servidor local; se estiver ocupada usa-se a seguinte livre. */
export const DEFAULT_PORT = 47800

/** Faixa fixa do modo Comunidade (não pode ser escondida nem fechada). */
export const COMMUNITY_BANNER_TEXT = 'Conteúdo criado pelos jogadores — não é conteúdo oficial dos Desbravadores.'
/** Variante para jogos sem conteúdo editável (VanaCamp). */
export const COMMUNITY_BANNER_TEXT_NO_CONTENT = 'Jogo não oficial — não conta para o ranking.'

/** Hub nacional: dá os eventos do modo "Evento nacional" (inscritos, VanaQuests) e recebe os jogos deles. */
export const HUB_URL = 'https://desbravadores-portugal.vercel.app'

/** Repositório das atualizações (GitHub Releases). */
export const UPDATE_REPO = { owner: 'Dani77777777', repo: 'vana-local' }

/** Extensão dos ficheiros de conteúdo da comunidade. */
export const CONTENT_FILE_EXT = 'vana'

/** Os jogos da app (o VanaCoro fica de fora por decisão do Daniel). */
export const GAME_IDS = ['vana-quest', 'vana-camp', 'vana-espada', 'vana-sketch', 'vana-words', 'vana-duelo'] as const
export type GameId = (typeof GAME_IDS)[number]

export const GAME_NAMES: Record<GameId, string> = {
  'vana-quest': 'VanaQuest',
  'vana-camp': 'VanaCamp',
  'vana-espada': 'VanaEspada',
  'vana-sketch': 'VanaSketch',
  'vana-words': 'VanaWords',
  'vana-duelo': 'VanaDuelo',
}
