/**
 * VanaDuelo — lógica do jogo no servidor local. Só existe nesta app (não há versão no site).
 *
 * As provas, as pontuações e o fim do jogo estão em regras.ts, em funções puras; aqui ficam a sala,
 * o relógio e as ligações. O jogo avança sozinho:
 *
 *   contagem (3 s) → prova → resultado (3 s) → contagem → … → fim
 *
 * e pára em «espera» (falta gente) ou em «pausa» (pedida pelo anfitrião), sempre entre provas.
 */
import type { ConfigDuelo, ContaHub, HubNaSala, RespostaJogo } from '../../shared/duelo'
import type { Actor, FinishedDuel, GameServerModule, HandlerResult, ResultBatch, RoomContext, Viewer } from '../../shared/types'
import { NOME_PROVA, pergunta, type PerguntaDe } from './perguntas'
import { contaDoJogador, textoPremio, valePontos, type ContaDoJogador, type Premio } from './pontos'
import {
  MAX_JOGADORES, MIN_JOGADORES, PROVAS, VERSAO_REGRAS, BLOQUEIO_MS,
  acertaram, avaliar, gerarProva, pontosPorLugar, pontuacao, provaAcabou, recusa, regra, sementeDaProva, tipoDaProva,
  type RegistoJogo, type RegistoProva, type Resultado, type TipoProva,
} from './regras'

export const CONTAGEM_MS = 3000
export const RESULTADO_MS = 3000
/** Quem fica sem ligação este tempo conta como saída. */
export const SAIDA_MS = 60_000

// ── Estado ────────────────────────────────────────────────────────────

export interface VDJogador {
  id: string
  nome: string
  player_key: string
  /** Desde quando está sem ligação; null = ligado. */
  caiu: number | null
  /** O anfitrião tirou-o: fica só o nome, para os jogos em que entrou. */
  tirado?: true
  /** A conta do clube, se entrou com ela. */
  conta?: ContaDoJogador
}

export type Fase =
  | { tipo: 'contagem'; ate: number }
  | { tipo: 'prova'; aVista: boolean }
  | { tipo: 'resultado'; ate: number }
  | { tipo: 'espera' }
  | { tipo: 'pausa'; desde: number }

export interface VDState {
  /** `status` é o que os menus da app leem para saber se o jogo acabou. */
  session: { id: string; pin: string; status: 'lobby' | 'playing' | 'finished' }
  jogadores: VDJogador[]
  fase: Fase | null
  /** O jogo a decorrer, ou o último. Traz o registo completo de cada prova. */
  jogo: RegistoJogo | null
  /** Os jogos anteriores desta sala (antes de cada desforra). */
  anteriores: RegistoJogo[]
  /** O anfitrião pediu uma pausa: entra quando acabar a prova. */
  pausaPedida: boolean
  /** A app fechou a meio: espera que voltem todos (ou que passem os 60 segundos). */
  retomar: boolean
  /** Quem já carregou em «Desforra». */
  desforra: string[]
  /** Os valores do hub (null = a app ainda não os sabe). */
  config?: ConfigDuelo | null
  /** Só os jogos que valem pontos: com que conta entrou cada jogador. Decide-se quando o jogo começa. */
  aValer?: Record<string, Record<string, ContaDoJogador>>
  /** O que o hub respondeu a cada jogo. */
  respostas?: Record<string, RespostaJogo>
}

type R = HandlerResult<VDState>
const ok = (state: VDState, extra: Record<string, unknown> = {}): R => ({ state, reply: { ok: true, ...extra } })
const erro = (state: VDState, error: string): R => ({ state, reply: { ok: false, error } })
const alvo = (payload: unknown) => (payload as { participantId?: unknown } | null)?.participantId
const comJogador = (s: VDState, id: string, patch: Partial<VDJogador>): VDState => ({ ...s, jogadores: s.jogadores.map((j) => (j.id === id ? { ...j, ...patch } : j)) })
const comStatus = (s: VDState, status: VDState['session']['status']): VDState => ({ ...s, session: { ...s.session, status } })
const presentes = (s: VDState) => s.jogadores.filter((j) => !j.tirado)
const ligados = (s: VDState) => presentes(s).filter((j) => j.caiu === null)
const contaDe = (j: VDJogador) => (j.conta && !j.conta.desligada ? j.conta : null)
/** O próximo jogo vale pontos, com quem está ligado agora? */
const proximoVale = (s: VDState) => valePontos(s.config, ligados(s).filter(contaDe).length)
const jaUsada = (s: VDState, conta: string) => presentes(s).some((j) => j.conta?.id === conta)

/** Duas contas podem ter o mesmo nome curto: a segunda mostra também o núcleo. */
function nomeLivre(s: VDState, nome: string, nucleo: string, eu?: string): string {
  const usado = (n: string) => s.jogadores.some((j) => j.id !== eu && j.nome.toLowerCase() === n.toLowerCase())
  const comNucleo = `${nome} (${nucleo.replace(/^Desbravadores d[aeo]s? /, '')})`
  let livre = usado(nome) ? comNucleo : nome
  for (let i = 2; usado(livre); i++) livre = `${comNucleo} ${i}`
  return livre
}

/** Quem ainda está a jogar (entrou neste jogo e não saiu). */
const ativos = (jogo: RegistoJogo) => jogo.jogadores.filter((id) => !jogo.saidas.some((x) => x.jogador === id))
const provaAtual = (s: VDState): RegistoProva | null => s.jogo?.provas[s.jogo.provas.length - 1] ?? null
const comProva = (s: VDState, patch: Partial<RegistoProva>): VDState => ({
  ...s,
  jogo: { ...s.jogo!, provas: s.jogo!.provas.map((p, i, todas) => (i === todas.length - 1 ? { ...p, ...patch } : p)) },
})
/** Tempo de prova. Nunca anda para trás, mesmo que o relógio do aparelho seja acertado a meio. */
const decorrido = (p: RegistoProva, nowMs: number) => Math.max(0, p.respostas[p.respostas.length - 1]?.ms ?? 0, nowMs - p.inicio)

// ── O jogo a andar ────────────────────────────────────────────────────

function acabar(s: VDState, resultado: Resultado, nowMs: number): VDState {
  // O fim nunca é antes da última prova, mesmo que o relógio do aparelho seja acertado a meio.
  const ultima = provaAtual(s)
  const fim = Math.max(nowMs, s.jogo!.inicio, ultima ? ultima.inicio + (ultima.fim ?? 0) : 0)
  return comStatus({ ...s, fase: null, pausaPedida: false, retomar: false, desforra: [], jogo: { ...s.jogo!, fim, resultado } }, 'finished')
}

/** Entre provas: acaba o jogo, faz a pausa, espera por quem falta ou conta para a próxima prova. */
function seguir(s: VDState, nowMs: number): VDState {
  const a = avaliar(s.jogo!)
  if (a.acabou) return acabar(s, a.resultado, nowMs)
  if (s.pausaPedida) return { ...s, fase: { tipo: 'pausa', desde: nowMs } }
  const on = new Set(ligados(s).map((j) => j.id))
  const faltam = s.retomar
    ? ativos(s.jogo!).some((id) => !on.has(id))
    // Quem ficasse sozinho a responder ganhava a prova sem adversário.
    : a.proxima.jogadores.filter((id) => on.has(id)).length < MIN_JOGADORES
  if (faltam) return s.fase?.tipo === 'espera' ? s : { ...s, fase: { tipo: 'espera' } }
  return { ...s, retomar: false, fase: { tipo: 'contagem', ate: nowMs + CONTAGEM_MS } }
}

function comecarProva(s: VDState, nowMs: number): VDState {
  const a = avaliar(s.jogo!)
  if (a.acabou) return acabar(s, a.resultado, nowMs)
  const { provas, semente } = s.jogo!
  const anterior = provas[provas.length - 1]
  const tipo = tipoDaProva(semente, provas.length)
  const prova: RegistoProva = {
    tipo,
    semente: sementeDaProva(semente, provas.length),
    nivel: a.proxima.nivel,
    desempate: a.proxima.desempate,
    jogadores: a.proxima.jogadores,
    inicio: anterior ? Math.max(nowMs, anterior.inicio + (anterior.fim ?? 0)) : Math.max(nowMs, s.jogo!.inicio),
    respostas: [],
    mexeram: [],
    fim: null,
  }
  return { ...s, fase: { tipo: 'prova', aVista: PROVAS[tipo].esperaMs > 0 }, jogo: { ...s.jogo!, provas: [...provas, prova] } }
}

const fecharProva = (s: VDState, ms: number, nowMs: number): VDState => ({ ...comProva(s, { fim: ms }), fase: { tipo: 'resultado', ate: nowMs + RESULTADO_MS } })

/** A prova em curso deixa de contar (a app fechou, ou o jogo acabou a meio dela). */
function anularProva(s: VDState): VDState {
  const p = provaAtual(s)
  if (!p || p.fim !== null) return s
  return comProva(s, { fim: p.respostas[p.respostas.length - 1]?.ms ?? 0, anulada: true })
}

/**
 * Saídas de vez (60 s sem ligação, ou tirado pelo anfitrião). Os que saem ao mesmo tempo entram
 * juntos: se fossem um a um, o último da lista ganhava o jogo sem lá estar.
 */
function sair(s: VDState, ids: string[], nowMs: number): VDState {
  if (s.session.status !== 'playing' || !s.jogo) return s
  const { provas, saidas } = s.jogo
  const novas = ativos(s.jogo).filter((id) => ids.includes(id)).map((jogador) => ({ jogador, provas: provas.length, em: nowMs }))
  if (novas.length === 0) return s
  const next: VDState = { ...s, jogo: { ...s.jogo, saidas: [...saidas, ...novas] } }
  // Com menos de dois, o jogo acaba já, mesmo a meio de uma prova.
  if (ativos(next.jogo!).length < MIN_JOGADORES) {
    const fechado = anularProva(next)
    const a = avaliar(fechado.jogo!)
    return acabar(fechado, a.acabou ? a.resultado : { vencedor: null, motivo: 'anulado' }, nowMs)
  }
  // Na contagem e na espera a próxima prova pode ter mudado; na prova e no resultado, trata o relógio.
  return s.fase?.tipo === 'contagem' || s.fase?.tipo === 'espera' ? seguir(next, nowMs) : next
}

function novoJogo(ctx: RoomContext, s: VDState): R {
  const quem = ligados(s)
  if (quem.length < MIN_JOGADORES) return erro(s, 'São precisos pelo menos 2 jogadores ligados.')
  const id = ctx.newId()
  const jogo: RegistoJogo = {
    versaoRegras: VERSAO_REGRAS, id, semente: id, inicio: ctx.nowMs, fim: null,
    jogadores: quem.map((j) => j.id), provas: [], saidas: [], resultado: null,
  }
  // Só o modo próprio do VanaDuelo pode valer pontos; o Comunidade nunca.
  const contas = Object.fromEntries(quem.flatMap((j) => { const c = contaDe(j); return c ? [[j.id, c]] : [] }))
  const vale = ctx.mode === 'duel' && proximoVale(s).vale
  const base: VDState = {
    ...s, jogo, anteriores: s.jogo ? [...s.anteriores, s.jogo] : s.anteriores,
    aValer: vale ? { ...s.aValer, [id]: contas } : s.aValer,
    pausaPedida: false, retomar: false, desforra: [], fase: { tipo: 'contagem', ate: ctx.nowMs + CONTAGEM_MS },
  }
  return ok(comStatus(base, 'playing'))
}

/** A desforra começa quando todos os que estão ligados a pedirem. */
function verDesforra(ctx: RoomContext, s: VDState): VDState {
  const on = ligados(s)
  if (s.session.status !== 'finished' || on.length < MIN_JOGADORES || !on.every((j) => s.desforra.includes(j.id))) return s
  return novoJogo(ctx, s).state
}

function onTick(ctx: RoomContext, s: VDState): VDState {
  const { nowMs } = ctx
  // Depois de uma pausa na sala de espera (a app fechou), limpa quem não voltou.
  if (s.session.status === 'lobby') {
    const ficam = s.jogadores.filter((j) => j.caiu === null || nowMs - j.caiu < SAIDA_MS)
    return ficam.length === s.jogadores.length ? s : { ...s, jogadores: ficam }
  }
  if (s.session.status !== 'playing' || !s.jogo || s.fase?.tipo === 'pausa') return s

  const next = sair(s, s.jogadores.filter((j) => j.caiu !== null && nowMs - j.caiu >= SAIDA_MS).map((j) => j.id), nowMs)
  const fase = next.fase
  if (fase?.tipo === 'contagem' && nowMs >= fase.ate) return comecarProva(next, nowMs)
  if (fase?.tipo === 'resultado' && nowMs >= fase.ate) return seguir(next, nowMs)
  if (fase?.tipo === 'prova') {
    const p = provaAtual(next)!
    const ms = decorrido(p, nowMs)
    if (provaAcabou(p, ms, next.jogo!.saidas.map((x) => x.jogador))) return fecharProva(next, ms, nowMs)
    if (fase.aVista && ms >= PROVAS[p.tipo].esperaMs) return { ...next, fase: { tipo: 'prova', aVista: false } }
  }
  return next
}

// ── Ações ─────────────────────────────────────────────────────────────

type H = (ctx: RoomContext, s: VDState, actor: Actor, payload: unknown) => R
const anfitriao = (fn: H): H => (ctx, s, actor, p) => (actor.role === 'control' ? fn(ctx, s, actor, p) : erro(s, 'Só o anfitrião pode fazer isso.'))
const sistema = (fn: H): H => (ctx, s, actor, p) => (actor.role === 'system' ? fn(ctx, s, actor, p) : erro(s, 'Ação inválida.'))
const jogador = (fn: (ctx: RoomContext, s: VDState, eu: VDJogador, payload: unknown) => R): H => (ctx, s, actor, p) => {
  const eu = actor.role === 'player' ? presentes(s).find((j) => j.id === actor.playerId) : undefined
  return eu ? fn(ctx, s, eu, p) : erro(s, 'Não estás nesta sala.')
}

const handlers: Record<string, H> = {
  'system:join': sistema((ctx, s, _a, payload) => {
    if (s.session.status !== 'lobby') return erro(s, 'O jogo já começou.')
    if (s.jogadores.length >= MAX_JOGADORES) return erro(s, `A sala está cheia (máximo de ${MAX_JOGADORES} jogadores).`)
    const { name: bruto, conta } = (payload ?? {}) as { name?: unknown; conta?: ContaHub & { nome: string } }
    if (conta) {
      // O servidor já confirmou o PIN.
      if (jaUsada(s, conta.id)) return erro(s, 'Essa conta já está nesta sala.')
      const novo: VDJogador = { id: ctx.newId(), nome: nomeLivre(s, conta.nome, conta.nucleo.nome), player_key: ctx.newId(), caiu: null, conta: contaDoJogador(conta) }
      return ok({ ...s, jogadores: [...s.jogadores, novo] }, { participantId: novo.id, playerKey: novo.player_key, sessionId: s.session.id })
    }
    const nome = typeof bruto === 'string' ? bruto.replace(/\s+/g, ' ').trim().slice(0, 30) : ''
    if (nome.length < 2) return erro(s, 'Escreve o teu nome (pelo menos 2 letras).')
    if (s.jogadores.some((j) => j.nome.toLowerCase() === nome.toLowerCase())) return erro(s, 'Já há alguém com esse nome. Escolhe outro.')
    const novo: VDJogador = { id: ctx.newId(), nome, player_key: ctx.newId(), caiu: null }
    return ok({ ...s, jogadores: [...s.jogadores, novo] }, { participantId: novo.id, playerKey: novo.player_key, sessionId: s.session.id })
  }),

  /** Quem entrou sem conta passa a jogar com a dele (na sala de espera ou antes da desforra). O PIN já foi confirmado. */
  'system:account': sistema((_c, s, _a, payload) => {
    const { conta } = payload as { conta: ContaHub & { nome: string } }
    const quem = presentes(s).find((j) => j.id === alvo(payload))
    if (!quem) return erro(s, 'Não estás nesta sala.')
    if (s.session.status === 'playing') return erro(s, 'Espera pelo fim do jogo.')
    if (jaUsada(s, conta.id)) return erro(s, 'Essa conta já está nesta sala.')
    return ok(comJogador(s, quem.id, { nome: nomeLivre(s, conta.nome, conta.nucleo.nome, quem.id), conta: contaDoJogador(conta) }))
  }),

  /** Os valores e as contas vêm do hub; o servidor avisa a sala sempre que mudam. */
  'system:hub': sistema((_c, s, _a, payload) => {
    const { config, contas } = payload as HubNaSala
    const jogadores = s.jogadores.map((j) => {
      if (!j.conta) return j
      const nova = contas.find((c) => c.id === j.conta!.id)
      const conta: ContaDoJogador = nova ? contaDoJogador(nova) : { ...j.conta, desligada: true }
      return JSON.stringify(conta) === JSON.stringify(j.conta) ? j : { ...j, conta }
    })
    const igual = JSON.stringify(config) === JSON.stringify(s.config ?? null) && jogadores.every((j, i) => j === s.jogadores[i])
    return { state: igual ? s : { ...s, config, jogadores } }
  }),

  /** O hub respondeu a um jogo desta sala. */
  'system:answer': sistema((_c, s, _a, payload) => {
    const { jogo, resposta } = payload as { jogo: string; resposta: RespostaJogo }
    return { state: s.aValer?.[jogo] ? { ...s, respostas: { ...s.respostas, [jogo]: resposta } } : s }
  }),

  /** 15 segundos sem ligação: só na sala de espera é que sai logo. */
  'system:leave': sistema((_c, s, _a, payload) => {
    const quem = s.jogadores.find((j) => j.id === alvo(payload))
    if (s.session.status !== 'lobby' || !quem) return { state: s }
    return {
      state: { ...s, jogadores: s.jogadores.filter((j) => j !== quem) },
      removed: [{ playerId: quem.id, reason: 'inactive' }],
      toast: { message: `${quem.nome} saiu da sala`, description: 'Removido da lista automaticamente.', icon: '👋' },
    }
  }),

  'system:offline': sistema((ctx, s, _a, payload) => {
    const quem = presentes(s).find((j) => j.id === alvo(payload))
    if (!quem || quem.caiu !== null) return { state: s }
    const next = comJogador(s, quem.id, { caiu: ctx.nowMs })
    if (s.session.status === 'finished') return { state: verDesforra(ctx, next) }
    return { state: s.fase?.tipo === 'contagem' ? manterContagem(next, ctx.nowMs) : next }
  }),

  'system:online': sistema((ctx, s, _a, payload) => {
    const quem = presentes(s).find((j) => j.id === alvo(payload))
    if (!quem || quem.caiu === null) return { state: s }
    const next = comJogador(s, quem.id, { caiu: null })
    return { state: s.fase?.tipo === 'espera' ? seguir(next, ctx.nowMs) : next }
  }),

  'player:answer': jogador((ctx, s, eu, payload) => {
    const { prova: n, valor } = (payload ?? {}) as { prova?: unknown; valor?: unknown }
    const p = provaAtual(s)
    if (s.fase?.tipo !== 'prova' || !p || n !== s.jogo!.provas.length) return erro(s, 'A prova já acabou.')
    const ms = decorrido(p, ctx.nowMs)
    const nao = recusa(p, eu.id, ms)
    if (nao) return erro(s, nao)
    const regras = regra(p.tipo)
    const dados = gerarProva(p.tipo, p.semente, p.nivel)
    const lido = regras.ler(valor, dados)
    if (lido === null) return erro(s, 'Resposta inválida.')
    const certa = regras.certa(dados, lido)
    const next = comProva(s, { respostas: [...p.respostas, { jogador: eu.id, ms, valor: lido, certa }] })
    const acabou = provaAcabou(provaAtual(next)!, ms, s.jogo!.saidas.map((x) => x.jogador))
    return ok(acabou ? fecharProva(next, ms, ctx.nowMs) : next, { certa })
  }),

  /** O primeiro toque na prova: mostra que está a jogar, mesmo que outro acerte antes de ele confirmar. */
  'player:touch': jogador((ctx, s, eu, payload) => {
    const p = provaAtual(s)
    if (s.fase?.tipo !== 'prova' || s.fase.aVista || !p || (payload as { prova?: unknown } | null)?.prova !== s.jogo!.provas.length) return ok(s)
    if (p.mexeram.includes(eu.id) || recusa(p, eu.id, decorrido(p, ctx.nowMs))) return ok(s)
    return ok(comProva(s, { mexeram: [...p.mexeram, eu.id] }))
  }),

  'player:rematch': jogador((ctx, s, eu) => {
    if (s.session.status !== 'finished') return erro(s, 'O jogo ainda não acabou.')
    if (s.desforra.includes(eu.id)) return ok(s)
    return ok(verDesforra(ctx, { ...s, desforra: [...s.desforra, eu.id] }))
  }),

  'host:start': anfitriao((ctx, s) => (s.session.status === 'lobby' ? novoJogo(ctx, s) : erro(s, 'O jogo já começou.'))),
  'host:rematch': anfitriao((ctx, s) => (s.session.status === 'finished' ? novoJogo(ctx, s) : erro(s, 'O jogo ainda não acabou.'))),

  'host:pause': anfitriao((ctx, s) => {
    if (s.session.status !== 'playing' || s.pausaPedida) return ok(s)
    const next = { ...s, pausaPedida: true }
    // A meio de uma prova (ou do resultado dela) espera pelo fim.
    return ok(s.fase?.tipo === 'contagem' || s.fase?.tipo === 'espera' ? seguir(next, ctx.nowMs) : next)
  }),

  'host:resume': anfitriao((ctx, s) => {
    if (!s.pausaPedida) return ok(s)
    if (s.fase?.tipo !== 'pausa') return ok({ ...s, pausaPedida: false })
    // Os 60 segundos de quem está sem ligação também estiveram parados.
    const { desde } = s.fase
    const jogadores = s.jogadores.map((j) => (j.caiu === null ? j : { ...j, caiu: j.caiu + ctx.nowMs - Math.max(desde, j.caiu) }))
    return ok(seguir({ ...s, jogadores, pausaPedida: false }, ctx.nowMs))
  }),

  'host:kick': anfitriao((ctx, s, _a, payload) => {
    const quem = presentes(s).find((j) => j.id === alvo(payload))
    if (!quem) return erro(s, 'Esse jogador já não está na sala.')
    const removed: R['removed'] = [{ playerId: quem.id, reason: 'removed' }]
    if (s.session.status === 'lobby') return { ...ok({ ...s, jogadores: s.jogadores.filter((j) => j !== quem) }), removed }
    const fora = comJogador(s, quem.id, { tirado: true, caiu: quem.caiu ?? ctx.nowMs })
    const next = s.session.status === 'finished' ? verDesforra(ctx, { ...fora, desforra: fora.desforra.filter((id) => id !== quem.id) }) : sair(fora, [quem.id], ctx.nowMs)
    return { ...ok(next), removed }
  }),

  /** Terminar a meio: fica sem vencedor (senão terminava-se quando se vai à frente). */
  'host:end': anfitriao((ctx, s) => {
    if (s.session.status !== 'playing') return erro(s, 'Não há nenhum jogo a decorrer.')
    const parado = anularProva(s)
    return ok(acabar({ ...parado, jogo: { ...parado.jogo!, terminado: true } }, { vencedor: null, motivo: 'anulado' }, ctx.nowMs))
  }),
}

/** Alguém caiu durante a contagem: se ainda há adversários, ela continua como estava. */
function manterContagem(s: VDState, nowMs: number): VDState {
  const next = seguir(s, nowMs)
  return next.fase?.tipo === 'contagem' ? s : next
}

// ── O que cada ecrã vê ────────────────────────────────────────────────

export interface VDJogadorView {
  id: string
  nome: string
  ligado: boolean
  /** Está no jogo a decorrer (quem voltou depois de sair só vê). */
  joga: boolean
  saiu: boolean
  pontos: number
  /** Jogos ganhos nesta sala. */
  vitorias: number
  /** Está a jogar com a conta do clube. */
  conta: boolean
}

export type VDProvaView = PerguntaDe & {
  n: number
  nome: string
  desempate: boolean
  jogadores: string[]
  inicio: number
  duracaoMs: number
  /** Por ordem de chegada. */
  acertaram: { id: string; ms: number; pontos: number }[]
  acabou: boolean
  /** Só para o jogador que está a ver. */
  eu: { joga: boolean; acertou: boolean; fora: boolean; bloqueadoAte: number | null } | null
}

export interface VDView {
  session: VDState['session']
  me: { id: string; nome: string } | null
  jogadores: VDJogadorView[]
  maximo: number
  fase: Fase | null
  proxima: { n: number; tipo: TipoProva; nome: string; desempate: boolean; jogadores: string[] } | null
  prova: VDProvaView | null
  pausaPedida: boolean
  resultado: Resultado | null
  /** O anfitrião terminou-o a meio. */
  terminado: boolean
  desforra: string[]
  /** 1 no primeiro jogo da sala, 2 na primeira desforra… */
  jogoN: number
  /** Este jogo vale pontos (na sala de espera: o próximo). */
  vale: boolean
  /** O próximo jogo, com quem está ligado agora: vale pontos ou não, e porquê. */
  proximo: { vale: boolean; texto: string }
  /** No fim de um jogo a valer: o que este jogador pode ganhar, ou porque é que não ganha. */
  premio: Premio | null
  /** Este jogador entrou sem conta e podia estar a jogar com ela. */
  convite: boolean
}

function provaView(s: VDState, meId: string | null): VDProvaView | null {
  const p = provaAtual(s)
  if (!p || !s.jogo || (s.fase?.tipo !== 'prova' && s.fase?.tipo !== 'resultado')) return null
  const dados = gerarProva(p.tipo, p.semente, p.nivel)
  const acabou = p.fim !== null
  const lugares = pontosPorLugar(p)
  const minhas = p.respostas.filter((r) => r.jogador === meId)
  const ultima = minhas[minhas.length - 1]
  const acertou = minhas.some((r) => r.certa)
  const escolha = PROVAS[p.tipo].escolha
  return {
    tipo: p.tipo,
    pergunta: pergunta(p.tipo, dados, acabou || (s.fase?.tipo === 'prova' && s.fase.aVista)),
    solucao: acabou ? regra(p.tipo).solucao(dados) : null,
    n: s.jogo.provas.length,
    nome: NOME_PROVA[p.tipo],
    desempate: p.desempate,
    jogadores: p.jogadores,
    inicio: p.inicio,
    duracaoMs: PROVAS[p.tipo].duracaoMs,
    acertaram: acertaram(p).map((id, i) => ({ id, ms: p.respostas.find((r) => r.jogador === id && r.certa)!.ms, pontos: lugares[i] ?? 0 })),
    acabou,
    eu: meId === null ? null : {
      joga: p.jogadores.includes(meId) && !s.jogo.saidas.some((x) => x.jogador === meId),
      acertou,
      fora: !acertou && escolha && minhas.length > 0,
      bloqueadoAte: ultima && !acertou && !escolha ? p.inicio + ultima.ms + BLOQUEIO_MS : null,
    },
  } as VDProvaView
}

export function viewFor(s: VDState, viewer: Viewer, mode: RoomContext['mode'] = 'duel'): VDView {
  const meId = typeof viewer === 'object' ? viewer.playerId : null
  const me = meId ? presentes(s).find((j) => j.id === meId) ?? null : null
  const { jogo } = s
  const pontos = jogo ? pontuacao(jogo) : {}
  const feitos = jogo?.resultado ? [...s.anteriores, jogo] : s.anteriores
  const proximo = mode === 'duel' ? proximoVale(s) : { vale: false, texto: 'Este jogo é a brincar.' }
  const contas = jogo ? s.aValer?.[jogo.id] : undefined
  const seguinte = s.fase?.tipo === 'contagem' && jogo ? avaliar(jogo) : null
  return {
    session: s.session,
    me: me ? { id: me.id, nome: me.nome } : null,
    jogadores: s.jogadores
      .filter((j) => !j.tirado || jogo?.jogadores.includes(j.id))
      .map((j) => ({
        id: j.id,
        nome: j.nome,
        ligado: j.caiu === null,
        joga: !!jogo?.jogadores.includes(j.id),
        saiu: !!j.tirado || !!jogo?.saidas.some((x) => x.jogador === j.id),
        pontos: pontos[j.id] ?? 0,
        vitorias: feitos.filter((x) => x.resultado?.vencedor === j.id).length,
        conta: contaDe(j) !== null,
      })),
    maximo: MAX_JOGADORES,
    fase: s.fase,
    proxima: seguinte && !seguinte.acabou
      ? { n: jogo!.provas.length + 1, tipo: tipoDaProva(jogo!.semente, jogo!.provas.length), nome: NOME_PROVA[tipoDaProva(jogo!.semente, jogo!.provas.length)], desempate: seguinte.proxima.desempate, jogadores: seguinte.proxima.jogadores }
      : null,
    prova: provaView(s, me?.id ?? null),
    pausaPedida: s.pausaPedida,
    resultado: jogo?.resultado ?? null,
    terminado: !!jogo?.terminado,
    desforra: s.desforra,
    jogoN: s.anteriores.length + (jogo ? 1 : 0),
    vale: s.session.status === 'lobby' ? proximo.vale : !!contas,
    proximo,
    premio: me && jogo && contas && s.config && s.session.status === 'finished' && jogo.jogadores.includes(me.id)
      ? textoPremio({ jogo, eu: me.id, conta: contas[me.id] ?? null, config: s.config, resposta: s.respostas?.[jogo.id] }) : null,
    convite: mode === 'duel' && !!me && !contaDe(me) && !!s.config?.ligado,
  }
}

// ── Módulo ────────────────────────────────────────────────────────────

export const vanaDueloServer: GameServerModule<VDState> = {
  id: 'vana-duelo',
  nome: 'VanaDuelo',
  contentKind: null,

  createRoom: (ctx) => ({
    session: { id: ctx.roomId, pin: ctx.pin, status: 'lobby' },
    jogadores: [], fase: null, jogo: null, anteriores: [], pausaPedida: false, retomar: false, desforra: [],
  }),

  handlers,
  onTick,

  /** A app fechou à força: ninguém está ligado e a prova em curso já não conta. */
  onResume(ctx, s) {
    const base: VDState = { ...s, desforra: [], jogadores: s.jogadores.map((j) => ({ ...j, caiu: ctx.nowMs })) }
    if (s.session.status !== 'playing') return base
    const parado: VDState = { ...anularProva(base), retomar: true }
    if (s.fase?.tipo === 'pausa') return { ...parado, fase: { tipo: 'pausa', desde: ctx.nowMs } }
    return seguir(parado, ctx.nowMs)
  },

  publicState: (s, viewer, ctx) => viewFor(s, viewer, ctx.mode),
  hasPlayer: (s, id) => presentes(s).some((j) => j.id === id),
  playerKey: (s, id) => presentes(s).find((j) => j.id === id)?.player_key ?? null,
  isFinished: (s) => s.session.status === 'finished',
  title: (s) => `${presentes(s).length} jogador${presentes(s).length === 1 ? '' : 'es'}`,

  /** Sem os que o hub já respondeu. */
  finishedDuels: (s) => [...s.anteriores, ...(s.jogo ? [s.jogo] : [])].flatMap((jogo): FinishedDuel[] => {
    const contas = s.aValer?.[jogo.id]
    if (!jogo.resultado || !contas || s.respostas?.[jogo.id]) return []
    return [{ jogo, contas: Object.fromEntries(Object.entries(contas).map(([jogador, c]) => [jogador, c.id])) }]
  }),

  buildResultBatch(): ResultBatch {
    throw new Error('O VanaDuelo envia o registo do jogo (finishedDuels), não um lote.')
  },
}
