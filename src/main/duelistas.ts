/**
 * VanaDuelo: as contas ligadas a este aparelho e a ligação ao hub nacional.
 *
 *  - Cada jogador liga a conta do clube no telemóvel dele: a app pede um código ao hub, a pessoa
 *    confirma-o lá e escolhe aqui um PIN de 4 algarismos, só para entrar nas salas deste aparelho.
 *  - O aparelho tem uma chave própria, à parte da do modo Oficial, da do Evento e da de «A minha
 *    conta». Fica cifrada, e do PIN só se guarda o hash.
 *  - De 30 em 30 minutos, com internet, o hub diz que contas continuam ligadas, quem ganha pontos e
 *    os valores. Sem internet fica o último estado.
 *  - A app nunca vê a palavra-passe, o email, a foto nem o identificador do membro.
 */
import { randomUUID } from 'node:crypto'
import type { DB } from './db'
import { getSetting, setSetting } from './db'
import type { Secrets } from './official'
import { checkPin, generateDeviceKeys, hashPin, normalizeSiteUrl, pinLockoutMs, signRequest, type Envelope } from './official-core'
import { HUB_URL } from '../shared/constants'
import { HOST_DEVICE } from '../shared/device'
import type { ConfigDuelo, ContaHub, ContaNaLista, EstadoLigacao, HubNaSala } from '../shared/duelo'

export interface DuelistasDeps {
  db: DB
  appVersion: string
  secrets: Secrets
  /** Aceita um hub em http://127.0.0.1 (só fora da app instalada, para testes). */
  allowLocalHttp: boolean
  fetch?: typeof fetch
  /** As contas, os valores ou o estado mudaram. */
  onChange?: () => void
  /** O hub respondeu: é boa altura para enviar os jogos que estão na fila. */
  onSynced?: () => void
}

interface Conta extends ContaHub {
  /** O nome que a pessoa escreveu, quando o hub não o sabe. */
  nomeEscrito: string | null
  pin: string | null
  falhas: number
  bloqueadaAte: number
  ligadaEm: number
}

interface Aparelho {
  site: string
  nome: string
  publicKey: string
  privateKeyEnc: string
  contas: Conta[]
  /** Removidas aqui sem internet: o hub ainda não sabe. */
  porRemover: string[]
  config: ConfigDuelo | null
  bloqueado: boolean
  lastCheckAt: string | null
  lastError: string | null
}

interface Pedido {
  codigo: string
  url: string
  expiraEm: string
  /** Última pergunta ao hub (não se pergunta mais do que de 2,5 em 2,5 s, seja quantas vezes for pedido). */
  visto: number
  aPerguntar: Promise<void> | null
  semNet: boolean
  conta: string | null
  erro: string | null
}

/** O que o cartão das Definições mostra. */
export interface DuelistasPublicStatus {
  nome: string
  bloqueado: boolean
  config: ConfigDuelo | null
  contas: (ContaNaLista & { ganhaPontos: boolean; motivoTexto: string | null })[]
  lastCheckAt: string | null
  lastError: string | null
}

const SETTING = 'vanaDuelo'
const CHECK_EVERY_MS = 30 * 60 * 1000
const POLL_MS = 2500
const NOME_POR_OMISSAO = HOST_DEVICE === 'PC' ? 'PC com o Vana Local' : 'Telemóvel com o Vana Local'
const SEM_NET = `Sem internet no ${HOST_DEVICE} do anfitrião.`
const BLOQUEADO = `Este ${HOST_DEVICE} foi bloqueado no hub.`

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Só entra na app o que tem a forma certa (o hub é nosso, mas a resposta pode vir de um portal de Wi-Fi). */
function lerConta(v: unknown): ContaHub | null {
  const c = v as Partial<ContaHub> | null
  if (!c || typeof c.id !== 'string' || !c.id || typeof c.nucleo?.id !== 'string') return null
  return {
    id: c.id,
    nome: texto(c.nome, 30) || null,
    classe: texto(c.classe, 30) || null,
    nucleo: { id: c.nucleo.id, nome: texto(c.nucleo.nome, 80) },
    ganhaPontos: c.ganhaPontos === true,
    motivo: texto(c.motivo, 40) || null,
    motivoTexto: texto(c.motivoTexto, 200) || null,
  }
}
function lerConfig(v: unknown): ConfigDuelo | null {
  const c = v as Partial<ConfigDuelo> | null
  const numeros = [c?.vitoria_xp, c?.vitoria_gold, c?.participacao_xp, c?.participacao_gold, c?.max_por_dia]
  if (typeof c?.ligado !== 'boolean' || !numeros.every((n) => Number.isSafeInteger(n) && (n as number) >= 0)) return null
  const { ligado, vitoria_xp, vitoria_gold, participacao_xp, participacao_gold, max_por_dia } = c as ConfigDuelo
  return { ligado, vitoria_xp, vitoria_gold, participacao_xp, participacao_gold, max_por_dia }
}

const publica = (c: Conta): ContaNaLista => ({ id: c.id, nome: c.nome ?? c.nomeEscrito ?? 'Sem nome', classe: c.classe, nucleo: c.nucleo.nome, temPin: c.pin !== null })

export class Duelistas {
  private readonly fetch: typeof fetch
  private timer: ReturnType<typeof setInterval> | null = null
  /** Os pedidos de ligação abertos. O id só o sabe o telemóvel que o fez. */
  private pedidos = new Map<string, Pedido>()
  private aVerificar: Promise<void> | null = null

  constructor(private deps: DuelistasDeps) {
    this.fetch = deps.fetch ?? globalThis.fetch
  }

  private get aparelho(): Aparelho | null {
    return getSetting<Aparelho | null>(this.deps.db, SETTING, null)
  }

  private save(a: Aparelho | null) {
    setSetting(this.deps.db, SETTING, a)
    this.deps.onChange?.()
  }

  /** Muda o que está guardado agora (durante um pedido ao hub pode ter entrado ou saído uma conta). */
  private mudar(fn: (a: Aparelho) => Partial<Aparelho>) {
    const a = this.aparelho
    if (a) this.save({ ...a, ...fn(a) })
  }
  private mudarConta(id: string, patch: Partial<Conta>) {
    this.mudar((a) => ({ contas: a.contas.map((c) => (c.id === id ? { ...c, ...patch } : c)) }))
  }

  /** A chave do aparelho nasce quando é precisa pela primeira vez. */
  private async garantir(siteInput?: unknown): Promise<Aparelho> {
    const atual = this.aparelho
    if (atual) return atual
    const site = normalizeSiteUrl((this.deps.allowLocalHttp && (siteInput || process.env.VANA_HUB_URL)) || HUB_URL, this.deps.allowLocalHttp)
    if (!site) throw new Error('Endereço do hub inválido.')
    const keys = generateDeviceKeys()
    const privateKeyEnc = (await this.deps.secrets.encrypt(keys.privateKeyDer)).toString('base64')
    // Outro pedido pode ter criado a chave enquanto esta se cifrava.
    const novo: Aparelho = this.aparelho ?? {
      site, nome: NOME_POR_OMISSAO, publicKey: keys.publicKey, privateKeyEnc,
      contas: [], porRemover: [], config: null, bloqueado: false, lastCheckAt: null, lastError: null,
    }
    this.save(novo)
    return novo
  }

  // ── Estado ───────────────────────────────────────────────────────────

  publicStatus(): DuelistasPublicStatus {
    const a = this.aparelho
    return {
      nome: a?.nome ?? NOME_POR_OMISSAO,
      bloqueado: a?.bloqueado ?? false,
      config: a?.config ?? null,
      contas: a && !a.bloqueado ? a.contas.map((c) => ({ ...publica(c), ganhaPontos: c.ganhaPontos, motivoTexto: c.motivoTexto })) : [],
      lastCheckAt: a?.lastCheckAt ?? null,
      lastError: a?.lastError ?? null,
    }
  }

  /** O que a sala precisa de saber: os valores e quem ganha. */
  paraSala(): HubNaSala {
    const a = this.aparelho
    if (!a) return { config: null, contas: [] }
    return {
      config: a.config,
      contas: a.bloqueado ? [] : a.contas.map(({ id, nome, nomeEscrito, classe, nucleo, ganhaPontos, motivo, motivoTexto }) => ({ id, nome: nome ?? nomeEscrito, classe, nucleo, ganhaPontos, motivo, motivoTexto })),
    }
  }

  /** O nome com que este aparelho aparece no hub. `site` só serve para os testes. */
  async setNome(nomeInput: unknown, site?: unknown) {
    const nome = texto(nomeInput, 60)
    if (!nome) throw new Error(`Escreve o nome deste ${HOST_DEVICE}.`)
    await this.garantir(site)
    this.mudar(() => ({ nome }))
  }

  // ── Rede ─────────────────────────────────────────────────────────────

  private async assinar(a: Aparelho, tipo: string, extra: Record<string, unknown>): Promise<Envelope> {
    const privateKeyDer = await this.deps.secrets.decrypt(Buffer.from(a.privateKeyEnc, 'base64'))
    return signRequest(privateKeyDer, { ...extra, tipo, chavePublica: a.publicKey, appVersion: this.deps.appVersion, emitidoEm: new Date().toISOString() })
  }

  /** null = sem internet (ou sem hub do outro lado). */
  private async post(a: Aparelho, caminho: string, tipo: string, extra: Record<string, unknown> = {}): Promise<{ status: number; body: Record<string, unknown> } | null> {
    const envelope = await this.assinar(a, tipo, extra)
    try {
      const res = await this.fetch(`${a.site}/api/app-local/vana-duelo/${caminho}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope), signal: AbortSignal.timeout(15_000),
      })
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
      return body ? { status: res.status, body } : null
    } catch {
      return null
    }
  }

  // ── Ligar uma conta ──────────────────────────────────────────────────

  /** Um código para o telemóvel de um jogador. Quem já tem um por confirmar (`anterior`) fica com ele: o hub só aceita alguns de cada vez. */
  async ligar(anterior?: string): Promise<{ pedido: string }> {
    const aberto = anterior ? this.pedidos.get(anterior) : undefined
    if (anterior && aberto && !aberto.conta && !aberto.erro && Date.parse(aberto.expiraEm) > Date.now()) return { pedido: anterior }
    const a = await this.garantir()
    if (a.bloqueado) throw new Error(BLOQUEADO)
    const r = await this.post(a, 'ligar', 'vana-duelo-ligar', { nomeDispositivo: a.nome })
    if (!r) throw new Error(SEM_NET)
    const { codigo, expiraEm, url, erro } = r.body
    if (r.status === 403) this.mudar(() => ({ bloqueado: true, lastError: BLOQUEADO }))
    if (r.status !== 200 || typeof codigo !== 'string' || typeof expiraEm !== 'string' || typeof url !== 'string' || !normalizeSiteUrl(url, this.deps.allowLocalHttp)) {
      throw new Error(typeof erro === 'string' ? erro : 'O hub não deu um código. Tenta outra vez.')
    }
    for (const [id, p] of this.pedidos) if (Date.parse(p.expiraEm) < Date.now() - 3_600_000) this.pedidos.delete(id)
    const id = randomUUID()
    this.pedidos.set(id, { codigo, url, expiraEm, visto: Date.now(), aPerguntar: null, semNet: false, conta: null, erro: null })
    return { pedido: id }
  }

  /** O telemóvel pergunta de poucos em poucos segundos; é nessa altura que se pergunta ao hub. */
  async ligacao(pedido: unknown): Promise<EstadoLigacao> {
    const p = this.pedidos.get(String(pedido))
    if (!p) return { estado: 'falhou', erro: 'Este pedido já não existe. Pede um código novo.' }
    if (!p.conta && !p.erro) {
      if (!p.aPerguntar && Date.now() - p.visto >= POLL_MS) p.aPerguntar = this.perguntar(p).finally(() => { p.aPerguntar = null })
      await p.aPerguntar
    }
    if (p.erro) return { estado: 'falhou', erro: p.erro }
    if (!p.conta) return { estado: 'espera', codigo: p.codigo, url: p.url, expiraEm: p.expiraEm, semNet: p.semNet }
    const conta = this.aparelho?.contas.find((c) => c.id === p.conta)
    return conta ? { estado: 'ligada', conta: publica(conta), precisaNome: conta.nome === null } : { estado: 'falhou', erro: 'A conta foi desligada. Pede um código novo.' }
  }

  private async perguntar(p: Pedido) {
    p.visto = Date.now()
    const a = this.aparelho
    if (!a) { p.erro = 'Este pedido já não existe. Pede um código novo.'; return }
    const r = await this.post(a, 'codigo', 'vana-duelo-codigo', { codigo: p.codigo })
    p.semNet = !r
    // Pode ter sido confirmado sem a app saber: só o hub é que diz que expirou, a não ser que não responda.
    if (!r) return
    const { estado, conta: bruta } = r.body
    if (estado === 'rejected') p.erro = 'O pedido foi recusado no hub.'
    else if (estado === 'expired' || estado === 'unknown') p.erro = 'O código expirou. Pede um novo.'
    if (estado !== 'approved') return
    const nova = lerConta(bruta)
    if (!nova) { p.erro = 'O hub não disse de quem é a conta. Pede um código novo.'; return }
    this.mudar((x) => {
      const antes = x.contas.find((c) => c.id === nova.id)
      // Quem se esqueceu do PIN liga a conta outra vez e escolhe outro: o antigo deixa de servir já.
      const conta: Conta = { ...nova, nomeEscrito: antes?.nomeEscrito ?? null, pin: null, falhas: 0, bloqueadaAte: 0, ligadaEm: Date.now() }
      return { contas: [...x.contas.filter((c) => c.id !== nova.id), conta], porRemover: x.porRemover.filter((id) => id !== nova.id) }
    })
    p.conta = nova.id
    this.check().catch(() => {})
  }

  /** Depois de ligar: o PIN (e o nome, se o hub não o souber). Só o telemóvel que fez o pedido o pode escolher. */
  escolherPin(pedido: unknown, pin: unknown, nomeInput: unknown): { conta: string } {
    const p = this.pedidos.get(String(pedido))
    const conta = p?.conta ? this.aparelho?.contas.find((c) => c.id === p.conta) : undefined
    if (!conta) throw new Error('Este pedido já não existe. Pede um código novo.')
    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) throw new Error('O PIN tem 4 algarismos.')
    const nome = texto(nomeInput, 30)
    if (!conta.nome && nome.length < 2) throw new Error('Escreve o teu nome (pelo menos 2 letras).')
    this.mudarConta(conta.id, { pin: hashPin(pin), falhas: 0, bloqueadaAte: 0, nomeEscrito: conta.nome ? null : nome })
    this.pedidos.delete(String(pedido))
    return { conta: conta.id }
  }

  // ── Entrar com o PIN ─────────────────────────────────────────────────

  /** Confirma o PIN. Ao 5.º erro seguido espera-se 30 s, e cada vez mais; a espera sobrevive a fechar a app. */
  confirmar(id: unknown, pin: unknown): ContaHub & { nome: string } {
    const a = this.aparelho
    const c = a && !a.bloqueado ? a.contas.find((x) => x.id === id) : undefined
    if (!c) throw new Error(`Esta conta já não está ligada a este ${HOST_DEVICE}.`)
    if (!c.pin) throw new Error('Falta escolher o PIN: liga a conta outra vez.')
    const agora = Date.now()
    // Se o relógio andou para trás, a espera nunca passa do máximo.
    const falta = Math.min(c.bloqueadaAte - agora, pinLockoutMs(c.falhas))
    if (falta > 0) throw new Error(`Demasiados erros. Tenta daqui a ${falta < 90_000 ? `${Math.ceil(falta / 1000)} segundos` : `${Math.ceil(falta / 60_000)} minutos`}.`)
    if (typeof pin !== 'string' || !checkPin(pin, c.pin)) {
      const falhas = c.falhas + 1
      const espera = pinLockoutMs(falhas)
      this.mudarConta(c.id, { falhas, bloqueadaAte: agora + espera })
      throw new Error(espera ? `PIN errado. Tenta daqui a ${espera < 90_000 ? `${espera / 1000} segundos` : `${Math.ceil(espera / 60_000)} minutos`}.` : 'PIN errado.')
    }
    if (c.falhas) this.mudarConta(c.id, { falhas: 0, bloqueadaAte: 0 })
    const { classe, nucleo, ganhaPontos, motivo, motivoTexto } = c
    return { id: c.id, nome: publica(c).nome, classe, nucleo, ganhaPontos, motivo, motivoTexto }
  }

  /** Sai logo da lista; sem internet, o hub fica a saber mais tarde. */
  remover(id: unknown) {
    const a = this.aparelho
    if (!a?.contas.some((c) => c.id === id)) return
    this.mudar((x) => ({ contas: x.contas.filter((c) => c.id !== id), porRemover: [...x.porRemover, String(id)] }))
    this.check().catch(() => {})
  }

  /** «Começar de novo»: esquece as contas e a chave (é a única saída para um aparelho bloqueado no hub). */
  recomecar() {
    this.pedidos.clear()
    this.save(null)
  }

  // ── Confirmar no hub ─────────────────────────────────────────────────

  /** Atualiza as contas, quem ganha e os valores. `criar` = também num aparelho sem contas (ao abrir uma sala). */
  check(criar = false): Promise<void> {
    // Um de cada vez, senão uma resposta antiga podia desfazer uma ligação ou uma remoção acabada de fazer.
    const antes = this.aVerificar ?? Promise.resolve()
    const este: Promise<void> = antes.catch(() => {}).then(() => this.verificar(criar)).finally(() => { if (this.aVerificar === este) this.aVerificar = null })
    this.aVerificar = este
    return este
  }

  private async verificar(criar: boolean) {
    const a = criar ? await this.garantir() : this.aparelho
    if (!a) return
    const avisadas: string[] = []
    for (const conta of a.porRemover) if ((await this.post(a, 'remover', 'vana-duelo-remover', { conta }))?.status === 200) avisadas.push(conta)
    const inicio = Date.now()
    const r = await this.post(a, 'estado', 'vana-duelo-estado')
    if (this.aparelho?.publicKey !== a.publicKey) return // «Começar de novo» entretanto
    if (r?.status === 403) return this.mudar(() => ({ bloqueado: true, lastError: BLOQUEADO }))
    const config = lerConfig(r?.body.config)
    if (r?.status !== 200 || !config || !Array.isArray(r.body.contas)) {
      const lastError = !r ? `Sem ligação ao hub nacional. Fica o que já estava.` : texto(r.body.erro, 200) || `O hub respondeu ${r.status}.`
      return this.mudar(() => ({ lastError }))
    }
    const vindas = r.body.contas.map(lerConta).filter((c): c is ContaHub => c !== null)
    this.mudar((x) => ({
      config,
      bloqueado: false,
      lastCheckAt: new Date().toISOString(),
      lastError: null,
      // Fica quem o hub confirmou e quem se ligou enquanto ele respondia. Quem lá foi ligado sem a app
      // saber aparece sem PIN.
      contas: [
        ...x.contas.flatMap((c) => {
          const nova = vindas.find((v) => v.id === c.id)
          return nova ? [{ ...c, ...nova }] : c.ligadaEm >= inicio ? [c] : []
        }),
        ...vindas.filter((v) => !x.contas.some((c) => c.id === v.id) && !x.porRemover.includes(v.id))
          .map((v): Conta => ({ ...v, nomeEscrito: null, pin: null, falhas: 0, bloqueadaAte: 0, ligadaEm: inicio })),
      ],
      porRemover: x.porRemover.filter((id) => !avisadas.includes(id)),
    }))
    this.deps.onSynced?.()
  }

  startTimer() {
    this.timer ??= setInterval(() => { this.check().catch(() => {}) }, CHECK_EVERY_MS)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  // ── Jogos ────────────────────────────────────────────────────────────

  /** Assina um jogo para a fila. `contas`: jogador → ligação. */
  async assinarJogo(jogo: unknown, contas: Record<string, string>): Promise<{ site: string; deviceId: string; envelope: Envelope }> {
    const a = this.aparelho
    if (!a) throw new Error(`Este ${HOST_DEVICE} não tem contas ligadas.`)
    return { site: a.site, deviceId: a.publicKey, envelope: await this.assinar(a, 'vana-duelo-jogo', { jogo, contas }) }
  }

  /**
   * O hub só aceita versões recentes da app, e a versão vai dentro do que foi assinado: um jogo que
   * ficou na fila durante uma atualização assina-se outra vez.
   */
  async atualizarAssinatura(envelope: Envelope): Promise<Envelope> {
    const a = this.aparelho
    const d = JSON.parse(envelope.dados) as { jogo: unknown; contas: Record<string, string>; appVersion: string; chavePublica: string }
    return a && d.chavePublica === a.publicKey && d.appVersion !== this.deps.appVersion ? this.assinar(a, 'vana-duelo-jogo', { jogo: d.jogo, contas: d.contas }) : envelope
  }

  /** O hub recusou um jogo por o aparelho estar bloqueado. */
  marcarBloqueado() {
    this.mudar(() => ({ bloqueado: true, lastError: BLOQUEADO }))
  }
}
