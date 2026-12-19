/**
 * Fila dos resultados dos jogos oficiais (fase 3).
 *
 *  - "Guardar prémios" num jogo oficial cria um lote (local_session_id, jogo, hora, quem
 *    jogou e todas as respostas), assinado já com a chave do PC e guardado no SQLite.
 *  - Sempre que o site responde, envia o que está na fila; se falhar, tenta outra vez com
 *    espera crescente (1, 2, 4, … até 60 min). O lote só sai da fila com "aplicado" ou
 *    "já aplicado". Rejeitados ficam visíveis com o motivo.
 *  - App desatualizada (426): não envia, avisa "Atualiza a app para enviar os pontos" e
 *    mantém a fila. Nada se apaga por expirar ou terminar a ativação.
 */
import type { DB } from './db'
import type { OfficialMode } from './official'
import type { ResultBatch } from '../shared/types'

interface Row {
  id: string
  game_id: string
  title: string
  site: string
  device_id: string
  played_at: string
  envelope: string
  status: 'pending' | 'rejected'
  reason: string | null
  attempts: number
  next_attempt_at: string
  created_at: string
}

export interface QueueStatus {
  pending: number
  rejected: { id: string; title: string; reason: string | null; played_at: string }[]
  needsUpdate: boolean
  lastError: string | null
  sending: boolean
}

const CHECK_EVERY_MS = 60_000
const MAX_BACKOFF_MS = 60 * 60 * 1000

export function backoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.max(0, attempts - 1))
}

export class ResultsQueue {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null
  private needsUpdate = false
  private lastError: string | null = null
  private readonly fetch: typeof fetch

  constructor(private db: DB, private official: OfficialMode, private opts: { onChange?: () => void; fetch?: typeof fetch } = {}) {
    this.fetch = opts.fetch ?? globalThis.fetch
  }

  /** No arranque envia logo tudo (sem esperar pelas esperas das tentativas antigas). */
  start() {
    this.timer ??= setInterval(() => { this.sendDue().catch(() => {}) }, CHECK_EVERY_MS)
    this.sendDue(true).catch(() => {})
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Novo lote (a partir do "Guardar prémios"). Repetir o mesmo jogo não cria outro. */
  async enqueue(batch: ResultBatch, title: string) {
    const { site, deviceId, envelope } = await this.official.signResults(batch)
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT OR IGNORE INTO results_queue (id, game_id, title, site, device_id, played_at, envelope, status, attempts, next_attempt_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)
    `).run(batch.local_session_id, batch.game_id, title, site, deviceId, batch.played_at, JSON.stringify(envelope), now, now)
    this.opts.onChange?.()
    this.sendDue(true).catch(() => {})
  }

  status(): QueueStatus {
    const pending = (this.db.prepare(`SELECT COUNT(*) AS n FROM results_queue WHERE status = 'pending'`).get() as { n: number }).n
    const rejected = this.db.prepare(`SELECT id, title, reason, played_at FROM results_queue WHERE status = 'rejected' ORDER BY created_at DESC`).all() as QueueStatus['rejected']
    return { pending, rejected, needsUpdate: this.needsUpdate, lastError: this.lastError, sending: !!this.running }
  }

  /** Esconder um lote rejeitado (já foi visto; o motivo fica no site, em Lotes rejeitados). */
  dismiss(id: string) {
    this.db.prepare(`DELETE FROM results_queue WHERE id = ? AND status = 'rejected'`).run(id)
    this.opts.onChange?.()
  }

  /** Envia os lotes cuja espera já passou (`force` = "Enviar agora": ignora a espera). */
  sendDue(force = false): Promise<void> {
    this.running ??= this.doSend(force).finally(() => {
      this.running = null
      this.opts.onChange?.()
    })
    return this.running
  }

  private async doSend(force: boolean) {
    const now = new Date().toISOString()
    const rows = this.db.prepare(
      `SELECT * FROM results_queue WHERE status = 'pending' ${force ? '' : 'AND next_attempt_at <= ?'} ORDER BY created_at`
    ).all(...(force ? [] : [now])) as Row[]
    if (rows.length === 0) return
    // Ativação expirada (30 dias sem net)? Renova primeiro — o site só aceita lotes de PCs válidos.
    if (this.official.status() === 'expired') await this.official.sync().catch(() => {})

    for (const row of rows) {
      let res: Response
      try {
        res = await this.fetch(`${row.site}/api/app-local/resultados`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: row.envelope,
          signal: AbortSignal.timeout(30_000),
        })
      } catch {
        this.retryLater(row, 'Sem ligação ao site do clube.')
        continue
      }
      const body = (await res.json().catch(() => null)) as { estado?: string; erro?: string } | null
      if (res.ok && (body?.estado === 'aplicado' || body?.estado === 'ja-aplicado')) {
        this.db.prepare(`DELETE FROM results_queue WHERE id = ?`).run(row.id)
        this.needsUpdate = false
        this.lastError = null
        continue
      }
      if (res.status === 422 || body?.estado === 'rejeitado') {
        this.db.prepare(`UPDATE results_queue SET status = 'rejected', reason = ? WHERE id = ?`).run(body?.erro ?? 'Rejeitado pelo site.', row.id)
        continue
      }
      if (res.status === 426) {
        // App antiga: não insiste até atualizar.
        this.needsUpdate = true
        this.lastError = body?.erro ?? 'Atualiza a app para enviar os pontos.'
        return
      }
      this.retryLater(row, body?.erro ?? `O site respondeu ${res.status}.`)
    }
  }

  private retryLater(row: Row, reason: string) {
    const attempts = row.attempts + 1
    this.lastError = reason
    this.db.prepare(`UPDATE results_queue SET attempts = ?, reason = ?, next_attempt_at = ? WHERE id = ?`)
      .run(attempts, reason, new Date(Date.now() + backoffMs(attempts)).toISOString(), row.id)
  }
}
