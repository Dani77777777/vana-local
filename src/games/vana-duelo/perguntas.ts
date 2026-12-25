/**
 * VanaDuelo — o que cada prova mostra. Aqui os dados da prova (que trazem a resposta) passam ao que
 * os ecrãs podem receber: no morse, nos nós e nos livros a resposta certa nunca sai do servidor
 * antes do fim da prova.
 */
import { BIBLE_BOOKS } from '../../shared/utils/bible-books'
import { NOS } from './nos'
import type { DadosProva, TipoProva, ValorProva } from './regras'

export const NOME_PROVA: Record<TipoProva, string> = {
  bussola: 'Bússola',
  morse: 'Morse',
  nos: 'Nós',
  livros: 'Livros da Bíblia',
  pegadas: 'Pegadas',
}
/** O que se faz, numa frase (na contagem antes da prova). */
export const COMO_SE_JOGA: Record<TipoProva, string> = {
  bussola: 'Roda a agulha até à direção pedida e confirma.',
  morse: 'Descobre a palavra. Só tens uma tentativa.',
  nos: 'Toca nos passos pela ordem certa.',
  livros: 'Toca nos livros pela ordem da Bíblia.',
  pegadas: 'Decora o caminho e repete-o.',
}

/** As 16 direções, a começar no norte e no sentido dos ponteiros do relógio. */
export const DIRECOES: { nome: string; sigla: string }[] = [
  { nome: 'norte', sigla: 'N' }, { nome: 'nor-nordeste', sigla: 'NNE' }, { nome: 'nordeste', sigla: 'NE' }, { nome: 'lés-nordeste', sigla: 'ENE' },
  { nome: 'este', sigla: 'E' }, { nome: 'lés-sudeste', sigla: 'ESE' }, { nome: 'sudeste', sigla: 'SE' }, { nome: 'su-sudeste', sigla: 'SSE' },
  { nome: 'sul', sigla: 'S' }, { nome: 'su-sudoeste', sigla: 'SSO' }, { nome: 'sudoeste', sigla: 'SO' }, { nome: 'oés-sudoeste', sigla: 'OSO' },
  { nome: 'oeste', sigla: 'O' }, { nome: 'oés-noroeste', sigla: 'ONO' }, { nome: 'noroeste', sigla: 'NO' }, { nome: 'nor-noroeste', sigla: 'NNO' },
]

// Copiado de desbravadores-abrantes/utils/vana-codigo/codecs.ts (MORSE_MAP) @ 6e4a13e — para voltar a sincronizar, comparar com esse commit.
export const MORSE_MAP: Record<string, string> = {
  A: '·−', B: '−···', C: '−·−·', D: '−··', E: '·',
  F: '··−·', G: '−−·', H: '····', I: '··', J: '·−−−',
  K: '−·−', L: '·−··', M: '−−', N: '−·', O: '−−−',
  P: '·−−·', Q: '−−·−', R: '·−·', S: '···', T: '−',
  U: '··−', V: '···−', W: '·−−', X: '−··−', Y: '−·−−',
  Z: '−−··',
}

export interface Perguntas {
  bussola: { direcao: string; sigla: string }
  /** Uma entrada por letra, em pontos e traços. */
  morse: { letras: string[]; opcoes: string[] }
  nos: { no: string; passos: string[] }
  livros: { livros: string[] }
  /** `caminho` só vai enquanto está à vista. */
  pegadas: { lado: number; total: number; caminho: number[] | null }
}

const PERGUNTAS: { [T in TipoProva]: (dados: DadosProva[T], aVista: boolean) => Perguntas[T] } = {
  bussola: (d) => ({ direcao: DIRECOES[d.ponto].nome, sigla: DIRECOES[d.ponto].sigla }),
  morse: (d) => ({ letras: [...d.opcoes[d.certa]].map((l) => MORSE_MAP[l]), opcoes: d.opcoes }),
  nos: (d) => ({ no: NOS[d.no].nome, passos: d.ordem.map((i) => NOS[d.no].passos[i]) }),
  livros: (d) => ({ livros: d.livros.map((id) => BIBLE_BOOKS[id - 1].name) }),
  pegadas: (d, aVista) => ({ lado: d.lado, total: d.caminho.length, caminho: aVista ? d.caminho : null }),
}

/** O que vai para os ecrãs. `aVista`: as pegadas ainda se podem ver. */
export const pergunta = <T extends TipoProva>(tipo: T, dados: DadosProva[T], aVista: boolean): Perguntas[T] => PERGUNTAS[tipo](dados, aVista)

/** Cada prova como união, para os ecrãs escolherem pelo tipo. */
export type PerguntaDe = { [T in TipoProva]: { tipo: T; pergunta: Perguntas[T]; solucao: ValorProva[T] | null } }[TipoProva]
