import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync, sign, createPublicKey, verify } from 'node:crypto'
import {
  checkPin, compareVersions, generateDeviceKeys, hashPin, isValidPin, normalizeSiteUrl, pinLockoutMs, readPackage, signRequest, verifyEnvelope,
} from './official-core'

/** O "site": assina como o desbravadores-abrantes (texto JSON, Ed25519). */
function site() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const pub = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
  return { pub, envelope: (obj: unknown) => { const dados = JSON.stringify(obj); return { dados, assinatura: sign(null, Buffer.from(dados), privateKey).toString('base64') } } }
}

const pack = (deviceId: string) => ({
  versao: 1, apiVersion: 1,
  clube: { id: 'abrantes', nome: 'Desbravadores de Abrantes', logoDataUrl: null },
  membros: [{ id: 'm1', nome: 'Ana Costa', avatarDataUrl: null }],
  jogosAtivos: ['vana-quest'], definicoes: {},
  conteudo: { 'vana-quest': [], 'vana-espada': [], 'vana-sketch': [], 'vana-words': [] },
  epoca: { inicio: null, proximoReset: null },
  ativacao: { dispositivoId: deviceId, coordenadorId: 'c', coordenadorNome: 'Coord', emitidoEm: '2026-12-18T00:00:00Z', expiraEm: '2027-01-17T00:00:00Z' },
  geradoEm: '2026-12-18T00:00:00Z',
})

describe('modo Oficial — assinaturas e pacote', () => {
  test('pacote assinado pelo clube é aceite', () => {
    const s = site()
    expect(readPackage(s.envelope(pack('pc-1')), s.pub, 'pc-1')?.clube.nome).toBe('Desbravadores de Abrantes')
  })

  test('pacote alterado à mão (ex.: "oficial") fica de fora — continua tudo Comunidade', () => {
    const s = site()
    const env = s.envelope(pack('pc-1'))
    expect(readPackage({ ...env, dados: env.dados.replace('Ana Costa', 'Intruso') }, s.pub, 'pc-1')).toBeNull()
  })

  test('pacote de outra chave (site falso) ou de outro PC é recusado', () => {
    const real = site()
    const fake = site()
    expect(readPackage(fake.envelope(pack('pc-1')), real.pub, 'pc-1')).toBeNull()
    expect(readPackage(real.envelope(pack('pc-2')), real.pub, 'pc-1')).toBeNull()
    expect(verifyEnvelope({ dados: 'x' }, real.pub)).toBeNull()
  })

  test('pedido assinado pelo PC verifica-se com a chave pública que foi para o site', () => {
    const k = generateDeviceKeys()
    const req = signRequest(k.privateKeyDer, { tipo: 'pacote', dispositivoId: 'pc-1' })
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(k.publicKey, 'base64').toString('base64url') }, format: 'jwk' })
    expect(verify(null, Buffer.from(req.dados), key, Buffer.from(req.assinatura, 'base64'))).toBe(true)
    expect(Buffer.from(k.publicKey, 'base64')).toHaveLength(32)
  })
})

describe('modo Oficial — PIN local e outros', () => {
  test('PIN: 4 a 6 algarismos, guardado só como hash', () => {
    expect(isValidPin('1234')).toBe(true)
    expect(isValidPin('123')).toBe(false)
    expect(isValidPin('1234567')).toBe(false)
    expect(isValidPin('12a4')).toBe(false)
    const h = hashPin('4821')
    expect(h).not.toContain('4821')
    expect(checkPin('4821', h)).toBe(true)
    expect(checkPin('4822', h)).toBe(false)
    expect(checkPin('4821', null)).toBe(false)
  })

  test('depois de 5 PINs errados espera cada vez mais', () => {
    expect(pinLockoutMs(4)).toBe(0)
    expect(pinLockoutMs(5)).toBe(30_000)
    expect(pinLockoutMs(6)).toBe(60_000)
    expect(pinLockoutMs(30)).toBe(600_000)
  })

  test('site do clube: só https (http só em localhost, fora da app instalada)', () => {
    expect(normalizeSiteUrl('https://desbravadores-abrantes.vercel.app/qualquer', false)).toBe('https://desbravadores-abrantes.vercel.app')
    expect(normalizeSiteUrl('http://site.pt', false)).toBeNull()
    expect(normalizeSiteUrl('http://127.0.0.1:4000', false)).toBeNull()
    expect(normalizeSiteUrl('http://127.0.0.1:4000', true)).toBe('http://127.0.0.1:4000')
    expect(normalizeSiteUrl('isto não é um url', true)).toBeNull()
  })

  test('versões', () => {
    expect(compareVersions('0.2.0', '0.2.0')).toBe(0)
    expect(compareVersions('0.1.9', '0.2.0')).toBe(-1)
  })
})
