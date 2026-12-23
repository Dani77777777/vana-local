/**
 * Modo Oficial — regras puras (sem Electron), para se poderem testar.
 *
 *  - Chave do PC: par Ed25519 gerado na ativação. Só a pública vai para o site; a
 *    privada fica cifrada no disco (safeStorage) e assina os pedidos da app.
 *  - Chave do clube: a pública vem de GET /api/app-local/info na ativação e fica
 *    "presa": o pacote só é aceite se a assinatura for dessa chave.
 *  - PIN local: 4–6 dígitos, guardado só como hash (scrypt). Nunca sai do PC.
 *
 * Formatos combinados com o site: desbravadores-abrantes/types/app-local.ts.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, scryptSync, sign, timingSafeEqual, verify } from 'node:crypto'

/** Versões da API do site que esta app sabe usar. */
export const SUPPORTED_API_VERSIONS = [1]
/** Quanto tempo o conteúdo oficial fica desbloqueado depois de escrever o PIN. */
export const UNLOCK_MS = 30 * 60 * 1000

export interface SiteInfo {
  app: 'vana-local'
  apiVersion: number
  versaoMinimaApp: string
  clube: { id: string; nome: string }
  chavePublica: string
  /** Só o hub nacional o manda: aqui ativam-se eventos, não clubes. */
  tipo?: string
}

export interface PacoteQuestion {
  id: string
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_option: string
  explanation: string | null
  time_seconds: number
  points_multiplier: number
  question_order: number
}

export interface PacoteOficial {
  versao: 1
  apiVersion: number
  clube: { id: string; nome: string; logoDataUrl: string | null }
  /** No pacote de um evento: `id` é o da inscrição, e cada pessoa traz a classe e o núcleo. */
  membros: { id: string; nome: string; avatarDataUrl: string | null; classe?: string; nucleoId?: string }[]
  jogosAtivos: string[]
  definicoes: Record<string, unknown>
  conteudo: {
    'vana-quest': { id: string; title: string; description: string | null; theme: string; questions: PacoteQuestion[] }[]
    /** Versículos ativos com excerto (as colunas de vanaespada_verses). */
    'vana-espada': { id: string; book_id: number; chapter: number; verse_start: number; verse_end: number; excerpt: string | null; translation: string | null; difficulty: 'easy' | 'medium' | 'hard' }[]
    'vana-sketch': unknown[]
    'vana-words': string[]
  }
  /** Só no pacote de um evento nacional. */
  evento?: { id: string; nome: string; inicio: string; fim: string }
  nucleos?: { id: string; nome: string }[]
  epoca: { inicio: string | null; proximoReset: string | null }
  ativacao: { dispositivoId: string; coordenadorId: string | null; coordenadorNome: string | null; emitidoEm: string; expiraEm: string }
  geradoEm: string
}

export interface Envelope {
  dados: string
  assinatura: string
}

// ── Chaves ────────────────────────────────────────────────────────────

/** Gera o par de chaves do PC: pública em 32 bytes base64, privada em PKCS#8 DER base64. */
export function generateDeviceKeys(): { publicKey: string; privateKeyDer: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64'),
    privateKeyDer: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  }
}

/** Pedido assinado para o site: `{ dados, assinatura }` sobre o texto exato de `dados`. */
export function signRequest(privateKeyDer: string, body: Record<string, unknown>): Envelope {
  const key = createPrivateKey({ key: Buffer.from(privateKeyDer, 'base64'), format: 'der', type: 'pkcs8' })
  const dados = JSON.stringify(body)
  return { dados, assinatura: sign(null, Buffer.from(dados, 'utf8'), key).toString('base64') }
}

/** A assinatura do envelope é da chave pública do clube? Devolve o texto assinado ou null. */
export function verifyEnvelope(env: unknown, sitePublicKey: string): string | null {
  const e = env as Partial<Envelope> | null
  if (!e || typeof e.dados !== 'string' || typeof e.assinatura !== 'string') return null
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(sitePublicKey, 'base64').toString('base64url') }, format: 'jwk' })
    return verify(null, Buffer.from(e.dados, 'utf8'), key, Buffer.from(e.assinatura, 'base64')) ? e.dados : null
  } catch {
    return null
  }
}

/** Verifica e lê o pacote. Um pacote alterado (ou de outra chave) devolve null — fica tudo Comunidade. */
export function readPackage(env: unknown, sitePublicKey: string, deviceId: string): PacoteOficial | null {
  const text = verifyEnvelope(env, sitePublicKey)
  if (!text) return null
  let p: PacoteOficial
  try { p = JSON.parse(text) } catch { return null }
  if (p?.versao !== 1 || !SUPPORTED_API_VERSIONS.includes(p.apiVersion)) return null
  if (p.ativacao?.dispositivoId !== deviceId) return null
  if (!Array.isArray(p.membros) || !p.conteudo || !Array.isArray(p.conteudo['vana-quest'])) return null
  return p
}

export function isValidSiteInfo(x: unknown): x is SiteInfo {
  const i = x as SiteInfo | null
  return !!i && i.app === 'vana-local' && typeof i.apiVersion === 'number' && typeof i.chavePublica === 'string'
    && typeof i.versaoMinimaApp === 'string' && typeof i.clube?.id === 'string' && typeof i.clube?.nome === 'string'
}

// ── PIN local ─────────────────────────────────────────────────────────

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin)
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(pin, salt, 32)
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`
}

export function checkPin(pin: string, stored: string | null): boolean {
  if (!stored || !isValidPin(pin)) return false
  const [kind, saltB64, hashB64] = stored.split('$')
  if (kind !== 'scrypt' || !saltB64 || !hashB64) return false
  const expected = Buffer.from(hashB64, 'base64')
  const got = scryptSync(pin, Buffer.from(saltB64, 'base64'), expected.length)
  return timingSafeEqual(expected, got)
}

/** Depois de 5 PINs errados, espera cada vez mais (30 s, 60 s, …, no máximo 10 min). */
export function pinLockoutMs(failures: number): number {
  if (failures < 5) return 0
  return Math.min(10 * 60 * 1000, 30_000 * 2 ** (failures - 5))
}

// ── Outros ────────────────────────────────────────────────────────────

/** Endereço do site do clube: só https (http só para testes neste PC, fora da app instalada). */
export function normalizeSiteUrl(input: unknown, allowLocalHttp: boolean): string | null {
  if (typeof input !== 'string') return null
  let url: URL
  try { url = new URL(input.trim()) } catch { return null }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(allowLocalHttp && local && url.protocol === 'http:')) return null
  return `${url.protocol}//${url.host}`
}

/** Compara versões "1.2.10" > "1.2.9". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

export type OfficialStatus =
  | 'none' // nunca ativado (ou ativação terminada)
  | 'pending' // código à espera do coordenador
  | 'needs-pin' // aprovado: falta escolher o PIN local
  | 'active' // pronto a jogar em modo Oficial
  | 'expired' // 30 dias sem net: liga-te para renovar
  | 'revoked' // a coordenação revogou este PC
  | 'needs-update' // a app é mais antiga do que o site aceita
  | 'no-package' // ativado mas ainda sem pacote (sem net desde a aprovação)
