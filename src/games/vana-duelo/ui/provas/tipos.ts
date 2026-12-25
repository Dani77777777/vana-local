import type { ComponentType } from 'react'
import type { Perguntas } from '../../perguntas'
import type { TipoProva, ValorProva } from '../../regras'

/** O que se faz no telemóvel. */
export interface PropsJogador<T extends TipoProva> {
  pergunta: Perguntas[T]
  /** Não se pode mexer (bloqueado por um erro, a enviar, já acertou…). */
  parado: boolean
  /** Muda a cada erro: as provas de ordem recomeçam do zero. */
  tentativa: number
  enviar(valor: ValorProva[T]): void
}

/** O que se mostra no projetor e, no fim da prova, também nos telemóveis. */
export interface PropsMostra<T extends TipoProva> {
  pergunta: Perguntas[T]
  /** null enquanto a prova decorre. */
  solucao: ValorProva[T] | null
  grande: boolean
}

export interface EcraProva<T extends TipoProva> {
  Jogador: ComponentType<PropsJogador<T>>
  Mostra: ComponentType<PropsMostra<T>>
}
