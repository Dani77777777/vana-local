import type { ComponentType } from 'react'
import type { GameId } from '../shared/constants'
import type { ContentKind } from '../shared/types'

/**
 * Parte de INTERFACE de um módulo de jogo (ecrãs React). Os ecrãs leem o estado da
 * sala com useRoom()/useRoomView() — o RoomProvider já está ligado quando são montados.
 */
export interface GameUiModule {
  id: GameId
  nome: string
  logo: string
  contentKind: ContentKind | null
  /** Ecrã do projetor (janela da app no PC). */
  Presentation: ComponentType
  /** Comando do anfitrião (telemóvel ou janela no PC). */
  Control: ComponentType
  /** Telemóvel do jogador: entrada (nome) + jogo. */
  Player: ComponentType<{ pin: string }>
  /** Editor do conteúdo da comunidade deste jogo. */
  ContentEditor?: ComponentType
}
