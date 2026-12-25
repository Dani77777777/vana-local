import { beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { createPublicKey, verify } from 'node:crypto'
import { Duelistas } from './duelistas'
import type { DB } from './db'
import { HUB_URL } from '../shared/constants'

const config = { ligado: true, vitoria_xp: 30, vitoria_gold: 15, participacao_xp: 10, participacao_gold: 5, max_por_dia: 3 }
const conta = (id: string, nome: string | null, extra = {}) => ({ id, nome, classe: 'exploradores', nucleo: { id: 'n1', nome: 'Desbravadores de Braga' }, ganhaPontos: true, motivo: null, motivoTexto: null, ...extra })

let db: DB
let hub: { net: boolean; status: number; codigo: string; contas: ReturnType<typeof conta>[]; pedidos: { tipo: string; caminho: string; dados: Record<string, unknown> }[]; depoisDoEstado: (() => void) | null }
let mudancas: number

/** Um hub a fingir que confirma a assinatura de cada pedido, como o verdadeiro. */
const fetchHub = (async (url: string, init: RequestInit) => {
  if (!hub.net) throw new TypeError('fetch failed')
  expect(url.startsWith(`${HUB_URL}/api/app-local/vana-duelo/`)).toBe(true)
  const { dados, assinatura } = JSON.parse(String(init.body))
  const d = JSON.parse(dados)
  const chave = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(d.chavePublica, 'base64').toString('base64url') }, format: 'jwk' })
  expect(verify(null, Buffer.from(dados), chave, Buffer.from(assinatura, 'base64'))).toBe(true)
  const caminho = url.split('/').pop()!
  hub.pedidos.push({ tipo: d.tipo, caminho, dados: d })
  if (hub.status !== 200) return Response.json({ erro: 'Não.' }, { status: hub.status })
  if (caminho === 'ligar') return Response.json({ codigo: 'QX7-M4P', expiraEm: new Date(Date.now() + 600_000).toISOString(), url: `${HUB_URL}/app-local/jogar?codigo=QX7-M4P` })
  if (caminho === 'codigo') return Response.json(hub.codigo === 'approved' ? { estado: 'approved', conta: hub.contas[hub.contas.length - 1] } : { estado: hub.codigo })
  if (caminho === 'remover') { hub.contas = hub.contas.filter((c) => c.id !== d.conta); return Response.json({ ok: true }) }
  const r = Response.json({ agora: '', config, contas: hub.contas })
  hub.depoisDoEstado?.()
  return r
}) as typeof fetch

const novo = (appVersion = '1.2.0') => new Duelistas({
  db, appVersion, allowLocalHttp: false, fetch: fetchHub, onChange: () => { mudancas++ },
  secrets: { encrypt: async (t) => Buffer.from(`cifrado:${t}`), decrypt: async (b) => b.toString().replace('cifrado:', '') },
})
/** Passa por cima dos 2,5 s entre perguntas ao hub. */
const jaPassou = (d: Duelistas) => { for (const p of (d as unknown as { pedidos: Map<string, { visto: number }> }).pedidos.values()) p.visto = 0 }

async function ligar(d: Duelistas, c: ReturnType<typeof conta>, pin = '4821', nome?: string) {
  const { pedido } = await d.ligar()
  hub.contas = [...hub.contas.filter((x) => x.id !== c.id), c]
  hub.codigo = 'approved'
  jaPassou(d)
  expect(await d.ligacao(pedido)).toMatchObject({ estado: 'ligada', conta: { id: c.id } })
  d.escolherPin(pedido, pin, nome)
  hub.codigo = 'pending'
  await d.check()
  return pedido
}
const guardado = () => (db.prepare("SELECT value FROM settings WHERE key = 'vanaDuelo'").get() as { value: string } | null)?.value ?? ''
const erro = (fn: () => unknown) => { try { fn(); return '' } catch (e) { return (e as Error).message } }

beforeEach(() => {
  const d = new Database(':memory:')
  d.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  db = d as unknown as DB
  hub = { net: true, status: 200, codigo: 'pending', contas: [], pedidos: [], depoisDoEstado: null }
  mudancas = 0
})

describe('ligar uma conta', () => {
  test('código, confirmação no hub e PIN; nada de segredos à vista nem guardados em claro', async () => {
    const d = novo()
    const { pedido } = await d.ligar()
    expect(await d.ligacao(pedido)).toMatchObject({ estado: 'espera', codigo: 'QX7-M4P', semNet: false })
    // O mesmo telemóvel a pedir outra vez fica com o código que já tem.
    expect(await d.ligar(pedido)).toEqual({ pedido })
    expect(hub.pedidos.filter((p) => p.caminho === 'ligar')).toHaveLength(1)
    hub.contas = [conta('a', 'Lara G.')]
    hub.codigo = 'approved'
    jaPassou(d)
    expect(await d.ligacao(pedido)).toEqual({ estado: 'ligada', precisaNome: false, conta: { id: 'a', nome: 'Lara G.', classe: 'exploradores', nucleo: 'Desbravadores de Braga', temPin: false } })
    expect(erro(() => d.confirmar('a', '4821'))).toContain('Falta escolher o PIN')
    for (const mau of ['123', '12345', 'abcd', 1234, undefined]) expect(erro(() => d.escolherPin(pedido, mau, undefined))).toContain('4 algarismos')
    expect(d.escolherPin(pedido, '4821', undefined)).toEqual({ conta: 'a' })
    expect(d.confirmar('a', '4821')).toMatchObject({ id: 'a', nome: 'Lara G.', ganhaPontos: true })
    // O pedido só serve uma vez: ninguém muda o PIN de outra pessoa com ele.
    expect(erro(() => d.escolherPin(pedido, '0000', undefined))).toContain('já não existe')
    expect(guardado()).not.toContain('4821')
    expect(guardado()).toContain(Buffer.from('cifrado:').toString('base64').slice(0, 8))
    expect(JSON.stringify(d.publicStatus()) + JSON.stringify(d.paraSala())).not.toMatch(/privateKey|scrypt/)
  })

  test('o hub não sabe o nome: a pessoa escreve-o, e fica depois de atualizar', async () => {
    const d = novo()
    const { pedido } = await d.ligar()
    hub.contas = [conta('a', null, { ganhaPontos: false, motivo: 'coordenador', motivoTexto: 'Os coordenadores jogam sem ganhar pontos.' })]
    hub.codigo = 'approved'
    jaPassou(d)
    expect(await d.ligacao(pedido)).toMatchObject({ estado: 'ligada', precisaNome: true })
    expect(erro(() => d.escolherPin(pedido, '4821', ' '))).toContain('nome')
    d.escolherPin(pedido, '4821', '  Rui   P. ')
    await d.check()
    expect(d.publicStatus().contas).toMatchObject([{ nome: 'Rui P.', temPin: true, motivoTexto: 'Os coordenadores jogam sem ganhar pontos.' }])
  })

  test('recusado, expirado, sem internet e pedido desconhecido', async () => {
    const d = novo()
    hub.net = false
    await expect(d.ligar()).rejects.toThrow('Sem internet')
    hub.net = true
    const { pedido } = await d.ligar()
    hub.net = false
    jaPassou(d)
    expect(await d.ligacao(pedido)).toMatchObject({ estado: 'espera', semNet: true })
    hub.net = true
    hub.codigo = 'rejected'
    jaPassou(d)
    expect(await d.ligacao(pedido)).toMatchObject({ estado: 'falhou', erro: expect.stringContaining('recusado') })
    const outro = await d.ligar(pedido)
    expect(outro.pedido).not.toBe(pedido)
    hub.codigo = 'expired'
    jaPassou(d)
    expect(await d.ligacao(outro.pedido)).toMatchObject({ estado: 'falhou', erro: expect.stringContaining('expirou') })
    expect(await d.ligacao('inventado')).toMatchObject({ estado: 'falhou' })
  })

  test('quem se esqueceu do PIN liga outra vez: o antigo deixa de servir', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'), '1111')
    await ligar(d, conta('a', 'Lara G.'), '2222')
    expect(d.publicStatus().contas).toHaveLength(1)
    expect(erro(() => d.confirmar('a', '1111'))).toBe('PIN errado.')
    expect(d.confirmar('a', '2222').id).toBe('a')
  })
})

describe('PIN errado', () => {
  test('ao 5.º erro espera, cada vez mais, mesmo depois de reabrir a app; acertar limpa a conta', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'))
    await ligar(d, conta('b', 'Afonso R.'), '7777')
    for (let i = 0; i < 4; i++) expect(erro(() => d.confirmar('a', '0000'))).toBe('PIN errado.')
    expect(erro(() => d.confirmar('a', '0000'))).toContain('30 segundos')
    const reaberta = novo('1.2.0')
    expect(erro(() => reaberta.confirmar('a', '4821'))).toContain('Demasiados erros')
    // Só essa conta é que espera.
    expect(reaberta.confirmar('b', '7777').id).toBe('b')
    const passou = () => db.prepare('UPDATE settings SET value = ?').run(guardado().replace(/"bloqueadaAte":\d+/g, '"bloqueadaAte":1'))
    passou()
    expect(erro(() => reaberta.confirmar('a', '0000'))).toContain('60 segundos')
    passou()
    expect(reaberta.confirmar('a', '4821').id).toBe('a')
    expect(erro(() => reaberta.confirmar('a', '0000'))).toBe('PIN errado.')
  })
})

describe('o que o hub manda', () => {
  test('desligada no hub desaparece; sem internet fica o último estado; a de fora entra sem PIN', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'))
    await ligar(d, conta('b', 'Afonso R.'))
    hub.contas = [conta('b', 'Afonso R.', { ganhaPontos: false, motivo: 'nao_investido', motivoTexto: 'Só os investidos ganham XP e Gold.' }), conta('c', 'Inês P.')]
    hub.net = false
    await d.check()
    expect(d.publicStatus()).toMatchObject({ config, lastError: expect.stringContaining('Sem ligação') })
    expect(d.publicStatus().contas.map((c) => c.id)).toEqual(['a', 'b'])
    hub.net = true
    await d.check()
    expect(d.publicStatus().contas.map((c) => [c.id, c.temPin, c.ganhaPontos])).toEqual([['b', true, false], ['c', false, true]])
    expect(d.publicStatus().lastError).toBeNull()
  })

  test('uma resposta estragada não apaga nada', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'))
    const antes = d.publicStatus().contas
    for (const status of [500, 426, 400]) { hub.status = status; await d.check() }
    expect(d.publicStatus().contas).toEqual(antes)
    expect(d.publicStatus().config).toEqual(config)
  })

  test('uma conta ligada enquanto o hub respondia não se perde', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'))
    const { pedido } = await d.ligar()
    let ligada: Promise<unknown> | null = null
    // A resposta já foi feita sem a conta nova, que entra antes de ela chegar.
    hub.depoisDoEstado = () => {
      hub.depoisDoEstado = null
      hub.contas = [...hub.contas, conta('b', 'Afonso R.')]
      hub.codigo = 'approved'
      jaPassou(d)
      ligada = d.ligacao(pedido)
    }
    await d.check()
    await ligada
    expect(d.publicStatus().contas.map((c) => c.id).sort()).toEqual(['a', 'b'])
  })

  test('remover sem internet: sai já, não volta, e o hub fica a saber depois', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'))
    hub.net = false
    d.remover('a')
    await d.check()
    expect(d.publicStatus().contas).toEqual([])
    hub.net = true
    await d.check()
    expect(hub.pedidos.filter((p) => p.caminho === 'remover').map((p) => p.dados.conta)).toEqual(['a'])
    expect(d.publicStatus().contas).toEqual([])
    await d.check()
    expect(hub.pedidos.filter((p) => p.caminho === 'remover')).toHaveLength(1)
  })

  test('aparelho bloqueado no hub: sem contas, até «Começar de novo», que cria outra chave', async () => {
    const d = novo()
    await ligar(d, conta('a', 'Lara G.'))
    const chave = hub.pedidos[0].dados.chavePublica
    hub.status = 403
    await d.check()
    expect(d.publicStatus()).toMatchObject({ bloqueado: true, contas: [] })
    expect(d.paraSala().contas).toEqual([])
    expect(erro(() => d.confirmar('a', '4821'))).toContain('já não está ligada')
    await expect(d.ligar()).rejects.toThrow('bloqueado')
    hub.status = 200
    hub.contas = []
    d.recomecar()
    await d.ligar()
    expect(hub.pedidos[hub.pedidos.length - 1].dados.chavePublica).not.toBe(chave)
    expect(d.publicStatus()).toMatchObject({ bloqueado: false, contas: [] })
  })

  test('sem contas não fala com o hub ao arrancar, só ao abrir uma sala', async () => {
    const d = novo()
    await d.check()
    expect(hub.pedidos).toHaveLength(0)
    await d.check(true)
    expect(hub.pedidos.map((p) => p.caminho)).toEqual(['estado'])
    expect(d.paraSala()).toEqual({ config, contas: [] })
  })
})

test('um jogo que ficou na fila durante uma atualização assina-se com a versão nova', async () => {
  const antiga = novo('1.2.0')
  await ligar(antiga, conta('a', 'Lara G.'))
  const { envelope } = await antiga.assinarJogo({ id: 'j' }, { x: 'a' })
  expect(await antiga.atualizarAssinatura(envelope)).toBe(envelope)
  const outra = await novo('1.3.0').atualizarAssinatura(envelope)
  expect(JSON.parse(outra.dados)).toMatchObject({ tipo: 'vana-duelo-jogo', appVersion: '1.3.0', jogo: { id: 'j' }, contas: { x: 'a' } })
  expect(outra.assinatura).not.toBe(envelope.assinatura)
})
