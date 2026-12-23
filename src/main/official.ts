/**
 * Modo Oficial: ativação por um coordenador, pacote oficial assinado, PIN local.
 *
 *  1. "Ativar modo Oficial": GET <site>/api/app-local/info (guarda a chave do clube),
 *     gera as chaves do PC, POST ativacao/pedir → código curto, abre o site no browser.
 *  2. Pergunta de 3 em 3 s se o coordenador já confirmou; depois descarrega o pacote.
 *  3. O coordenador escolhe o PIN local (só serve para o modo Oficial neste PC).
 *  4. Sempre que houver net (ao arrancar e de 30 em 30 min) volta a descarregar o pacote,
 *     o que renova a ativação. 30 dias sem net = expirado (o pacote é apagado; o modo
 *     Comunidade continua). Revogado no site = tudo apagado.
 *
 * Nada aqui guarda nem pede a palavra-passe da conta do coordenador.
 *
 * O modo Evento (`kind: 'event'`) é outra instância desta classe: fala com o hub nacional em vez
 * do site do clube e tem a sua própria identidade, chaves, PIN e pacote. Um PC do clube ativado
 * para um evento fica com as duas ativações, sem se tocarem.
 */
import { DEVICE_NAME_EXAMPLE, HOST_DEVICE } from '../shared/device'
import fs from 'node:fs'
import path from 'node:path'
import { getSetting, setSetting, type DB } from './db'
import { HUB_URL } from '../shared/constants'
import type { ActivatedMode } from '../shared/types'
import {
  SUPPORTED_API_VERSIONS, UNLOCK_MS, checkPin, compareVersions, generateDeviceKeys, hashPin, isValidPin,
  isValidSiteInfo, normalizeSiteUrl, pinLockoutMs, readPackage, signRequest,
  type OfficialStatus, type PacoteOficial,
} from './official-core'

/** Cifra no disco (safeStorage do Electron na app; outra coisa nos testes). */
export interface Secrets {
  encrypt(text: string): Promise<Buffer>
  decrypt(data: Buffer): Promise<string>
}

export interface OfficialDeps {
  /** 'official' = site do clube (por omissão) · 'event' = evento no hub nacional. */
  kind?: ActivatedMode
  db: DB
  dataDir: string
  appVersion: string
  secrets: Secrets
  /** Fora da app instalada aceita-se http://localhost (site de testes). */
  allowLocalHttp: boolean
  openExternal: (url: string) => void
  fetch?: typeof fetch
  onChange?: () => void
  /** O site respondeu com um pacote válido (há ligação): bom momento para enviar a fila. */
  onSynced?: () => void
}

/** O que fica guardado nas definições (a chave privada vai cifrada). */
interface Identity {
  site: string
  clube: { id: string; nome: string }
  sitePublicKey: string
  deviceName: string
  devicePublicKey: string
  devicePrivateKeyEnc: string
  deviceId: string | null
  pinHash: string | null
  revoked: boolean
  needsUpdate: boolean
  lastSyncAt: string | null
  lastError: string | null
  /** Modo Evento: fica depois de o pacote expirar, para se saber de que evento era. */
  evento?: { id: string; nome: string; inicio: string; fim: string } | null
}

interface Pending {
  codigo: string
  expiraEm: string
  urlAtivacao: string
  timer: ReturnType<typeof setInterval> | null
  failed?: string
}

export interface OfficialPublicStatus {
  status: OfficialStatus
  clube: { id: string; nome: string; site: string; logoDataUrl: string | null } | null
  deviceName: string | null
  coordenadorNome: string | null
  expiraEm: string | null
  lastSyncAt: string | null
  lastError: string | null
  pending: { codigo: string; expiraEm: string; urlAtivacao: string; failed?: string } | null
  unlocked: boolean
  pinLockedForMs: number
  /** Jogos ligados em Gestão → Jogos no site do clube. */
  jogosAtivos: string[]
  /** Modo Evento: o evento para que este PC foi ativado. */
  evento: { id: string; nome: string; inicio: string; fim: string } | null
}

/** Onde cada modo guarda a identidade (definições) e o pacote (ficheiro cifrado). */
const STORE = {
  official: { setting: 'official', file: 'pacote-oficial.bin', site: 'site do clube' },
  event: { setting: 'event', file: 'pacote-evento.bin', site: 'hub nacional' },
} as const
const SYNC_EVERY_MS = 30 * 60 * 1000
const POLL_MS = 3000

export class OfficialMode {
  private pack: PacoteOficial | null = null
  private pending: Pending | null = null
  private unlockedUntil = 0
  private pinFailures = 0
  private pinBlockedUntil = 0
  private syncTimer: ReturnType<typeof setInterval> | null = null
  private syncing: Promise<void> | null = null
  private readonly fetch: typeof fetch
  readonly kind: ActivatedMode
  private readonly store: (typeof STORE)[ActivatedMode]

  constructor(private deps: OfficialDeps) {
    this.kind = deps.kind ?? 'official'
    this.store = STORE[this.kind]
    this.fetch = deps.fetch ?? globalThis.fetch
  }

  /** Lê o pacote guardado (cifrado) — chamar uma vez no arranque, antes de usar. */
  async init() {
    await this.loadPackFromDisk()
    if (!this.pack) this.deleteEventRooms()
    this.deps.onChange?.()
  }

  // ── Estado ───────────────────────────────────────────────────────────

  private get identity(): Identity | null {
    return getSetting<Identity | null>(this.deps.db, this.store.setting, null)
  }

  private saveIdentity(id: Identity | null) {
    setSetting(this.deps.db, this.store.setting, id)
    this.deps.onChange?.()
  }

  private get packFile() {
    return path.join(this.deps.dataDir, this.store.file)
  }

  private async loadPackFromDisk() {
    const id = this.identity
    if (!id?.deviceId || !fs.existsSync(this.packFile)) return
    try {
      const env = JSON.parse(await this.deps.secrets.decrypt(fs.readFileSync(this.packFile)))
      this.pack = readPackage(env, id.sitePublicKey, id.deviceId)
    } catch {
      this.pack = null
    }
    this.dropIfExpired()
  }

  private deletePack() {
    this.pack = null
    try { fs.rmSync(this.packFile, { force: true }) } catch { /* ignora */ }
    this.deleteEventRooms()
  }

  /** As salas fechadas de um evento têm a lista de inscritos: saem com o pacote. A fila por enviar fica. */
  private deleteEventRooms() {
    if (this.kind === 'event') this.deps.db.prepare("DELETE FROM rooms WHERE mode = 'event' AND status = 'closed'").run()
  }

  /** 30 dias sem net (ou 2 dias depois do evento): o pacote é apagado. Os resultados por enviar ficam. */
  private dropIfExpired() {
    if (this.pack && Date.parse(this.pack.ativacao.expiraEm) <= Date.now()) this.deletePack()
  }

  status(): OfficialStatus {
    if (this.pending && !this.identity?.deviceId) return 'pending'
    const id = this.identity
    if (!id?.deviceId) return 'none'
    if (id.revoked) return 'revoked'
    if (id.needsUpdate) return 'needs-update'
    this.dropIfExpired()
    if (!this.pack) return id.lastSyncAt ? 'expired' : 'no-package'
    if (!id.pinHash) return 'needs-pin'
    return 'active'
  }

  publicStatus(): OfficialPublicStatus {
    const id = this.identity
    const status = this.status()
    return {
      status,
      clube: id ? { ...id.clube, site: id.site, logoDataUrl: this.pack?.clube.logoDataUrl ?? null } : null,
      deviceName: id?.deviceName ?? null,
      coordenadorNome: this.pack?.ativacao.coordenadorNome ?? null,
      expiraEm: this.pack?.ativacao.expiraEm ?? null,
      lastSyncAt: id?.lastSyncAt ?? null,
      lastError: id?.lastError ?? null,
      pending: this.pending ? { codigo: this.pending.codigo, expiraEm: this.pending.expiraEm, urlAtivacao: this.pending.urlAtivacao, failed: this.pending.failed } : null,
      unlocked: this.isUnlocked(),
      pinLockedForMs: Math.max(0, this.pinBlockedUntil - Date.now()),
      jogosAtivos: status === 'active' ? this.pack?.jogosAtivos ?? [] : [],
      evento: this.pack?.evento ?? id?.evento ?? null,
    }
  }

  /** O pacote só para o servidor local (salas, fotos); nunca sai inteiro para a interface. */
  package(): PacoteOficial | null {
    return this.status() === 'active' ? this.pack : null
  }

  /** Para as fotos dos membros e o logo (servidos aos ecrãs por URL, não dentro do estado). */
  packageForImages(): PacoteOficial | null {
    return this.pack
  }

  // ── Rede ─────────────────────────────────────────────────────────────

  private async getJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
    const res = await this.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
    const body = await res.json().catch(() => null)
    return { status: res.status, body }
  }

  private async post(url: string, body: unknown) {
    return this.getJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  }

  // ── Ativação ─────────────────────────────────────────────────────────

  async startActivation(siteInput: unknown, deviceNameInput: unknown): Promise<OfficialPublicStatus> {
    // O hub é sempre o mesmo; só fora da app instalada se pode usar outro (testes, VANA_HUB_URL).
    const event = this.kind === 'event'
    const hub = (this.deps.allowLocalHttp && (siteInput || process.env.VANA_HUB_URL)) || HUB_URL
    const site = normalizeSiteUrl(event ? hub : siteInput, this.deps.allowLocalHttp)
    if (!site) throw new Error('Endereço do site inválido (tem de começar por https://).')
    const deviceName = typeof deviceNameInput === 'string' ? deviceNameInput.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    if (!deviceName) throw new Error(`Escreve o nome deste ${HOST_DEVICE} (ex.: "${DEVICE_NAME_EXAMPLE}").`)
    if (this.identity?.deviceId) throw new Error(`Este ${HOST_DEVICE} já está ativado. Termina a ativação primeiro.`)

    let info: { status: number; body: unknown }
    try {
      info = await this.getJson(`${site}/api/app-local/info`)
    } catch {
      throw new Error(event ? 'Sem ligação ao hub nacional. Confirma a internet.' : 'Sem ligação ao site do clube. Confirma a internet e o endereço.')
    }
    if (info.status !== 200 || !isValidSiteInfo(info.body)) {
      throw new Error((info.body as { erro?: string } | null)?.erro ?? 'Este endereço não é um site de clube com a app Vana Local.')
    }
    const si = info.body
    if ((si.tipo === 'evento') !== event) {
      throw new Error(event ? 'Este endereço não é o hub nacional.' : 'Este endereço é o do hub nacional. Usa «Evento nacional» no ecrã inicial.')
    }
    if (!SUPPORTED_API_VERSIONS.includes(si.apiVersion)) throw new Error(`Atualiza a app: o ${this.store.site} usa uma versão mais nova.`)
    if (compareVersions(this.deps.appVersion, si.versaoMinimaApp) < 0) throw new Error(`Atualiza a app (o site pede a versão ${si.versaoMinimaApp} ou mais nova).`)

    const keys = generateDeviceKeys()
    const res = await this.post(`${site}/api/app-local/ativacao/pedir`, {
      chavePublica: keys.publicKey,
      nomeDispositivo: deviceName,
      appVersion: this.deps.appVersion,
    })
    const b = res.body as { codigo?: string; expiraEm?: string; urlAtivacao?: string; erro?: string } | null
    if (res.status !== 200 || !b?.codigo || !b.urlAtivacao || !b.expiraEm) throw new Error(b?.erro ?? 'O site não deu um código de ativação.')

    this.cancelActivation()
    this.saveIdentity({
      site,
      clube: si.clube,
      sitePublicKey: si.chavePublica,
      deviceName,
      devicePublicKey: keys.publicKey,
      devicePrivateKeyEnc: (await this.deps.secrets.encrypt(keys.privateKeyDer)).toString('base64'),
      deviceId: null,
      pinHash: null,
      revoked: false,
      needsUpdate: false,
      lastSyncAt: null,
      lastError: null,
    })
    this.pending = { codigo: b.codigo, expiraEm: b.expiraEm, urlAtivacao: b.urlAtivacao, timer: null }
    this.pending.timer = setInterval(() => { this.pollActivation().catch(() => {}) }, POLL_MS)
    this.deps.openExternal(b.urlAtivacao)
    this.deps.onChange?.()
    return this.publicStatus()
  }

  cancelActivation() {
    if (this.pending?.timer) clearInterval(this.pending.timer)
    this.pending = null
    const id = this.identity
    if (id && !id.deviceId) this.saveIdentity(null)
    this.deps.onChange?.()
  }

  /** Pergunta ao site se o coordenador já confirmou o código. */
  async pollActivation(): Promise<void> {
    const p = this.pending
    const id = this.identity
    if (!p || !id || id.deviceId) return
    if (Date.parse(p.expiraEm) <= Date.now()) {
      this.stopPolling('O código expirou. Pede um novo.')
      return
    }
    let res: { status: number; body: unknown }
    try {
      res = await this.getJson(`${id.site}/api/app-local/ativacao/estado?codigo=${encodeURIComponent(p.codigo)}`)
    } catch {
      return // sem net: tenta outra vez daqui a 3 s
    }
    const b = res.body as { estado?: string; dispositivoId?: string } | null
    if (b?.estado === 'approved' && b.dispositivoId) {
      if (p.timer) clearInterval(p.timer)
      this.pending = null
      this.saveIdentity({ ...id, deviceId: b.dispositivoId })
      await this.sync()
      this.startSyncTimer()
    } else if (b?.estado === 'rejected') {
      this.stopPolling(this.kind === 'event' ? 'O pedido foi recusado.' : 'O coordenador recusou o pedido.')
    } else if (b?.estado === 'expired' || b?.estado === 'unknown') {
      this.stopPolling('O código expirou. Pede um novo.')
    }
  }

  private stopPolling(message: string) {
    if (this.pending?.timer) clearInterval(this.pending.timer)
    if (this.pending) this.pending = { ...this.pending, timer: null, failed: message }
    this.deps.onChange?.()
  }

  // ── PIN local ────────────────────────────────────────────────────────

  setPin(pin: unknown) {
    const id = this.identity
    if (!id?.deviceId) throw new Error(`Este ${HOST_DEVICE} ainda não está ativado.`)
    if (id.pinHash) throw new Error('O PIN já foi escolhido.')
    if (!isValidPin(pin)) throw new Error('O PIN tem de ter 4 a 6 algarismos.')
    this.saveIdentity({ ...id, pinHash: hashPin(pin) })
    this.unlockedUntil = Date.now() + UNLOCK_MS
  }

  unlock(pin: unknown): boolean {
    const now = Date.now()
    if (now < this.pinBlockedUntil) throw new Error('Demasiadas tentativas. Espera um bocadinho.')
    const ok = typeof pin === 'string' && checkPin(pin, this.identity?.pinHash ?? null)
    if (!ok) {
      this.pinFailures++
      this.pinBlockedUntil = now + pinLockoutMs(this.pinFailures)
      this.deps.onChange?.()
      return false
    }
    this.pinFailures = 0
    this.pinBlockedUntil = 0
    this.unlockedUntil = now + UNLOCK_MS
    this.deps.onChange?.()
    return true
  }

  lock() {
    this.unlockedUntil = 0
    this.deps.onChange?.()
  }

  isUnlocked() {
    return Date.now() < this.unlockedUntil && !!this.identity?.pinHash
  }

  // ── Sincronização ────────────────────────────────────────────────────

  startSyncTimer() {
    if (this.syncTimer) return
    this.syncTimer = setInterval(() => { this.sync().catch(() => {}) }, SYNC_EVERY_MS)
  }

  stop() {
    if (this.syncTimer) clearInterval(this.syncTimer)
    if (this.pending?.timer) clearInterval(this.pending.timer)
  }

  /** Descarrega o pacote (renova a ativação). Sem net não faz mal: fica o que havia. */
  sync(): Promise<void> {
    this.syncing ??= this.doSync().finally(() => { this.syncing = null })
    return this.syncing
  }

  private async doSync() {
    const id = this.identity
    if (!id?.deviceId || id.revoked) return
    const privateKeyDer = await this.deps.secrets.decrypt(Buffer.from(id.devicePrivateKeyEnc, 'base64'))
    const req = signRequest(privateKeyDer, {
      tipo: 'pacote',
      dispositivoId: id.deviceId,
      emitidoEm: new Date().toISOString(),
      appVersion: this.deps.appVersion,
    })
    let res: { status: number; body: unknown }
    try {
      res = await this.post(`${id.site}/api/app-local/pacote`, req)
    } catch {
      this.saveIdentity({ ...id, lastError: `Sem ligação ao ${this.store.site}.` })
      return
    }
    const erro = (res.body as { erro?: string } | null)?.erro ?? null
    if (res.status === 403 || res.status === 401) {
      // Revogado (ou o site já não conhece este PC): apaga o conteúdo oficial.
      this.deletePack()
      this.saveIdentity({ ...id, revoked: true, lastError: erro })
      return
    }
    if (res.status === 426) {
      this.saveIdentity({ ...id, needsUpdate: true, lastError: erro })
      return
    }
    if (res.status !== 200) {
      this.saveIdentity({ ...id, lastError: erro ?? `O site respondeu ${res.status}.` })
      return
    }
    const pack = readPackage(res.body, id.sitePublicKey, id.deviceId)
    if (!pack) {
      // Assinatura errada: não se confia (pode não ser o site do clube).
      this.saveIdentity({ ...id, lastError: `O pacote não tem a assinatura do ${this.store.site}. Não foi usado.` })
      return
    }
    fs.mkdirSync(this.deps.dataDir, { recursive: true })
    fs.writeFileSync(this.packFile, await this.deps.secrets.encrypt(JSON.stringify(res.body)))
    this.pack = pack
    this.saveIdentity({ ...id, needsUpdate: false, lastSyncAt: new Date().toISOString(), lastError: null, clube: { id: pack.clube.id, nome: pack.clube.nome }, evento: pack.evento ?? null })
    this.deps.onSynced?.()
  }

  // ── Resultados (fase 3) ──────────────────────────────────────────────

  /**
   * Assina o lote de um jogo oficial com a chave do PC. Fica assinado já (e não na hora de
   * enviar), para se poder enviar mais tarde mesmo sem net ou depois de terminar a ativação.
   */
  async signResults(lote: unknown): Promise<{ site: string; deviceId: string; envelope: { dados: string; assinatura: string } }> {
    const id = this.identity
    if (!id?.deviceId) throw new Error(`Este ${HOST_DEVICE} não está ativado.`)
    const privateKeyDer = await this.deps.secrets.decrypt(Buffer.from(id.devicePrivateKeyEnc, 'base64'))
    const envelope = signRequest(privateKeyDer, { tipo: 'resultados', dispositivoId: id.deviceId, appVersion: this.deps.appVersion, lote })
    return { site: id.site, deviceId: id.deviceId, envelope }
  }

  // ── Terminar ─────────────────────────────────────────────────────────

  /** Apaga a ativação, as chaves, o PIN e o pacote. (Fase 3: os resultados por enviar ficam.) */
  terminate() {
    this.cancelActivation()
    if (this.syncTimer) clearInterval(this.syncTimer)
    this.syncTimer = null
    this.deletePack()
    this.unlockedUntil = 0
    this.saveIdentity(null)
  }
}
