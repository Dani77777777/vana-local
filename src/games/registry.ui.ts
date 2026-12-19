/** Módulos de jogo com interface. Um jogo novo entra aqui (e em registry.server.ts). */
import type { GameId } from '../shared/constants'
import type { GameUiModule } from './ui-types'
import { vanaQuestUi } from './vana-quest/ui'
import { vanaCampUi } from './vana-camp/ui'
import { vanaEspadaUi } from './vana-espada/ui'
import { vanaWordsUi } from './vana-words/ui'

export const UI_MODULES: Partial<Record<GameId, GameUiModule>> = {
  'vana-quest': vanaQuestUi,
  'vana-camp': vanaCampUi,
  'vana-espada': vanaEspadaUi,
  'vana-words': vanaWordsUi,
}

/** Jogos da app e quando chegam (para o ecrã inicial). */
export const GAME_CARDS: { id: GameId; nome: string; logo: string; fase: string; href?: string }[] = [
  { id: 'vana-quest', nome: 'VanaQuest', logo: '/images/VanaQuest.png', fase: '' },
  { id: 'vana-camp', nome: 'VanaCamp', logo: '/images/VanaCamp.png', fase: '', href: '/jogar/vana-camp' },
  { id: 'vana-espada', nome: 'VanaEspada', logo: '/images/VanaEspada.jpeg', fase: '' },
  { id: 'vana-sketch', nome: 'VanaSketch', logo: '', fase: 'Em breve' },
  { id: 'vana-words', nome: 'VanaWords', logo: '/images/VanaWords.png', fase: '' },
]
