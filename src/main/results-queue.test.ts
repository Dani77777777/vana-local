import { beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { gunzipSync } from 'node:zlib'
import { ResultsQueue } from './results-queue'
import type { DB } from './db'
import type { OfficialMode } from './official'
import type { ActivatedMode, ResultBatch } from '../shared/types'

const SITE = { official: 'https://clube.pt', event: 'https://hub.pt' }
let db: DB
let sent: { url: string; type: string; body: string }[]
let reply: (url: string) => Response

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
})
