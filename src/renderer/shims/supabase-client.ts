/**
 * Substituto de `@/utils/supabase/client` para os ecrãs copiados do site (VanaCamp).
 *
 * Em vez de ir à base de dados, responde a partir das tabelas que o servidor local envia
 * a este ecrã (`view.tables` — só as linhas que as regras de segurança do site deixam ver):
 *   - consultas: from(t).select().eq().neq().in().gte().lt().order().limit().maybeSingle()/single()
 *   - realtime: channel().on('postgres_changes', { event, table, filter }, cb) — os eventos
 *     saem da comparação entre o estado anterior e o novo (INSERT / UPDATE / DELETE por id)
 *   - broadcast `vc-present-cmd` (QR em grande no projetor) → ação `host:display`
 *   - auth.getUser() → o jogador deste telemóvel (o `user_id` da linha dele)
 *
 * Os ficheiros copiados ficam iguais aos do site; só o import muda de destino (vite.config.ts).
 */
import { getActiveRoom, onActiveRoomChange } from '@app/renderer/lib/room'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
type Tables = Record<string, Row[]>

function currentView(): { tables?: Tables; me?: { user_id: string | null } | null; display?: Row } | null {
  return (getActiveRoom()?.msg?.view as never) ?? null
}

// ── Consultas ─────────────────────────────────────────────────────────

type Filter = (r: Row) => boolean

type Res<D> = { data: D; error: null | { message: string } }

class Query implements PromiseLike<Res<Any[]>> {
  private filters: Filter[] = []
  private sorts: { col: string; asc: boolean }[] = []
  private max: number | null = null
  private mode: 'many' | 'single' | 'maybe' = 'many'
  constructor(private table: string) {}
  select(_cols?: string, _opts?: unknown) { return this }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this }
  neq(c: string, v: unknown) { this.filters.push((r) => r[c] !== v); return this }
  in(c: string, v: unknown[]) { this.filters.push((r) => v.includes(r[c])); return this }
  gte(c: string, v: string | number) { this.filters.push((r) => (r[c] as string | number) >= v); return this }
  gt(c: string, v: string | number) { this.filters.push((r) => (r[c] as string | number) > v); return this }
  lt(c: string, v: string | number) { this.filters.push((r) => (r[c] as string | number) < v); return this }
  lte(c: string, v: string | number) { this.filters.push((r) => (r[c] as string | number) <= v); return this }
  is(c: string, v: unknown) { this.filters.push((r) => (r[c] ?? null) === v); return this }
  order(col: string, opts: { ascending?: boolean } = {}) { this.sorts.push({ col, asc: opts.ascending !== false }); return this }
  limit(n: number) { this.max = n; return this }
  single() { this.mode = 'single'; return new OneRow(this) }
  maybeSingle() { this.mode = 'maybe'; return new OneRow(this) }

  run() {
    const rows = (currentView()?.tables?.[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)))
    for (const { col, asc } of [...this.sorts].reverse()) {
      rows.sort((a, b) => {
        const x = a[col] as string | number | null
        const y = b[col] as string | number | null
        const c = x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -1 : 1
        return asc ? c : -c
      })
    }
    const out = this.max !== null ? rows.slice(0, this.max) : rows
    if (this.mode === 'many') return { data: out.map((r) => ({ ...r })), error: null }
    if (this.mode === 'single' && out.length !== 1) return { data: null, error: { message: 'Nenhuma linha.' } }
    return { data: out[0] ? { ...out[0] } : null, error: null }
  }

  then<A = Res<Any[]>, B = never>(
    ok?: ((v: Res<Any[]>) => A | PromiseLike<A>) | null,
    ko?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return Promise.resolve(this.run() as Res<Any[]>).then(ok, ko)
  }
}

/** Resultado de `.single()` / `.maybeSingle()`: uma linha ou null. */
class OneRow implements PromiseLike<Res<Any | null>> {
  constructor(private q: Query) {}
  then<A = Res<Any | null>, B = never>(
    ok?: ((v: Res<Any | null>) => A | PromiseLike<A>) | null,
    ko?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return Promise.resolve(this.q.run() as Res<Any | null>).then(ok, ko)
  }
}

// ── Realtime ──────────────────────────────────────────────────────────

interface PgListener { event: string; table: string; filter?: string; cb: (p: { eventType: string; new: Row; old: Row }) => void }
interface BcListener { event: string; cb: (p: { payload: unknown }) => void }

const channels = new Set<FakeChannel>()
let lastTables: Tables | null = null
let lastDisplay = ''

function matches(filter: string | undefined, row: Row) {
  if (!filter) return true
  const m = /^(\w+)=eq\.(.+)$/.exec(filter)
  return !m || String(row[m[1]]) === m[2]
}

/** A cada estado novo da sala: compara com o anterior e avisa quem está à escuta. */
function onRoomUpdate() {
  const view = currentView()
  const tables = view?.tables
  if (!tables) return
  const prev = lastTables
  lastTables = tables
  const display = JSON.stringify(view?.display ?? null)
  const displayChanged = display !== lastDisplay
  lastDisplay = display
  if (!prev) return

  const changes: { table: string; eventType: string; new: Row; old: Row }[] = []
  for (const [table, rows] of Object.entries(tables)) {
    const before = new Map((prev[table] ?? []).map((r) => [r.id as string, r]))
    const seen = new Set<string>()
    for (const r of rows) {
      const id = r.id as string
      seen.add(id)
      const old = before.get(id)
      if (!old) changes.push({ table, eventType: 'INSERT', new: r, old: {} })
      else if (JSON.stringify(old) !== JSON.stringify(r)) changes.push({ table, eventType: 'UPDATE', new: r, old })
    }
    for (const [id, old] of before) if (!seen.has(id)) changes.push({ table, eventType: 'DELETE', new: {}, old })
  }

  for (const ch of channels) {
    for (const l of ch.pg) {
      for (const c of changes) {
        if (c.table !== l.table) continue
        if (l.event !== '*' && l.event !== c.eventType) continue
        if (!matches(l.filter, c.eventType === 'DELETE' ? c.old : c.new)) continue
        try { l.cb({ eventType: c.eventType, new: c.new, old: c.old }) } catch (e) { console.error(e) }
      }
    }
    if (displayChanged) for (const l of ch.bc) if (l.event === 'cmd') l.cb({ payload: view?.display })
  }
}

let wired = false
function wire() {
  if (wired) return
  wired = true
  onActiveRoomChange(onRoomUpdate)
}

class FakeChannel {
  pg: PgListener[] = []
  bc: BcListener[] = []
  constructor(public name: string) {}
  on(type: string, opts: { event?: string; table?: string; filter?: string; schema?: string }, cb: (p: Any) => void) {
    if (type === 'postgres_changes') this.pg.push({ event: opts.event ?? '*', table: opts.table ?? '', filter: opts.filter, cb: cb as PgListener['cb'] })
    else if (type === 'broadcast') this.bc.push({ event: opts.event ?? '', cb: cb as BcListener['cb'] })
    return this
  }
  subscribe(cb?: (status: string) => void) {
    wire()
    channels.add(this)
    if (lastTables === null) { lastTables = currentView()?.tables ?? null; lastDisplay = JSON.stringify(currentView()?.display ?? null) }
    if (cb) setTimeout(() => cb('SUBSCRIBED'), 0)
    return this
  }
  /** Broadcast do comando para o projetor (QR em grande). */
  send(msg: { type: string; event: string; payload: unknown }) {
    if (msg.event === 'cmd') getActiveRoom()?.action('host:display', msg.payload).catch(() => {})
    return Promise.resolve('ok')
  }
  httpSend(event: string, payload: unknown) {
    return this.send({ type: 'broadcast', event, payload })
  }
  unsubscribe() {
    channels.delete(this)
    return Promise.resolve('ok')
  }
}

const client = {
  from: (table: string) => new Query(table),
  channel: (name: string, _opts?: unknown) => new FakeChannel(name),
  removeChannel: (ch: FakeChannel) => { channels.delete(ch); return Promise.resolve('ok') },
  /** RPC do site: o servidor local já as calculou para este ecrã (view.rpc). */
  rpc: async (name: string, _args?: unknown): Promise<{ data: Any; error: null | { message: string } }> => {
    const rpc = (currentView() as { rpc?: Record<string, unknown> } | null)?.rpc
    if (!rpc || !(name in rpc)) return { data: null, error: { message: 'Sem permissões.' } }
    return { data: structuredClone(rpc[name]), error: null }
  },
  auth: {
    // Sem contas na app: não há sessão de login a renovar.
    refreshSession: async () => ({ data: { session: null }, error: null }),
    getUser: async () => {
      const me = currentView()?.me
      return { data: { user: me?.user_id ? { id: me.user_id } : null }, error: null }
    },
  },
}

export function createClient() {
  return client
}
