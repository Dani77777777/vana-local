/**
 * Conta ligada a este PC (Comunidade ou Oficial): a app fica a saber quem é o membro.
 *
 *  1. "Ligar a minha conta": GET <site>/api/app-local/info (confirma o clube), gera um
 *     par de chaves só para isto, POST conta/pedir → código curto, abre o site no browser.
 *  2. O membro inicia sessão no site e confirma. O site só aceita coordenadores, dirigentes
 *     e desbravadores investidos (sem contas fantasma).
 *  3. A app pergunta de 3 em 3 s se já foi confirmado; depois confirma a ligação com um
 *     pedido assinado (conta/quem) ao arrancar e de 30 em 30 minutos.
 *  4. Desligada no perfil do site (ou a conta perdeu a investidura) = a app mostra-o.
 *
 * Ligar a conta NÃO dá acesso ao modo Oficial nem a pontos (isso é a ativação por um
 * coordenador, em official.ts). Nada aqui pede nem guarda a palavra-passe da conta.
 */
import { DEVICE_NAME_EXAMPLE, HOST_DEVICE } from '../shared/device'
import { getSetting, setSetting, type DB } from './db'
import { SUPPORTED_API_VERSIONS, generateDeviceKeys, isValidSiteInfo, normalizeSiteUrl, signRequest } from './official-core'
import type { Secrets } from './official'
import { sanitizeQuestion } from './content'
import type { CommunityQuest } from '../shared/types'

export interface AccountDeps {
  db: DB
  appVersion: string
  secrets: Secrets
  allowLocalHttp: boolean
  openExternal: (url: string) => void
  fetch?: typeof fetch
  onChange?: () => void
}

/** O que fica guardado nas definições (a chave privada vai cifrada). */
interface Link {
  site: string
  clube: { id: string; nome: string }
  deviceName: string
  publicKey: string
  privateKeyEnc: string
  linkId: string | null
  nome: string | null
  cargo: string | null
  revoked: boolean
  lastCheckAt: string | null
  lastError: string | null
}

interface Pending {
  codigo: string
  expiraEm: string
  urlLigacao: string
  timer: ReturnType<typeof setInterval> | null
  failed?: string
}

export type AccountStatus = 'none' | 'pending' | 'linked' | 'revoked'

export interface AccountPublicStatus {
  status: AccountStatus
  clube: { id: string; nome: string; site: string } | null
  deviceName: string | null
  nome: string | null
  cargo: string | null
  lastCheckAt: string | null
  lastError: string | null
  pending: { codigo: string; expiraEm: string; urlLigacao: string; failed?: string } | null
}

const SETTING = 'conta'
/** As quests partilhadas pelo clube (secção "Do clube"), guardadas para jogar sem net. */
const CLUB_SETTING = 'questsDoClube'

export interface ClubQuests {
  linkId: string
  clube: { id: string; nome: string }
  fetchedAt: string
  quests: CommunityQuest[]
}
const CHECK_EVERY_MS = 30 * 60 * 1000
const POLL_MS = 3000

export class AccountLink {
  private pending: Pending | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly fetch: typeof fetch

  constructor(private deps: AccountDeps) {
    this.fetch = deps.fetch ?? globalThis.fetch
  }

  private get link(): Link | null {
    return getSetting<Link | null>(this.deps.db, SETTING, null)
  }

  private save(link: Link | null) {
    setSetting(this.deps.db, SETTING, link)
    this.deps.onChange?.()
  }

  status(): AccountStatus {
    const l = this.link
    if (l?.linkId) return l.revoked ? 'revoked' : 'linked'
    return this.pending ? 'pending' : 'none'
  }

  publicStatus(): AccountPublicStatus {
    const l = this.link
    return {
      status: this.status(),
      clube: l ? { ...l.clube, site: l.site } : null,
      deviceName: l?.deviceName ?? null,
      nome: l?.linkId ? l.nome : null,
      cargo: l?.linkId ? l.cargo : null,
      lastCheckAt: l?.lastCheckAt ?? null,
      lastError: l?.lastError ?? null,
      pending: this.pending ? { codigo: this.pending.codigo, expiraEm: this.pending.expiraEm, urlLigacao: this.pending.urlLigacao, failed: this.pending.failed } : null,
    }
  }

  // ── Rede ─────────────────────────────────────────────────────────────

  private async getJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
    const res = await this.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
    const body = await res.json().catch(() => null)
    return { status: res.status, body }
  }

  private post(url: string, body: unknown) {
    return this.getJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  }

  private async signed(l: Link, tipo: string, extra: Record<string, unknown> = {}) {
    const privateKeyDer = await this.deps.secrets.decrypt(Buffer.from(l.privateKeyEnc, 'base64'))
    return signRequest(privateKeyDer, { ...extra, tipo, dispositivoId: l.linkId, emitidoEm: new Date().toISOString(), appVersion: this.deps.appVersion })
  }

  /** O site recusou a ligação (desligada no perfil ou a conta perdeu a investidura). */
  private markRevoked(l: Link, erro: string | undefined) {
    setSetting(this.deps.db, CLUB_SETTING, null)
    this.save({ ...l, revoked: true, lastError: erro ?? `Esta conta foi desligada deste ${HOST_DEVICE}.` })
  }

  // ── Ligar ────────────────────────────────────────────────────────────

  async start(siteInput: unknown, deviceNameInput: unknown): Promise<AccountPublicStatus> {
    const site = normalizeSiteUrl(siteInput, this.deps.allowLocalHttp)
    if (!site) throw new Error('Endereço do site inválido (tem de começar por https://).')
    const deviceName = typeof deviceNameInput === 'string' ? deviceNameInput.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    if (!deviceName) throw new Error(`Escreve o nome deste ${HOST_DEVICE} (ex.: "${DEVICE_NAME_EXAMPLE}").`)
    if (this.link?.linkId && !this.link.revoked) throw new Error('Já há uma conta ligada. Desliga-a primeiro.')

    let info: { status: number; body: unknown }
    try {
      info = await this.getJson(`${site}/api/app-local/info`)
    } catch {
      throw new Error('Sem ligação ao site do clube. Confirma a internet e o endereço.')
    }
    if (info.status !== 200 || !isValidSiteInfo(info.body)) {
      throw new Error((info.body as { erro?: string } | null)?.erro ?? 'Este endereço não é um site de clube com a app Vana Local.')
    }
    if (!SUPPORTED_API_VERSIONS.includes(info.body.apiVersion)) throw new Error('Atualiza a app: o site do clube usa uma versão mais nova.')

    // Uma chave nova em cada ligação (o site recusa a mesma chave duas vezes).
    const keys = generateDeviceKeys()
    let res: { status: number; body: unknown }
    try {
      res = await this.post(`${site}/api/app-local/conta/pedir`, { chavePublica: keys.publicKey, nomeDispositivo: deviceName, appVersion: this.deps.appVersion })
    } catch {
      throw new Error('Sem ligação ao site do clube.')
    }
    const b = res.body as { codigo?: string; expiraEm?: string; urlLigacao?: string; erro?: string } | null
    if (res.status === 404) throw new Error('O site do clube ainda não tem esta opção. Fala com a coordenação.')
    if (res.status !== 200 || !b?.codigo || !b.urlLigacao || !b.expiraEm) throw new Error(b?.erro ?? 'O site não deu um código.')

    this.cancel()
    this.save({
      site,
      clube: info.body.clube,
      deviceName,
      publicKey: keys.publicKey,
      privateKeyEnc: (await this.deps.secrets.encrypt(keys.privateKeyDer)).toString('base64'),
      linkId: null,
      nome: null,
      cargo: null,
      revoked: false,
      lastCheckAt: null,
      lastError: null,
    })
    this.pending = { codigo: b.codigo, expiraEm: b.expiraEm, urlLigacao: b.urlLigacao, timer: null }
    this.pending.timer = setInterval(() => { this.poll().catch(() => {}) }, POLL_MS)
    this.deps.openExternal(b.urlLigacao)
    this.deps.onChange?.()
    return this.publicStatus()
  }

  cancel() {
    if (this.pending?.timer) clearInterval(this.pending.timer)
    this.pending = null
    const l = this.link
    if (l && !l.linkId) this.save(null)
    this.deps.onChange?.()
  }

  /** Pergunta ao site se o membro já confirmou o código. */
  async poll(): Promise<void> {
    const p = this.pending
    const l = this.link
    if (!p || !l || l.linkId) return
    if (Date.parse(p.expiraEm) <= Date.now()) return this.stopPolling('O código expirou. Pede um novo.')
    let res: { status: number; body: unknown }
    try {
      res = await this.getJson(`${l.site}/api/app-local/conta/estado?codigo=${encodeURIComponent(p.codigo)}`)
    } catch {
      return // sem net: tenta outra vez daqui a 3 s
    }
    const b = res.body as { estado?: string; ligacaoId?: string } | null
    if (b?.estado === 'approved' && b.ligacaoId) {
      if (p.timer) clearInterval(p.timer)
      this.pending = null
      this.save({ ...l, linkId: b.ligacaoId })
      await this.check()
      this.startTimer()
    } else if (b?.estado === 'rejected') {
      this.stopPolling('O pedido foi recusado no site.')
    } else if (b?.estado === 'expired' || b?.estado === 'unknown') {
      this.stopPolling('O código expirou. Pede um novo.')
    }
  }

  private stopPolling(message: string) {
    if (this.pending?.timer) clearInterval(this.pending.timer)
    if (this.pending) this.pending = { ...this.pending, timer: null, failed: message }
    this.deps.onChange?.()
  }

  // ── Confirmar ────────────────────────────────────────────────────────

  /** Confirma no site que a ligação ainda vale e atualiza o nome. Sem net fica o que havia. */
  async check(): Promise<void> {
    const l = this.link
    if (!l?.linkId || l.revoked) return
    let res: { status: number; body: unknown }
    try {
      res = await this.post(`${l.site}/api/app-local/conta/quem`, await this.signed(l, 'conta'))
    } catch {
      this.save({ ...l, lastError: 'Sem ligação ao site do clube.' })
      return
    }
    const b = res.body as { nome?: string; cargo?: string | null; erro?: string } | null
    if (res.status === 401 || res.status === 403) {
      this.markRevoked(l, b?.erro)
      return
    }
    if (res.status !== 200 || typeof b?.nome !== 'string') {
      this.save({ ...l, lastError: b?.erro ?? `O site respondeu ${res.status}.` })
      return
    }
    this.save({ ...l, nome: b.nome.slice(0, 80), cargo: typeof b.cargo === 'string' ? b.cargo : null, lastCheckAt: new Date().toISOString(), lastError: null })
    await this.refreshClubQuests().catch(() => {})
  }

  // ── VanaQuests do clube (Fase 6) ─────────────────────────────────────

  /** As quests partilhadas pelo clube da conta ligada (null sem conta ligada). */
  clubQuests(): ClubQuests | null {
    const l = this.link
    if (!l?.linkId || l.revoked) return null
    const c = getSetting<ClubQuests | null>(this.deps.db, CLUB_SETTING, null)
    return c && c.linkId === l.linkId ? c : null
  }

  getClubQuest(id: string): CommunityQuest | null {
    return this.clubQuests()?.quests.find((q) => q.id === id) ?? null
  }

  /** Descarrega as quests partilhadas pelo clube (só com a conta ligada). Sem net fica o que havia. */
  async refreshClubQuests(): Promise<ClubQuests | null> {
    const l = this.link
    if (!l?.linkId || l.revoked) return null
    let res: { status: number; body: unknown }
    try {
      res = await this.post(`${l.site}/api/app-local/conta/quests-do-clube`, await this.signed(l, 'quests-clube'))
    } catch {
      throw new Error('Sem ligação ao site do clube.')
    }
    const b = res.body as { clube?: { id?: unknown; nome?: unknown }; quests?: unknown; erro?: string } | null
    if (res.status === 401 || res.status === 403) {
      this.markRevoked(l, b?.erro)
      throw new Error(b?.erro ?? `Esta conta foi desligada deste ${HOST_DEVICE}.`)
    }
    if (res.status === 404) throw new Error('O site do clube ainda não tem esta opção.')
    if (res.status !== 200 || !Array.isArray(b?.quests)) throw new Error(b?.erro ?? `O site respondeu ${res.status}.`)
    const now = new Date().toISOString()
    const quests: CommunityQuest[] = []
    // O que vem do site passa pelas mesmas regras das quests da comunidade; o que não passa fica de fora.
    for (const raw of (b.quests as Record<string, unknown>[]).slice(0, 200)) {
      try {
        const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : ''
        const list = Array.isArray(raw.questions) ? (raw.questions as Record<string, unknown>[]).slice(0, 100) : []
        if (!title || typeof raw.id !== 'string' || list.length === 0) continue
        quests.push({
          id: raw.id,
          title,
          description: typeof raw.description === 'string' ? raw.description.slice(0, 500) : null,
          theme: typeof raw.theme === 'string' ? raw.theme : 'normal',
          created_at: now,
          updated_at: now,
          questions: list.map((x, i) => sanitizeQuestion(x, i, typeof x.id === 'string' ? x.id : undefined)),
        })
      } catch { /* quest inválida: ignora */ }
    }
    const clube = { id: String(b?.clube?.id ?? l.clube.id), nome: String(b?.clube?.nome ?? l.clube.nome) }
    const cache: ClubQuests = { linkId: l.linkId, clube, fetchedAt: now, quests }
    setSetting(this.deps.db, CLUB_SETTING, cache)
    this.deps.onChange?.()
    return cache
  }

  /** "Enviar ao clube": manda uma quest da comunidade para as sugestões do site. */
  async suggest(quest: CommunityQuest): Promise<string> {
    const l = this.link
    if (!l?.linkId || l.revoked) throw new Error('Liga primeiro a tua conta em Definições.')
    if (quest.questions.length === 0) throw new Error('A quest ainda não tem perguntas.')
    const body = {
      title: quest.title,
      description: quest.description,
      theme: quest.theme,
      questions: quest.questions.map(({ id: _id, question_order: _o, ...rest }) => rest),
    }
    let res: { status: number; body: unknown }
    try {
      res = await this.post(`${l.site}/api/app-local/conta/sugerir`, await this.signed(l, 'sugestao', { quest: body }))
    } catch {
      throw new Error('Sem ligação ao site do clube. A sugestão precisa de internet.')
    }
    const b = res.body as { titulo?: string; erro?: string } | null
    if (res.status === 401) {
      this.markRevoked(l, b?.erro)
      throw new Error(b?.erro ?? `Esta conta foi desligada deste ${HOST_DEVICE}.`)
    }
    if (res.status === 404) throw new Error('O site do clube ainda não aceita sugestões.')
    if (res.status !== 200) throw new Error(b?.erro ?? `O site respondeu ${res.status}.`)
    return b?.titulo ?? quest.title
  }

  startTimer() {
    if (this.timer) clearInterval(this.timer)
    this.timer = setInterval(() => { this.check().catch(() => {}) }, CHECK_EVERY_MS)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.pending?.timer) clearInterval(this.pending.timer)
  }

  // ── Desligar ─────────────────────────────────────────────────────────

  /** Desliga no site (se houver net) e esquece a conta e as chaves neste PC. */
  async unlink(): Promise<AccountPublicStatus> {
    const l = this.link
    this.cancel()
    if (l?.linkId && !l.revoked) {
      try { await this.post(`${l.site}/api/app-local/conta/desligar`, await this.signed(l, 'conta-desligar')) } catch { /* sem net: o membro pode desligar no perfil */ }
    }
    setSetting(this.deps.db, CLUB_SETTING, null)
    this.save(null)
    return this.publicStatus()
  }
}
