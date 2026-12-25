import { beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { gunzipSync } from 'node:zlib'
import { ResultsQueue } from './results-queue'
import type { DB } from './db'
import type { OfficialMode } from './official'
import type { ActivatedMode, ResultBatch } from '../shared/types'
import type { RespostaJogo } from '../shared/duelo'

const SITE = { official: 'https://clube.pt', event: 'https://hub.pt' }
let db: DB
let sent: { url: string; type: string; body: string }[]
let reply: (url: string) => Response | Promise<Response>
let answers: [string, RespostaJogo][]
let blocked: number

/** Só o que a fila usa: assinar o lote e saber se a ativação do clube expirou. */
const mode = (kind: ActivatedMode) => ({
  status: () => 'active',
  signResults: async (lote: ResultBatch) => ({ site: SITE[kind], deviceId: 'pc', envelope: { dados: JSON.stringify(lote), assinatura: 'x' } }),
}) as unknown as OfficialMode
const batch = (id: string) => ({ local_session_id: id, game_id: 'vana-quest', played_at: '2027-07-10T10:00:00Z', content_ids: [], participants: [], actions: [] }) as ResultBatch
const ok = () => Response.json({ estado: 'aplicado' })

function queue() {
  return new ResultsQueue(db, { official: mode('official'), event: mode('event') }, {
    fetch: (async (url: string, init: RequestInit) => {
      const type = (init.headers as Record<string, string>)['content-type']
      sent.push({ url, type, body: type === 'application/gzip' ? gunzipSync(init.body as Uint8Array).toString() : String(init.body) })
      return reply(url)
    }) as typeof fetch,
    duel: {
      assinarJogo: async (jogo, contas) => ({ site: SITE.event, deviceId: 'chave', envelope: { dados: JSON.stringify({ jogo, contas }), assinatura: 'x' } }),
      atualizarAssinatura: async (e) => e,
      marcarBloqueado: () => { blocked++ },
    },
    onDuelAnswer: (id, a) => { answers.push([id, a]) },
  })
}
/** Espera pelo envio que o enqueue começa. */
const settle = async (q: ResultsQueue) => { await q.sendDue(true); await q.sendDue(true) }

beforeEach(() => {
  const d = new Database(':memory:')
  // A tabela como ficava na versão anterior da app, com um jogo do clube por enviar.
  d.exec(`CREATE TABLE results_queue (id TEXT PRIMARY KEY, game_id TEXT NOT NULL, title TEXT NOT NULL, site TEXT NOT NULL, device_id TEXT NOT NULL, played_at TEXT NOT NULL, envelope TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', reason TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, created_at TEXT NOT NULL)`)
  d.exec(`INSERT INTO results_queue VALUES ('antigo', 'vana-quest', 'Do clube', '${SITE.official}', 'pc', '2026', '{"dados":"antigo","assinatura":"x"}', 'pending', NULL, 0, '2026', '2026')`)
  d.exec("ALTER TABLE results_queue ADD COLUMN mode TEXT NOT NULL DEFAULT 'official'")
  db = d as unknown as DB
  sent = []
  reply = ok
  answers = []
  blocked = 0
})

describe('fila dos resultados', () => {
  test('cada jogo vai para o seu site: o do evento comprimido, o do clube como antes', async () => {
    const q = queue()
    await q.enqueue(batch('evento'), 'Do evento', 'event')
    await settle(q)
    expect(sent.map((s) => [s.url, s.type])).toEqual([
      ['https://clube.pt/api/app-local/resultados', 'application/json'],
      ['https://hub.pt/api/app-local/resultados', 'application/gzip'],
    ])
    expect(JSON.parse(JSON.parse(sent[1].body).dados).local_session_id).toBe('evento')
    expect([q.status('official').pending, q.status('event').pending]).toEqual([0, 0])
  })

  test('se o hub pedir uma app mais nova, os jogos do clube continuam a ser enviados', async () => {
    reply = (url) => (url.startsWith(SITE.event) ? Response.json({ erro: 'Atualiza a app.' }, { status: 426 }) : ok())
    const q = queue()
    db.prepare("UPDATE results_queue SET created_at = '2099' WHERE id = 'antigo'").run() // o do evento vai primeiro
    await q.enqueue(batch('evento'), 'Do evento', 'event')
    await settle(q)
    expect(q.status('official')).toMatchObject({ pending: 0, needsUpdate: false })
    expect(q.status('event')).toMatchObject({ pending: 1, needsUpdate: true, lastError: 'Atualiza a app.' })
  })

  test('uma recusa fica visível só no modo dela; uma falha fica para tentar outra vez', async () => {
    reply = (url) => (url.startsWith(SITE.event) ? Response.json({ estado: 'rejeitado', erro: 'Fora do prazo.' }, { status: 422 }) : Response.json({}, { status: 500 }))
    const q = queue()
    await q.enqueue(batch('evento'), 'Do evento', 'event')
    await settle(q)
    expect(q.status('event').rejected.map((r) => r.reason)).toEqual(['Fora do prazo.'])
    expect(q.status('official')).toMatchObject({ pending: 1, rejected: [] })
  })

  const duel = (id: string) => ({ jogo: { id, inicio: Date.parse('2027-07-10T10:00:00Z') }, contas: { j1: 'c1' } })

  test('VanaDuelo: vai para o caminho dele, e a resposta do hub chega à sala; repetir não duplica', async () => {
    reply = (url) => (url.includes('vana-duelo') ? Response.json({ estado: 'aplicado', contas: [{ conta: 'c1', xp: 30, gold: 15, motivoTexto: null }] }) : ok())
    const q = queue()
    await Promise.all([q.enqueueDuel(duel('d1')), q.enqueueDuel(duel('d1'))])
    await settle(q)
    const mine = sent.filter((s) => s.url === 'https://hub.pt/api/app-local/vana-duelo/jogo')
    expect(mine).toHaveLength(1)
    expect(JSON.parse(JSON.parse(mine[0].body).dados)).toEqual(duel('d1'))
    expect(answers).toEqual([['d1', { contas: [{ conta: 'c1', xp: 30, gold: 15, motivoTexto: null }] }]])
    expect(q.status('duel')).toMatchObject({ pending: 0, rejected: [] })
  })

  test('VanaDuelo: um clube que não responde não atrasa os duelos, e um 426 só pára os duelos', async () => {
    let release = () => {}
    const slow = new Promise<void>((r) => { release = r })
    reply = async (url) => { if (url.startsWith(SITE.official)) await slow; return url.includes('vana-duelo') ? Response.json({ estado: 'aplicado', contas: [] }) : ok() }
    const q = queue()
    await q.enqueueDuel(duel('d1'))
    await new Promise((r) => setTimeout(r, 20))
    expect([q.status('duel').pending, q.status('official').pending]).toEqual([0, 1])
    release()
    reply = (url) => (url.includes('vana-duelo') ? Response.json({ erro: 'Atualiza.' }, { status: 426 }) : ok())
    await q.enqueueDuel(duel('d2'))
    await q.enqueue(batch('evento'), 'Do evento', 'event')
    await settle(q)
    expect(q.status('duel')).toMatchObject({ pending: 1, needsUpdate: true })
    expect(q.status('event')).toMatchObject({ pending: 0, needsUpdate: false })
  })

  test('VanaDuelo: recusado ou aparelho bloqueado não se repete; um 403 que não é do hub fica para depois', async () => {
    const q = queue()
    reply = () => new Response('<html>', { status: 403 })
    await q.enqueueDuel(duel('d1'))
    await settle(q)
    expect(q.status('duel')).toMatchObject({ pending: 1, rejected: [] })
    reply = () => Response.json({ erro: 'Este aparelho foi bloqueado no hub.' }, { status: 403 })
    await settle(q)
    expect(q.status('duel')).toMatchObject({ pending: 0, rejected: [{ id: 'd1', reason: 'Este aparelho foi bloqueado no hub.' }] })
    expect([answers, blocked]).toEqual([[['d1', { recusado: 'Este aparelho foi bloqueado no hub.' }]], 1])
  })
})
