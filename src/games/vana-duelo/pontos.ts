/**
 * VanaDuelo — quando é que um jogo vale pontos e o que se diz a cada jogador.
 *
 * Quem decide os pontos é o hub, que volta a jogar o registo. Aqui só se diz «até», com os valores
 * que ele mandou da última vez.
 */
import { HOST_DEVICE } from '../../shared/device'
import type { ConfigDuelo, ContaHub, RespostaJogo } from '../../shared/duelo'
import { MIN_JOGADORES, participacao, type RegistoJogo } from './regras'

/** A conta com que um jogador entrou. */
export interface ContaDoJogador {
  /** Id da ligação. Nunca vai para os outros ecrãs. */
  id: string
  nucleo: string
  ganhaPontos: boolean
  motivoTexto: string | null
  /** O que falta para ganhar é só a investidura. */
  porInvestir: boolean
  /** Desligada no hub, ou removida, depois de entrar: no jogo seguinte já não conta. */
  desligada?: true
}

/** «30 XP e 15 Gold», «30 XP»; null se não der nada. */
export function premio(xp: number, gold: number): string | null {
  return [xp > 0 && `${xp} XP`, gold > 0 && `${gold} Gold`].filter(Boolean).join(' e ') || null
}
const vitoria = (c: ConfigDuelo) => premio(c.vitoria_xp, c.vitoria_gold)

/** O próximo jogo vale pontos? `contas`: quantos dos que vão jogar têm a conta ligada. */
export function valePontos(config: ConfigDuelo | null | undefined, contas: number): { vale: boolean; texto: string } {
  if (!config) return { vale: false, texto: `Jogo a brincar: falta perguntar ao hub se dá pontos. Liga o ${HOST_DEVICE} do anfitrião à internet.` }
  if (!config.ligado) return { vale: false, texto: 'Jogo a brincar: o VanaDuelo ainda não dá pontos.' }
  if (contas < MIN_JOGADORES) return { vale: false, texto: `Jogo a brincar: para valer pontos ${contas === 1 ? 'falta mais uma conta ligada' : `são precisas ${MIN_JOGADORES} contas ligadas`}.` }
  const p = vitoria(config)
  return { vale: true, texto: `Este jogo vale pontos${p ? `: até ${p} para quem ganhar` : ''}. Cada pessoa pode ganhar em ${config.max_por_dia} ${config.max_por_dia === 1 ? 'jogo' : 'jogos'} por dia, e o mesmo adversário só conta uma vez.` }
}

/** A conta do hub tal como fica no jogador. */
export const contaDoJogador = (c: Pick<ContaHub, 'id' | 'nucleo' | 'ganhaPontos' | 'motivo' | 'motivoTexto'>): ContaDoJogador => ({
  id: c.id, nucleo: c.nucleo.nome, ganhaPontos: c.ganhaPontos, motivoTexto: c.motivoTexto, porInvestir: c.motivo === 'nao_investido',
})

export interface Premio {
  tom: 'bom' | 'neutro'
  texto: string
}

/**
 * O que dizer no fim a um jogador. `conta` é a que ele usou neste jogo (null = jogou sem conta) e
 * `resposta` é a do hub, se já chegou.
 */
export function textoPremio({ jogo, eu, conta, config, resposta }: {
  jogo: RegistoJogo; eu: string; conta: ContaDoJogador | null; config: ConfigDuelo; resposta?: RespostaJogo
}): Premio | null {
  const { resultado } = jogo
  if (!resultado) return null
  const neutro = (texto: string): Premio => ({ tom: 'neutro', texto })
  if (!conta) {
    const p = vitoria(config)
    return neutro(p ? `Este jogo valia até ${p}. Com a tua conta do clube, o próximo também conta para ti.` : 'Com a tua conta do clube, o próximo jogo também conta para ti.')
  }
  if (resposta && 'recusado' in resposta) return neutro(`O hub não aceitou este jogo. ${resposta.recusado}`)
  const minha = resposta?.contas.find((c) => c.conta === conta.id)
  if (minha) {
    const p = premio(minha.xp, minha.gold)
    if (p) return { tom: 'bom', texto: `O hub confirmou: ${p}. Já vão a caminho do teu clube.` }
    return neutro(minha.motivoTexto ? `Desta vez não há pontos. ${minha.motivoTexto}` : 'O hub já recebeu este jogo.')
  }
  if (resultado.motivo === 'anulado') return neutro('Um jogo anulado não dá pontos.')

  const ganhei = resultado.vencedor === eu
  const { esteve, respondeu } = participacao(jogo)[eu] ?? { esteve: 0, respondeu: 0 }
  const p = ganhei ? vitoria(config) : premio(config.participacao_xp, config.participacao_gold)
  if (!conta.ganhaPontos && conta.motivoTexto && !conta.porInvestir) return neutro(conta.motivoTexto)
  if (!ganhei && (esteve === 0 || respondeu * 2 < esteve)) return neutro('Desta vez não há pontos: é preciso começar a responder a pelo menos metade das provas.')
  if (!p) return neutro('Desta vez não há pontos.')
  // «Ganhaste!» já é o título do ecrã.
  if (!conta.ganhaPontos) return neutro(`Se já fosses investido, podias levar ${p}${ganhei ? '' : ' só por participares'}.`)
  return { tom: 'bom', texto: `Até ${p}${ganhei ? '' : ' por teres participado'}. O hub confirma quando houver internet.` }
}
