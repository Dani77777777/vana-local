/** Módulos de jogo disponíveis no servidor. Um jogo novo entra aqui (e em registry.ui.tsx). */
import type { GameServerModule } from '../shared/types'
import type { GameId } from '../shared/constants'
import { vanaQuestServer } from './vana-quest/server'
import { vanaCampServer } from './vana-camp/server'
import { vanaEspadaServer } from './vana-espada/server'
import { vanaWordsServer } from './vana-words/server'
import { vanaDueloServer } from './vana-duelo/server'

export const SERVER_MODULES: Partial<Record<GameId, GameServerModule<any>>> = {
  'vana-quest': vanaQuestServer,
  'vana-camp': vanaCampServer,
  'vana-espada': vanaEspadaServer,
  'vana-words': vanaWordsServer,
  'vana-duelo': vanaDueloServer,
}
