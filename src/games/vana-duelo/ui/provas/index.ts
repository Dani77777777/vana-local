/** Os ecrãs de cada prova. Uma prova nova entra aqui, em regras.ts e em perguntas.ts. */
import type { ComponentType } from 'react'
import type { TipoProva } from '../../regras'
import type { EcraProva } from './tipos'
import { bussola } from './bussola'
import { morse } from './morse'
import { nos } from './nos'
import { livros } from './livros'
import { pegadas } from './pegadas'

const ECRAS: { [T in TipoProva]: EcraProva<T> } = { bussola, morse, nos, livros, pegadas }

/** O ecrã de uma prova, sem o tipo certo dos dados (a pergunta e o ecrã vêm sempre do mesmo tipo). */
export const ecra = (tipo: TipoProva) => ECRAS[tipo] as unknown as {
  Jogador: ComponentType<{ pergunta: unknown; parado: boolean; tentativa: number; enviar(valor: unknown): void }>
  Mostra: ComponentType<{ pergunta: unknown; solucao: unknown; grande: boolean }>
}
