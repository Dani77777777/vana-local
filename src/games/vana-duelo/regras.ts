/**
 * VanaDuelo — as regras do jogo, em funções puras e SEM IMPORTS.
 *
 * O hub vai usar uma cópia deste ficheiro para voltar a jogar cada jogo: o que está aqui tem de dar
 * o mesmo resultado em qualquer lado. Por isso não há Date, Math.random, Intl, normalize nem \p{…}
 * (o Node do Android não tem ICU). Qualquer mudança que altere uma prova ou uma pontuação — uma
 * palavra nova no morse, por exemplo — obriga a subir VERSAO_REGRAS.
 *
 * Juntar uma prova: um bloco em PROVAS, a pergunta em perguntas.ts e um ecrã em ui/provas/.
 */
export const VERSAO_REGRAS = 1

export const MIN_JOGADORES = 2
export const MAX_JOGADORES = 8
export const PONTOS_PARA_GANHAR = 5
export const MAX_PROVAS = 15
export const MAX_DESEMPATES = 5
/** Um jogo que acaba por saídas com menos provas do que isto é anulado. */
export const MIN_PROVAS = 3
/** Um erro nas provas que não são de escolha bloqueia este tempo. */
export const BLOQUEIO_MS = 2000
/** Até esta prova (exclusive), as provas são mais fáceis. */
const PROVAS_FACEIS = 5

// ── Sorteio ───────────────────────────────────────────────────────────

/** Número entre 0 e 1 (exclusive), sempre a mesma sequência para a mesma semente. */
export type Sorteio = () => number

/** cyrb128 (semente → 128 bits) + sfc32: só contas de 32 bits, iguais em todos os motores. */
export function sorteio(semente: string): Sorteio {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762
  for (let i = 0; i < semente.length; i++) {
    const k = semente.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  let a = h1 ^ h2 ^ h3 ^ h4, b = h2 ^ h1, c = h3 ^ h1, d = h4 ^ h1
  return () => {
    const t = (((a + b) | 0) + d) | 0
    d = (d + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + t) | 0
    return (t >>> 0) / 4294967296
  }
}

const inteiro = (r: Sorteio, n: number) => Math.floor(r() * n)

function baralhar<T>(r: Sorteio, lista: readonly T[]): T[] {
  const x = [...lista]
  for (let i = x.length - 1; i > 0; i--) {
    const j = inteiro(r, i + 1)
    ;[x[i], x[j]] = [x[j], x[i]]
  }
  return x
}

/** Baralha sem nunca deixar a lista como estava (a prova não pode aparecer já resolvida). */
function desarrumar<T>(r: Sorteio, lista: readonly T[]): T[] {
  const x = baralhar(r, lista)
  return x.some((v, i) => v !== lista[i]) ? x : [...x.slice(1), x[0]]
}

/** O elemento n.º `vez` da lista baralhada para este jogo: só se repete depois de saírem todos. */
const daVez = <T>(jogo: string, nome: string, lista: readonly T[], vez: number): T =>
  baralhar(sorteio(`${jogo}|${nome}`), lista)[vez % lista.length]

// ── Provas ────────────────────────────────────────────────────────────

export type TipoProva = 'bussola' | 'morse' | 'nos' | 'livros' | 'pegadas'
export type Nivel = 1 | 2

/** `ponto`: 0 = norte, 4 = este, 8 = sul, 12 = oeste (16 pontos, de 22,5 em 22,5 graus). */
export interface DadosBussola { ponto: number; direcoes: 8 | 16 }
export interface DadosMorse { opcoes: string[]; certa: number }
/** `ordem[i]` = que passo (0 a 3) aparece na posição i. */
export interface DadosNos { no: number; ordem: number[] }
/** Números dos livros (1 a 66, a ordem da Bíblia), como aparecem no ecrã. */
export interface DadosLivros { livros: number[] }
/** Casas da grelha, numeradas da esquerda para a direita e de cima para baixo. */
export interface DadosPegadas { lado: number; caminho: number[] }

export interface DadosProva {
  bussola: DadosBussola
  morse: DadosMorse
  nos: DadosNos
  livros: DadosLivros
  pegadas: DadosPegadas
}
/** Bússola: graus. Morse: a opção. Nós e livros: posições do ecrã por ordem. Pegadas: casas por ordem. */
export interface ValorProva {
  bussola: number
  morse: number
  nos: number[]
  livros: number[]
  pegadas: number[]
}

interface RegraProva<D, V> {
  duracaoMs: number
  /** Só se responde depois disto (as pegadas ficam à vista). Conta para a duração. */
  esperaMs: number
  /** Prova de escolha: quem erra fica fora. Nas outras, bloqueia e tenta outra vez. */
  escolha: boolean
  gerar(r: Sorteio, nivel: Nivel, jogo: string, vez: number): D
  /** Confirma o formato do que o telemóvel mandou; null = resposta inválida. */
  ler(valor: unknown, dados: D): V | null
  certa(dados: D, valor: V): boolean
  solucao(dados: D): V
}

/** Lista de `n` inteiros diferentes, de 0 a `max` - 1. */
function lerLista(valor: unknown, n: number, max: number): number[] | null {
  if (!Array.isArray(valor) || valor.length !== n || new Set(valor).size !== n) return null
  return valor.every((x) => Number.isInteger(x) && x >= 0 && x < max) ? [...valor] : null
}
const iguais = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** Tolerância da bússola, em graus para cada lado. */
export const TOLERANCIA: Record<8 | 16, number> = { 8: 15, 16: 8 }

/** Sem acentos: o morse não os distingue. */
export const PALAVRAS_MORSE = [
  'SOL', 'MAR', 'RIO', 'LUA', 'PAZ', 'LUZ', 'MEL', 'SAL',
  'FOGO', 'LAGO', 'CABO', 'MAPA', 'VALE', 'LOBO', 'URSO', 'ROTA', 'AMOR', 'VIDA', 'REDE', 'ARCA', 'MATO', 'GALO',
  'TENDA', 'TRIBO', 'CORDA', 'PEDRA', 'FOLHA', 'NOITE', 'CAMPO', 'MONTE', 'PONTE', 'AMIGO', 'SALMO', 'JESUS', 'PEDRO', 'DAVID',
] as const

/** Quantos nós há em nos.ts (os textos não são precisos para validar). */
export const TOTAL_NOS = 5
const PASSOS_POR_NO = 4

/** Quantas letras têm iguais no mesmo sítio. */
const parecenca = (a: string, b: string) => [...a].filter((l, i) => l === b[i]).length

/** Um caminho de casas vizinhas (sem diagonais) que nunca passa duas vezes na mesma. */
function caminho(r: Sorteio, lado: number, passos: number): number[] {
  for (;;) {
    const c = [inteiro(r, lado * lado)]
    while (c.length < passos) {
      const x = c[c.length - 1] % lado
      const y = Math.floor(c[c.length - 1] / lado)
      const livres = [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]
        .filter(([a, b]) => a >= 0 && a < lado && b >= 0 && b < lado)
        .map(([a, b]) => b * lado + a)
        .filter((casa) => !c.includes(casa))
      if (livres.length === 0) break // ficou encurralado: começa outra vez
      c.push(livres[inteiro(r, livres.length)])
    }
    if (c.length === passos) return c
  }
}

export const PROVAS: { [T in TipoProva]: RegraProva<DadosProva[T], ValorProva[T]> } = {
  bussola: {
    duracaoMs: 10_000,
    esperaMs: 0,
    escolha: false,
    // O norte nunca sai: é o único que está marcado.
    gerar: (_r, nivel, jogo, vez) => (nivel === 1
      ? { ponto: daVez(jogo, 'bussola-1', [2, 4, 6, 8, 10, 12, 14], vez), direcoes: 8 }
      : { ponto: daVez(jogo, 'bussola-2', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], vez), direcoes: 16 }),
    ler: (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 360 ? Math.round(v * 10) / 10 : null),
    certa: (d, v) => {
      const desvio = Math.abs(v - d.ponto * 22.5) % 360
      return Math.min(desvio, 360 - desvio) <= TOLERANCIA[d.direcoes]
    },
    solucao: (d) => d.ponto * 22.5,
  },
  morse: {
    duracaoMs: 15_000,
    esperaMs: 0,
    escolha: true,
    gerar: (r, nivel, jogo, vez) => {
      const palavra = daVez(jogo, `morse-${nivel}`, PALAVRAS_MORSE.filter((p) => (nivel === 1 ? p.length <= 4 : p.length >= 4)), vez)
      // As erradas saem das 6 mais parecidas do mesmo tamanho (a ordem da lista desempata).
      const parecidas = PALAVRAS_MORSE
        .map((p, i) => ({ p, i, igual: parecenca(p, palavra) }))
        .filter((x) => x.p !== palavra && x.p.length === palavra.length)
        .sort((a, b) => b.igual - a.igual || a.i - b.i)
        .slice(0, 6)
        .map((x) => x.p)
      const opcoes = baralhar<string>(r, [palavra, ...baralhar(r, parecidas).slice(0, 3)])
      return { opcoes, certa: opcoes.indexOf(palavra) }
    },
    ler: (v, d) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < d.opcoes.length ? (v as number) : null),
    certa: (d, v) => v === d.certa,
    solucao: (d) => d.certa,
  },
  nos: {
    duracaoMs: 20_000,
    esperaMs: 0,
    escolha: false,
    gerar: (r, _nivel, jogo, vez) => ({
      no: daVez(jogo, 'nos', Array.from({ length: TOTAL_NOS }, (_, i) => i), vez),
      ordem: desarrumar(r, Array.from({ length: PASSOS_POR_NO }, (_, i) => i)),
    }),
    ler: (v, d) => lerLista(v, d.ordem.length, d.ordem.length),
    certa: (d, v) => v.every((posicao, passo) => d.ordem[posicao] === passo),
    solucao: (d) => d.ordem.map((_, passo) => d.ordem.indexOf(passo)),
  },
  livros: {
    duracaoMs: 20_000,
    esperaMs: 0,
    escolha: false,
    gerar: (r, nivel) => {
      let ordenados: number[]
      if (nivel === 1) {
        // Um livro de cada quarto da Bíblia, com pelo menos 3 livros pelo meio.
        ordenados = [[1, 14], [18, 31], [35, 48], [52, 66]].map(([de, ate]) => de + inteiro(r, ate - de + 1))
      } else {
        // Quatro livros dentro de 12 seguidos.
        const de = 1 + inteiro(r, 55)
        ordenados = baralhar(r, Array.from({ length: 12 }, (_, i) => de + i)).slice(0, 4).sort((a, b) => a - b)
      }
      return { livros: desarrumar(r, ordenados) }
    },
    ler: (v, d) => lerLista(v, d.livros.length, d.livros.length),
    certa: (d, v) => v.every((posicao, i) => i === 0 || d.livros[posicao] > d.livros[v[i - 1]]),
    solucao: (d) => d.livros.map((_, i) => i).sort((a, b) => d.livros[a] - d.livros[b]),
  },
  pegadas: {
    duracaoMs: 18_000,
    esperaMs: 3000,
    escolha: false,
    gerar: (r, nivel) => (nivel === 1 ? { lado: 4, caminho: caminho(r, 4, 5) } : { lado: 5, caminho: caminho(r, 5, 7) }),
    ler: (v, d) => lerLista(v, d.caminho.length, d.lado * d.lado),
    certa: (d, v) => iguais(d.caminho, v),
    solucao: (d) => [...d.caminho],
  },
}
export const TIPOS = Object.keys(PROVAS) as TipoProva[]

/** A mesma regra, sem o tipo certo dos dados (para quem trata todas as provas por igual). */
export const regra = (tipo: TipoProva) => PROVAS[tipo] as RegraProva<unknown, unknown>

/**
 * O tipo da prova n.º `indice` (a contar de 0). Saem todos antes de algum se repetir, e o último de
 * um grupo nunca é igual ao primeiro do seguinte.
 */
export function tipoDaProva(jogo: string, indice: number): TipoProva {
  const grupo = (n: number) => baralhar(sorteio(`${jogo}|tipos|${n}`), TIPOS)
  const n = Math.floor(indice / TIPOS.length)
  const tipos = grupo(n)
  // Trocar os dois primeiros nunca mexe no último, por isso basta olhar para o grupo anterior.
  if (n > 0 && grupo(n - 1)[TIPOS.length - 1] === tipos[0]) [tipos[0], tipos[1]] = [tipos[1], tipos[0]]
  return tipos[indice % TIPOS.length]
}

export const sementeDaProva = (jogo: string, indice: number) => `${jogo}#${indice}`

/** Gera a prova a partir da semente dela ("<semente do jogo>#<número>"). */
export function gerarProva<T extends TipoProva>(tipo: T, semente: string, nivel: Nivel): DadosProva[T] {
  const corte = semente.lastIndexOf('#')
  const vez = Math.floor(Number(semente.slice(corte + 1)) / TIPOS.length)
  return PROVAS[tipo].gerar(sorteio(semente), nivel, semente.slice(0, corte), vez) as DadosProva[T]
}

// ── Registo do jogo ───────────────────────────────────────────────────

export interface Resposta {
  jogador: string
  /** Desde o início da prova, no relógio do servidor local. */
  ms: number
  valor: unknown
  certa: boolean
}

export interface RegistoProva {
  tipo: TipoProva
  semente: string
  nivel: Nivel
  desempate: boolean
  /** Quem entrou nesta prova. */
  jogadores: string[]
  /** Hora de início (ms desde 1970), no relógio do servidor local. */
  inicio: number
  /** Por ordem de chegada ao servidor. */
  respostas: Resposta[]
  /**
   * Quem começou a responder (o primeiro toque), mesmo que não tenha chegado a confirmar: a prova
   * acaba quando os lugares ficam ocupados, e quem é mais lento não pode parecer que não jogou.
   */
  mexeram: string[]
  /** Quanto durou; null = ainda a decorrer. */
  fim: number | null
  /** Interrompida (a app fechou, ou o jogo acabou a meio): não conta. */
  anulada?: true
}

export interface Saida {
  jogador: string
  /** Quantas provas já tinham começado quando saiu. */
  provas: number
  em: number
}

export interface RegistoJogo {
  versaoRegras: number
  /** Cada jogo tem o seu id; a desforra é outro jogo. */
  id: string
  semente: string
  inicio: number
  fim: number | null
  jogadores: string[]
  provas: RegistoProva[]
  saidas: Saida[]
  /** O anfitrião terminou-o a meio. */
  terminado?: true
  resultado: Resultado | null
}

export interface Resultado {
  /** null = empate ou jogo anulado. */
  vencedor: string | null
  motivo: 'pontos' | 'desempate' | 'saidas' | 'empate' | 'anulado'
}

type Partida = Pick<RegistoJogo, 'jogadores' | 'provas' | 'saidas' | 'terminado'>

/** Quem acertou, por ordem de chegada. */
export function acertaram(prova: RegistoProva): string[] {
  return prova.respostas.filter((r) => r.certa).map((r) => r.jogador)
}

/** Os pontos por lugar numa prova. Num desempate ninguém ganha pontos: ganha o jogo. */
export function pontosPorLugar(prova: Pick<RegistoProva, 'jogadores' | 'desempate'>): number[] {
  if (prova.desempate) return [0]
  return prova.jogadores.length > 2 ? [2, 1] : [1]
}

export function pontuacao(partida: Pick<RegistoJogo, 'jogadores' | 'provas'>): Record<string, number> {
  const pontos: Record<string, number> = {}
  for (const j of partida.jogadores) pontos[j] = 0
  for (const p of partida.provas) {
    if (p.anulada || p.fim === null) continue
    const lugares = pontosPorLugar(p)
    acertaram(p).slice(0, lugares.length).forEach((j, i) => { pontos[j] += lugares[i] })
  }
  return pontos
}

/** Em quantas provas cada um esteve, e a quantas respondeu ou começou a responder. As anuladas não contam. */
export function participacao(partida: Pick<RegistoJogo, 'jogadores' | 'provas'>): Record<string, { esteve: number; respondeu: number }> {
  const conta: Record<string, { esteve: number; respondeu: number }> = {}
  for (const j of partida.jogadores) conta[j] = { esteve: 0, respondeu: 0 }
  for (const p of partida.provas) {
    if (p.anulada || p.fim === null) continue
    for (const j of p.jogadores) {
      conta[j].esteve++
      if (p.mexeram.includes(j) || p.respostas.some((r) => r.jogador === j)) conta[j].respondeu++
    }
  }
  return conta
}

/** Pode responder agora? Devolve o motivo, se não puder. */
export function recusa(prova: RegistoProva, jogador: string, ms: number): string | null {
  const regras = PROVAS[prova.tipo]
  if (!prova.jogadores.includes(jogador)) return 'Não estás nesta prova.'
  if (prova.fim !== null || ms >= regras.duracaoMs || lugaresOcupados(prova)) return 'A prova já acabou.'
  if (ms < regras.esperaMs) return 'Espera que o caminho desapareça.'
  const minhas = prova.respostas.filter((r) => r.jogador === jogador)
  if (minhas.some((r) => r.certa)) return 'Já acertaste.'
  if (minhas.length === 0) return null
  if (regras.escolha) return 'Erraste: ficas fora desta prova.'
  return ms - minhas[minhas.length - 1].ms < BLOQUEIO_MS ? 'Espera um momento e tenta outra vez.' : null
}

const lugaresOcupados = (prova: RegistoProva) => acertaram(prova).length >= pontosPorLugar(prova).length

/** A prova acaba com os lugares ocupados, sem ninguém que ainda possa acertar, ou com o tempo. */
export function provaAcabou(prova: RegistoProva, ms: number, sairam: readonly string[]): boolean {
  if (ms >= PROVAS[prova.tipo].duracaoMs || lugaresOcupados(prova)) return true
  return prova.jogadores.every((j) => sairam.includes(j) || prova.respostas.some((r) => r.jogador === j && (r.certa || PROVAS[prova.tipo].escolha)))
}

export type Avaliacao =
  | { acabou: false; proxima: { jogadores: string[]; desempate: boolean; nivel: Nivel } }
  | { acabou: true; resultado: Resultado }

/** Como está o jogo depois das provas concluídas: quem joga a próxima, ou como acabou. */
export function avaliar(partida: Partida): Avaliacao {
  const fim = (motivo: Resultado['motivo'], vencedor: string | null = null): Avaliacao => ({ acabou: true, resultado: { vencedor, motivo } })
  if (partida.terminado) return fim('anulado')

  const ativos = partida.jogadores.filter((j) => !partida.saidas.some((s) => s.jogador === j))
  const feitas = partida.provas.filter((p) => !p.anulada && p.fim !== null)
  if (ativos.length < 2) return ativos.length === 1 && feitas.length >= MIN_PROVAS ? fim('saidas', ativos[0]) : fim('anulado')

  const normais = feitas.filter((p) => !p.desempate).length
  const nivel: Nivel = normais < PROVAS_FACEIS ? 1 : 2
  const pontos = pontuacao(partida)
  const maximo = Math.max(...ativos.map((j) => pontos[j]))
  if (maximo < PONTOS_PARA_GANHAR && normais < MAX_PROVAS) return { acabou: false, proxima: { jogadores: ativos, desempate: false, nivel } }

  const topo = ativos.filter((j) => pontos[j] === maximo)
  const desempates = feitas.filter((p) => p.desempate)
  if (topo.length === 1) return fim(desempates.length > 0 ? 'desempate' : 'pontos', topo[0])
  const ganhou = desempates.length > 0 ? acertaram(desempates[desempates.length - 1])[0] : undefined
  if (ganhou !== undefined && topo.includes(ganhou)) return fim('desempate', ganhou)
  if (desempates.length >= MAX_DESEMPATES) return fim('empate')
  return { acabou: false, proxima: { jogadores: topo, desempate: true, nivel: 2 } }
}

// ── Voltar a jogar ────────────────────────────────────────────────────

/**
 * Volta a jogar um registo completo, do princípio ao fim. Só confia nas sementes e nas respostas:
 * gera as provas outra vez, confirma cada resposta e recalcula o fim.
 */
export function rejogar(jogo: RegistoJogo): { ok: true; resultado: Resultado; pontos: Record<string, number> } | { ok: false; motivo: string } {
  const nao = (motivo: string) => ({ ok: false as const, motivo })
  if (jogo.versaoRegras !== VERSAO_REGRAS) return nao('Versão das regras desconhecida.')
  const { jogadores, provas, saidas } = jogo
  if (jogadores.length < MIN_JOGADORES || jogadores.length > MAX_JOGADORES || new Set(jogadores).size !== jogadores.length) return nao('Jogadores inválidos.')
  if (new Set(saidas.map((s) => s.jogador)).size !== saidas.length
    || saidas.some((s) => !jogadores.includes(s.jogador) || !Number.isInteger(s.provas) || s.provas < 0 || s.provas > provas.length)) return nao('Saídas inválidas.')

  let anterior = jogo.inicio
  for (let i = 0; i < provas.length; i++) {
    const p = provas[i]
    const erro = (m: string) => nao(`Prova ${i + 1}: ${m}`)
    const antes = avaliar({ jogadores, provas: provas.slice(0, i), saidas: saidas.filter((s) => s.provas <= i) })
    if (antes.acabou) return erro('o jogo já tinha acabado.')
    const { proxima } = antes
    if (p.tipo !== tipoDaProva(jogo.semente, i) || p.semente !== sementeDaProva(jogo.semente, i) || p.nivel !== proxima.nivel || p.desempate !== proxima.desempate) return erro('não é a prova que devia sair.')
    if (new Set(p.mexeram).size !== p.mexeram.length || p.mexeram.some((j) => !p.jogadores.includes(j))) return erro('começou a responder alguém que não estava na prova.')
    if (p.jogadores.length !== proxima.jogadores.length || p.jogadores.some((j, k) => j !== proxima.jogadores[k])) return erro('os jogadores não batem certo.')
    if (!(p.inicio >= anterior) || p.fim === null || !(p.fim >= 0)) return erro('os tempos não batem certo.')
    anterior = p.inicio + p.fim

    const regras = regra(p.tipo)
    const dados = gerarProva(p.tipo, p.semente, p.nivel)
    const decorrer: RegistoProva = { ...p, fim: null, respostas: [] }
    for (const r of p.respostas) {
      const ultima = decorrer.respostas[decorrer.respostas.length - 1]
      if (!Number.isInteger(r.ms) || r.ms < (ultima?.ms ?? 0) || r.ms > p.fim) return erro('os tempos das respostas não batem certo.')
      if (recusa(decorrer, r.jogador, r.ms)) return erro('há uma resposta que não podia ter sido aceite.')
      const valor = regras.ler(r.valor, dados)
      if (valor === null || regras.certa(dados, valor) !== r.certa) return erro('há uma resposta mal corrigida.')
      decorrer.respostas = [...decorrer.respostas, r]
    }
    if (!p.anulada && !provaAcabou(decorrer, p.fim, saidas.filter((s) => s.provas <= i + 1).map((s) => s.jogador))) return erro('acabou antes do tempo.')
  }

  const depois = avaliar(jogo)
  if (!depois.acabou) return nao('O jogo não chegou ao fim.')
  if (jogo.fim === null || !(jogo.fim >= anterior)) return nao('A hora do fim não bate certo.')
  if (!jogo.resultado || jogo.resultado.vencedor !== depois.resultado.vencedor || jogo.resultado.motivo !== depois.resultado.motivo) return nao('O resultado não bate certo.')
  return { ok: true, resultado: depois.resultado, pontos: pontuacao(jogo) }
}
