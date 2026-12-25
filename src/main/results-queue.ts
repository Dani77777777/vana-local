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
 *  - Os jogos dos eventos nacionais usam a mesma fila (`mode = 'event'`), mas vão para o hub e
 *    comprimidos: com centenas de jogadores passam do tamanho que o servidor dele aceita.
 *  - Os do VanaDuelo (`mode = 'duel'`) entram sozinhos quando o jogo acaba e também vão para o hub.
 *  - Cada modo envia à parte: um site lento, em baixo ou que peça outra versão não atrasa os outros.
 */
import { gzipSync } from 'node:zlib'
import type { DB } from './db'
import type { OfficialMode } from './official'
import type { Duelistas } from './duelistas'
import type { RespostaJogo } from '../shared/duelo'
import type { ActivatedMode, FinishedDuel, QueueMode, ResultBatch } from '../shared/types'

interface Row {
  mode: QueueMode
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
const MODES: QueueMode[] = ['official', 'event', 'duel']
const PATH: Record<QueueMode, string> = { official: 'resultados', event: 'resultados', duel: 'vana-duelo/jogo' }

export function backoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.max(0, attempts - 1))
}

export class ResultsQueue {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Partial<Record<QueueMode, Promise<void>>> = {}
  /** O que o site de cada modo respondeu da última vez. */
  private last: Record<QueueMode, { needsUpdate: boolean; error: string | null }> = {
    official: { needsUpdate: false, error: null },
    event: { needsUpdate: false, error: null },
    duel: { needsUpdate: false, error: null },
  }
  private readonly fetch: typeof fetch

  constructor(private db: DB, private modes: Record<ActivatedMode, OfficialMode>, private opts: {
    onChange?: () => void
    fetch?: typeof fetch
    duel?: Pick<Duelistas, 'assinarJogo' | 'atualizarAssinatura' | 'marcarBloqueado'>
    /** O hub respondeu a um jogo do VanaDuelo. */
    onDuelAnswer?: (id: string, answer: RespostaJogo) => void
  } = {}) {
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
  async enqueue(batch: ResultBatch, title: string, mode: ActivatedMode) {
    this.insert({ id: batch.local_session_id, gameId: batch.game_id, title, playedAt: batch.played_at, mode }, await this.modes[mode].signResults(batch))
  }

  /** Um jogo do VanaDuelo que vale pontos. Repetir não faz mal: aqui e no hub conta o id do jogo. */
  async enqueueDuel({ jogo, contas }: FinishedDuel) {
    if (!this.opts.duel) return
    this.insert({ id: jogo.id, gameId: 'vana-duelo', title: 'VanaDuelo', playedAt: new Date(jogo.inicio).toISOString(), mode: 'duel' }, await this.opts.duel.assinarJogo(jogo, contas))
  }

  private insert(game: { id: string; gameId: string; title: string; playedAt: string; mode: QueueMode }, { site, deviceId, envelope }: { site: string; deviceId: string; envelope: unknown }) {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT OR IGNORE INTO results_queue (id, game_id, title, site, device_id, played_at, envelope, status, attempts, next_attempt_at, created_at, mode)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)
    `).run(game.id, game.gameId, game.title, site, deviceId, game.playedAt, JSON.stringify(envelope), now, now, game.mode)
    this.opts.onChange?.()
    this.sendDue(true).catch(() => {})
  }

  status(mode: QueueMode): QueueStatus {
    const pending = (this.db.prepare(`SELECT COUNT(*) AS n FROM results_queue WHERE status = 'pending' AND mode = ?`).get(mode) as { n: number }).n
    const rejected = this.db.prepare(`SELECT id, title, reason, played_at FROM results_queue WHERE status = 'rejected' AND mode = ? ORDER BY created_at DESC`).all(mode) as QueueStatus['rejected']
    return { pending, rejected, needsUpdate: this.last[mode].needsUpdate, lastError: this.last[mode].error, sending: !!this.running[mode] }
  }

  /** Esconder um lote rejeitado (já foi visto; o motivo fica no site, em Lotes rejeitados). */
  dismiss(id: string) {
    this.db.prepare(`DELETE FROM results_queue WHERE id = ? AND status = 'rejected'`).run(id)
    this.opts.onChange?.()
  }

  /** Envia os lotes cuja espera já passou (`force` = "Enviar agora": ignora a espera). */
  async sendDue(force = false): Promise<void> {
    await Promise.all(MODES.map((mode) => {
      this.running[mode] ??= this.doSend(mode, force).finally(() => {
        delete this.running[mode]
        this.opts.onChange?.()
      })
      return this.running[mode]
    }))
  }

  private async doSend(mode: QueueMode, force: boolean) {
    const now = new Date().toISOString()
    const rows = this.db.prepare(
      `SELECT * FROM results_queue WHERE status = 'pending' AND mode = ? ${force ? '' : 'AND next_attempt_at <= ?'} ORDER BY created_at`
    ).all(...(force ? [mode] : [mode, now])) as Row[]
    if (rows.length === 0) return
    // Ativação expirada (30 dias sem net)? Renova primeiro — o site só aceita lotes de PCs válidos.
    // Num evento não: o pacote expira de vez, e o hub aceita os jogos até 30 dias depois do fim.
    if (mode === 'official' && this.modes.official.status() === 'expired') await this.modes.official.sync().catch(() => {})

    const last = this.last[mode]
    const zip = mode === 'event'
    /** Sites que pedem uma app mais nova: os outros continuam. */
    const outdated = new Set<string>()
    for (const row of rows) {
      if (outdated.has(row.site)) continue
      let res: Response
      try {
        if (mode === 'duel' && this.opts.duel) row.envelope = JSON.stringify(await this.opts.duel.atualizarAssinatura(JSON.parse(row.envelope)))
        res = await this.fetch(`${row.site}/api/app-local/${PATH[mode]}`, {
          method: 'POST',
          headers: { 'content-type': zip ? 'application/gzip' : 'application/json' },
          body: zip ? new Uint8Array(gzipSync(row.envelope)) : row.envelope,
          signal: AbortSignal.timeout(zip ? 90_000 : 30_000),
        })
      } catch {
        this.retryLater(row, mode === 'official' ? 'Sem ligação ao site do clube.' : 'Sem ligação ao hub nacional.')
        continue
      }
      const body = (await res.json().catch(() => null)) as { estado?: string; erro?: string; contas?: unknown } | null
      if (res.ok && (body?.estado === 'aplicado' || body?.estado === 'ja-aplicado')) {
        this.db.prepare(`DELETE FROM results_queue WHERE id = ?`).run(row.id)
        last.needsUpdate = false
        last.error = null
        if (mode === 'duel' && Array.isArray(body.contas)) this.opts.onDuelAnswer?.(row.id, { contas: body.contas })
        continue
      }
      // VanaDuelo: um aparelho bloqueado (403) ou que o hub não conhece (401) nunca mais envia estes jogos.
      const blocked = mode === 'duel' && (res.status === 401 || res.status === 403) && !!body?.erro
      if (res.status === 422 || body?.estado === 'rejeitado' || blocked) {
        const reason = body?.erro ?? 'Rejeitado pelo site.'
        this.db.prepare(`UPDATE results_queue SET status = 'rejected', reason = ? WHERE id = ?`).run(reason, row.id)
        if (mode === 'duel') this.opts.onDuelAnswer?.(row.id, { recusado: reason })
        if (mode === 'duel' && res.status === 403) this.opts.duel?.marcarBloqueado()
        continue
      }
      if (res.status === 426) {
        // App antiga: não insiste até atualizar.
        last.needsUpdate = true
        last.error = body?.erro ?? 'Atualiza a app para enviar os pontos.'
        outdated.add(row.site)
        continue
      }
      this.retryLater(row, body?.erro ?? `O site respondeu ${res.status}.`)
    }
  }

  private retryLater(row: Row, reason: string) {
    const attempts = row.attempts + 1
    this.last[row.mode].error = reason
    this.db.prepare(`UPDATE results_queue SET attempts = ?, reason = ?, next_attempt_at = ? WHERE id = ?`)
      .run(attempts, reason, new Date(Date.now() + backoffMs(attempts)).toISOString(), row.id)
  }
}
