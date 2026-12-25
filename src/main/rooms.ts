/**
 * Salas: cria, guarda no SQLite a cada mudança (para sobreviver a um fecho inesperado),
 * corre os avanços automáticos pelo relógio do servidor e envia a cada ecrã só o que
 * ele pode ver (publicState do módulo).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
import type { DB } from './db'
import type { GameId } from '../shared/constants'
import type { ActivatedMode, Actor, FinishedDuel, GameServerModule, ResultBatch, RoomContext, RoomInfo, RoomMode, RoomStateMessage, Viewer } from '../shared/types'
import { SERVER_MODULES } from '../games/registry.server'
import { generatePin } from '../shared/utils/pin'

/** Tolerância antes de remover quem saiu da sala de espera (refresh / quebra curta de rede). */
const LEAVE_GRACE_MS = 15_000
const TICK_MS = 200
/**
 * Numa sala com muitos ecrãs, o que os jogadores fazem junta-se em blocos de 100 ms antes de se
 * gravar e reenviar a todos: com 200 telemóveis a responder ao mesmo tempo, um envio por resposta
 * eram 40 000 mensagens por pergunta. O anfitrião e o relógio continuam a ser imediatos.
 */
const BIG_ROOM = 40
const BATCH_MS = 100

export interface SocketData {
  role: 'host' | 'presentation' | 'control' | 'player'
  roomId?: string
  participantId?: string
  /** VanaDuelo: o pedido de ligação de conta deste telemóvel. */
  duelLink?: string
}

interface Room {
  id: string
  gameId: GameId
  mode: RoomMode
  pin: string
  controlToken: string
  module: GameServerModule<unknown>
  state: unknown
  createdAt: string
  /** Socket que tem o comando. Ler o QR noutro telemóvel passa-lhe o comando. */
  activeControl: string | null
  /** participantId → sockets ligados (presença). */
  presence: Map<string, Set<string>>
  leaveTimers: Map<string, ReturnType<typeof setTimeout>>
  /** Há mudanças por gravar e enviar (salas grandes). */
  batch: ReturnType<typeof setTimeout> | null
}

interface RoomRow {
  id: string
  game_id: GameId
  mode: RoomMode
  pin: string
  control_token: string
  state: string
  status: string
  created_at: string
  updated_at: string
}

export interface RecoverableRoom {
  roomId: string
  gameId: GameId
  mode: RoomMode
  title: string
  finished: boolean
  createdAt: string
  updatedAt: string
}

const channel = (roomId: string) => `room:${roomId}`

export class RoomManager {
  private rooms = new Map<string, Room>()
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private disposed = false
  /** Avisa os menus do PC (ex.: o botão de atualizar fica desativado com uma sala aberta). */
  onRoomsChanged: () => void = () => {}
  /** Modos Oficial e Evento: o anfitrião guardou os resultados → lote para a fila de envio. */
  onResult: (room: RoomInfo, batch: ResultBatch, mode: ActivatedMode) => void = () => {}

  /** VanaDuelo: acabou um jogo que vale pontos (pelo relógio, por uma resposta ou ao retomar a sala). */
  onDuelFinished: (duels: FinishedDuel[]) => void = () => {}

  constructor(private db: DB, private io: Server, private lanBase: () => string) {
    this.tickTimer = setInterval(() => this.tick(), TICK_MS)
  }

  dispose() {
    this.disposed = true
    if (this.tickTimer) clearInterval(this.tickTimer)
    for (const r of this.rooms.values()) {
      r.leaveTimers.forEach((t) => clearTimeout(t))
      if (r.batch) this.publish(r)
    }
  }

  private ctx(room: Pick<Room, 'id' | 'pin' | 'mode'>): RoomContext {
    return { roomId: room.id, pin: room.pin, mode: room.mode, nowMs: Date.now(), newId: randomUUID }
  }

  // ── Ciclo de vida ────────────────────────────────────────────────────

  hasOpenRoom() {
    return this.rooms.size > 0
  }

  openRooms(): RoomInfo[] {
    return [...this.rooms.values()].map((r) => this.info(r))
  }

  info(r: Room): RoomInfo {
    return {
      roomId: r.id,
      gameId: r.gameId,
      mode: r.mode,
      pin: r.pin,
      title: r.module.title(r.state),
      controlToken: r.controlToken,
      finished: r.module.isFinished(r.state),
      createdAt: r.createdAt,
    }
  }

  private uniquePin(): string {
    const used = new Set([...this.rooms.values()].map((r) => r.pin))
    let pin = generatePin()
    for (let i = 0; i < 20 && used.has(pin); i++) pin = generatePin()
    return pin
  }

  create(gameId: GameId, mode: RoomMode, setup: unknown): RoomInfo {
    const module = SERVER_MODULES[gameId]
    if (!module) throw new Error('Este jogo ainda não está disponível nesta versão.')
    if (this.rooms.size > 0) throw new Error('Já há uma sala aberta. Fecha-a antes de começar outra.')
    if ((mode === 'duel') !== (gameId === 'vana-duelo')) throw new Error('Modo desconhecido.')
    const id = randomUUID()
    const pin = this.uniquePin()
    const room: Room = {
      id, gameId, mode, pin,
      controlToken: randomBytes(18).toString('base64url'),
      module,
      state: null,
      createdAt: new Date().toISOString(),
      activeControl: null,
      presence: new Map(),
      leaveTimers: new Map(),
      batch: null,
    }
    room.state = module.createRoom(this.ctx(room), setup)
    this.rooms.set(id, room)
    this.persist(room, 'open')
    this.onRoomsChanged()
    return this.info(room)
  }

  get(roomId: string) { return this.rooms.get(roomId) }

  getByPin(pin: string) {
    return [...this.rooms.values()].find((r) => r.pin === pin)
  }

  /** Fecha a sala: desliga todos os ecrãs e marca-a como fechada no SQLite. */
  close(roomId: string) {
    const room = this.rooms.get(roomId)
    if (!room) {
      this.db.prepare("UPDATE rooms SET status = 'closed', updated_at = ? WHERE id = ?").run(new Date().toISOString(), roomId)
      return
    }
    room.leaveTimers.forEach((t) => clearTimeout(t))
    if (room.batch) clearTimeout(room.batch)
    this.persist(room, 'closed')
    this.rooms.delete(roomId)
    this.io.to(channel(roomId)).emit('room:closed')
    // Depois do aviso, desliga os ecrãs da sala (telemóveis, comando, apresentação).
    this.io.in(channel(roomId)).disconnectSockets(true)
    this.onRoomsChanged()
  }

  /** Estado das últimas salas fechadas de um jogo (ex.: histórico de papéis do VanaCamp). */
  closedStates(gameId: GameId, mode: RoomMode, limit: number): { id: string; state: unknown; updatedAt: string }[] {
    const rows = this.db.prepare(
      "SELECT id, state, updated_at FROM rooms WHERE status = 'closed' AND game_id = ? AND mode = ? ORDER BY updated_at DESC LIMIT ?",
    ).all(gameId, mode, limit) as { id: string; state: string; updated_at: string }[]
    return rows.flatMap((r) => {
      try { return [{ id: r.id, state: JSON.parse(r.state) as unknown, updatedAt: r.updated_at }] } catch { return [] }
    })
  }

  /** Salas que ficaram abertas quando a app fechou à força. */
  recoverable(): RecoverableRoom[] {
    const rows = this.db.prepare("SELECT * FROM rooms WHERE status = 'open' ORDER BY updated_at DESC").all() as RoomRow[]
    return rows
      .filter((r) => !this.rooms.has(r.id))
      .flatMap((r) => {
        const module = SERVER_MODULES[r.game_id]
        if (!module) return []
        try {
          const state = JSON.parse(r.state)
          return [{ roomId: r.id, gameId: r.game_id, mode: r.mode, title: module.title(state), finished: module.isFinished(state), createdAt: r.created_at, updatedAt: r.updated_at }]
        } catch {
          return []
        }
      })
  }

  /** Retoma uma sala guardada. A fase com tempo recomeça do início (o relógio parou com a app). */
  resume(roomId: string): RoomInfo {
    if (this.rooms.size > 0) throw new Error('Já há uma sala aberta.')
    const r = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as RoomRow | undefined
    if (!r) throw new Error('Sala não encontrada.')
    const module = SERVER_MODULES[r.game_id]
    if (!module) throw new Error('Este jogo não está disponível nesta versão.')
    const room: Room = {
      id: r.id, gameId: r.game_id, mode: r.mode, pin: r.pin, controlToken: r.control_token,
      module, state: JSON.parse(r.state), createdAt: r.created_at,
      activeControl: null, presence: new Map(), leaveTimers: new Map(), batch: null,
    }
    // O PIN pode ter sido reutilizado entretanto — nesta app só há uma sala aberta, por isso não.
    room.state = module.onResume ? module.onResume(this.ctx(room), room.state) : room.state
    this.rooms.set(room.id, room)
    this.persist(room, 'open')
    this.onRoomsChanged()
    // Pode ter acabado mesmo antes de a app fechar, ou agora, ao retomar.
    this.queueDuels(room)
    return this.info(room)
  }

  /** Jogos a valer pontos das salas que ficaram abertas: a app fechou antes de os pôr na fila. */
  queueRecoverableDuels() {
    const rows = this.db.prepare("SELECT * FROM rooms WHERE status = 'open' AND mode = 'duel'").all() as RoomRow[]
    for (const r of rows) {
      try { this.queueDuels({ mode: r.mode, module: SERVER_MODULES[r.game_id]!, state: JSON.parse(r.state) }) } catch (e) { console.error('[rooms] duelos por enviar', e) }
    }
  }

  private queueDuels(room: Pick<Room, 'mode' | 'module' | 'state'>) {
    if (room.mode !== 'duel') return
    const duels = room.module.finishedDuels?.(room.state) ?? []
    if (duels.length > 0) this.onDuelFinished(duels)
  }

  /** O jogo desta sala acabou agora. */
  private finished(room: Room) {
    this.onRoomsChanged()
    this.queueDuels(room)
  }

  private persist(room: Room, status: 'open' | 'closed') {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO rooms (id, game_id, mode, pin, control_token, state, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET state = excluded.state, status = excluded.status, updated_at = excluded.updated_at
    `).run(room.id, room.gameId, room.mode, room.pin, room.controlToken, JSON.stringify(room.state), status, room.createdAt, now)
  }

  /** Grava o estado e mostra-o a todos os ecrãs. */
  private publish(room: Room) {
    if (room.batch) clearTimeout(room.batch)
    room.batch = null
    this.persist(room, 'open')
    this.broadcast(room)
  }

  // ── Ações e relógio ──────────────────────────────────────────────────

  dispatch(roomId: string, actor: Actor, type: string, payload: unknown): { ok: boolean; reply?: unknown; error?: string } {
    const room = this.rooms.get(roomId)
    if (!room) return { ok: false, error: 'A sala já foi fechada.' }
    const handler = room.module.handlers[type]
    if (!handler) return { ok: false, error: 'Ação desconhecida.' }
    const res = handler(this.ctx(room), room.state, actor, payload)
    if (res.state !== room.state) {
      const wasFinished = room.module.isFinished(room.state)
      room.state = res.state
      const many = (this.io.sockets.adapter.rooms.get(channel(room.id))?.size ?? 0) > BIG_ROOM
      if (many && (actor.role === 'player' || actor.role === 'system')) room.batch ??= setTimeout(() => this.publish(room), BATCH_MS)
      else this.publish(room)
      if (!wasFinished && room.module.isFinished(room.state)) this.finished(room)
    }
    if (res.toast) this.io.to(channel(roomId)).except(this.nonControlSockets(room)).emit('room:toast', res.toast)
    if (res.resultReady && room.mode !== 'community' && room.mode !== 'duel') {
      try {
        this.onResult(this.info(room), room.module.buildResultBatch(room.state, { roomId: room.id }), room.mode)
      } catch (e) {
        console.error('[rooms] lote de resultados', e)
      }
    }
    for (const r of res.removed ?? []) this.notifyRemoved(room, r.playerId, r.reason)
    const reply = res.reply as { ok?: boolean; error?: string } | undefined
    if (reply && reply.ok === false && reply.error) return { ok: false, error: reply.error, reply }
    return { ok: true, reply: res.reply }
  }

  private tick() {
    for (const room of this.rooms.values()) {
      if (!room.module.onTick) continue
      try {
        const next = room.module.onTick(this.ctx(room), room.state)
        if (next !== room.state) {
          const wasFinished = room.module.isFinished(room.state)
          room.state = next
          this.publish(room)
          if (!wasFinished && room.module.isFinished(room.state)) this.finished(room)
        }
      } catch (e) {
        console.error('[rooms] tick', e)
      }
    }
  }

  // ── Ecrãs ────────────────────────────────────────────────────────────

  private viewerOf(s: Socket): Viewer | null {
    const d = s.data as SocketData
    if (d.role === 'presentation') return 'presentation'
    if (d.role === 'control') return 'control'
    // Telemóvel que ainda não entrou: vê a sala como um jogador sem lugar (me = null),
    // para poder mostrar o formulário do nome.
    if (d.role === 'player') return { playerId: d.participantId ?? '' }
    return null
  }

  messageFor(room: Room, s: Socket): RoomStateMessage | null {
    const viewer = this.viewerOf(s)
    if (!viewer) return null
    const d = s.data as SocketData
    return {
      roomId: room.id,
      gameId: room.gameId,
      mode: room.mode,
      pin: room.pin,
      serverNow: Date.now(),
      controlActive: d.role === 'control' ? room.activeControl === s.id : undefined,
      lanBase: this.lanBase(),
      view: room.module.publicState(room.state, viewer, { mode: room.mode, nowMs: Date.now() }),
    }
  }

  sendState(room: Room, s: Socket) {
    const msg = this.messageFor(room, s)
    if (msg) s.emit('room:state', msg)
  }

  broadcast(room: Room) {
    const ids = this.io.sockets.adapter.rooms.get(channel(room.id))
    if (!ids) return
    for (const id of ids) {
      const s = this.io.sockets.sockets.get(id)
      if (s) this.sendState(room, s)
    }
  }

  private nonControlSockets(room: Room): string[] {
    const ids = this.io.sockets.adapter.rooms.get(channel(room.id)) ?? new Set<string>()
    return [...ids].filter((id) => (this.io.sockets.sockets.get(id)?.data as SocketData | undefined)?.role !== 'control')
  }

  private notifyRemoved(room: Room, playerId: string, reason: 'inactive' | 'removed') {
    const sockets = room.presence.get(playerId)
    room.presence.delete(playerId)
    const t = room.leaveTimers.get(playerId)
    if (t) { clearTimeout(t); room.leaveTimers.delete(playerId) }
    for (const id of sockets ?? []) {
      const s = this.io.sockets.sockets.get(id)
      if (!s) continue
      s.emit('room:removed', { reason })
      ;(s.data as SocketData).participantId = undefined
      this.sendState(room, s)
    }
  }

  /** Liga um socket a uma sala (já autenticado pelo servidor). */
  attach(room: Room, s: Socket) {
    s.join(channel(room.id))
    const d = s.data as SocketData
    d.roomId = room.id
    if (d.role === 'control') {
      const previous = room.activeControl
      room.activeControl = s.id
      if (previous && previous !== s.id) {
        const old = this.io.sockets.sockets.get(previous)
        if (old) this.sendState(room, old)
      }
    }
    if (d.role === 'player' && d.participantId) this.markPresent(room, d.participantId, s.id)
    this.sendState(room, s)
  }

  /** O comando que ficou só a ver volta a tomar o comando (equivale a ler o QR de novo). */
  claimControl(room: Room, s: Socket) {
    const previous = room.activeControl
    room.activeControl = s.id
    if (previous && previous !== s.id) {
      const old = this.io.sockets.sockets.get(previous)
      if (old) this.sendState(room, old)
    }
    this.sendState(room, s)
  }

  isActiveControl(room: Room, s: Socket) {
    return room.activeControl === s.id
  }

  markPresent(room: Room, participantId: string, socketId: string) {
    let set = room.presence.get(participantId)
    if (!set) room.presence.set(participantId, (set = new Set()))
    set.add(socketId)
    const t = room.leaveTimers.get(participantId)
    if (t) { clearTimeout(t); room.leaveTimers.delete(participantId) }
    if (set.size === 1) this.presenceChanged(room, participantId, true)
  }

  /** Avisa logo o jogo de que um jogador caiu ou voltou, se ele quiser saber (VanaDuelo). */
  private presenceChanged(room: Room, participantId: string, online: boolean) {
    const type = online ? 'system:online' : 'system:offline'
    if (room.module.handlers[type]) this.dispatch(room.id, { role: 'system' }, type, { participantId })
  }

  /**
   * Um socket desligou-se. Se era o último de um jogador na sala de espera, o jogador é
   * removido ao fim de 15 s, a não ser que volte (o módulo só remove na sala de espera).
   */
  detach(s: Socket) {
    const d = s.data as SocketData
    // A app está a fechar: os telemóveis não saíram, foi o servidor que parou.
    if (!d.roomId || this.disposed) return
    const room = this.rooms.get(d.roomId)
    if (!room) return
    if (d.role === 'control' && room.activeControl === s.id) room.activeControl = null
    if (d.role !== 'player' || !d.participantId) return
    const pid = d.participantId
    const set = room.presence.get(pid)
    set?.delete(s.id)
    if (set && set.size > 0) return
    this.presenceChanged(room, pid, false)
    if (room.leaveTimers.has(pid)) return
    room.leaveTimers.set(pid, setTimeout(() => {
      room.leaveTimers.delete(pid)
      if ((room.presence.get(pid)?.size ?? 0) > 0) return // voltou entretanto
      this.dispatch(room.id, { role: 'system' }, 'system:leave', { participantId: pid })
    }, LEAVE_GRACE_MS))
  }
}
