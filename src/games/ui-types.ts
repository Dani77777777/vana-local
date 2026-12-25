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
  /** O anfitrião a jogar no próprio aparelho (só os jogos em que isso faz sentido): o ecrã do jogador com um menu de anfitrião. */
  HostPlayer?: ComponentType<{ pin: string; roomId: string; onShowRoom: () => void; onClose: () => void }>
  /** Editor do conteúdo da comunidade deste jogo. */
  ContentEditor?: ComponentType
}
