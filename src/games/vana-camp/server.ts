/**
 * VanaCamp: Infiltrados — lógica do jogo no servidor local.
 *
 * Adaptado de desbravadores-abrantes/lib/actions/vana-camp.ts @ aca118e: as mesmas
 * fases, validações, mensagens e prémios, mas sobre estado em memória em vez de
 * tabelas do Supabase. As tabelas mantêm a mesma forma (vanacamp_sessions, _players,
 * _night_actions, _votes, _messages, _events) e cada ecrã recebe só as linhas que as
 * regras de segurança do site (RLS de supabase-migration-vana-camp-security-fix.sql)
 * lhe deixam ver — os papéis nunca vão para quem não os pode ver.
 *
 * Como no site, o tempo de cada fase é indicativo: quem avança é sempre o Narrador.
 */
import type { GameServerModule, HandlerResult, RoomContext, Viewer, Actor, ResultBatch } from '../../shared/types'
import {
  rolesDistribution, assignRoles, validateRoleConfig, resolveNight, tallyVotes, checkWinCondition, type PlayerSnapshot,
} from '../../shared/utils/vana-camp'
import { shortDisplayName } from '../../shared/utils/display-name'
import {
  VANA_CAMP_DEFAULT_PHASE_SECONDS,
  type VanaCampChatMode, type VanaCampMayorMode, type VanaCampRoleAssignmentMode, type VanaCampRole, type VanaCampRoleConfig,
  type VanaCampSession, type VanaCampPlayer, type VanaCampNightAction, type VanaCampVote, type VanaCampMessage, type VanaCampEvent,
  type VanaCampSide, type VanaCampPreviewPlayer, type VanaCampRoleHistoryEntry,
} from '../../shared/site-types/vana-camp'

// ── Estado ────────────────────────────────────────────────────────────

export interface VCPlayer extends VanaCampPlayer {
  /** Chave para o telemóvel voltar a entrar como este jogador. Nunca sai para outros ecrãs. */
  player_key: string
  /** Modo Oficial: o Narrador libertou este membro para entrar noutro telemóvel. */
  released?: boolean
  /** Foto do membro (servida pelo servidor local), ou null. */
  avatar_url: string | null
}

/** Evento com o tipo `vibrate` (o tipo do site não o lista, mas a tabela usa-o). */
export type VCEvent = Omit<VanaCampEvent, 'event_type'> & { event_type: VanaCampEvent['event_type'] | 'vibrate' }

export interface VCMember { id: string; nome: string; hasAvatar?: boolean }

export interface VCState {
  session: VanaCampSession
  players: VCPlayer[]
  night_actions: VanaCampNightAction[]
  votes: VanaCampVote[]
  messages: VanaCampMessage[]
  events: VCEvent[]
  /** Comandos do Narrador para o projetor (QR em grande). */
  display: { qrZoomed: boolean }
  /** Modo Oficial: membros do clube ("Quem és tu?"); null no modo Comunidade. */
  members: VCMember[] | null
  /** Histórico de papéis de cada membro nos últimos jogos neste PC (para o preview). */
  history: Record<string, VanaCampRoleHistoryEntry[]>
  /** "Guardar prémios" (modo Oficial). */
  rewards_saved_at: string | null
}

export interface VCSetup {
  chat_mode: VanaCampChatMode
  mayor_mode: VanaCampMayorMode
  role_assignment_mode: VanaCampRoleAssignmentMode
  members?: VCMember[]
  history?: Record<string, VanaCampRoleHistoryEntry[]>
}

const iso = (ms: number) => new Date(ms).toISOString()
const PHASE_ALREADY_CHANGED = 'A fase já tinha mudado. Atualiza a página.'
const VALID_ROLES: VanaCampRole[] = ['infiltrator', 'seer', 'guardian', 'villager']
const BOT_NAMES = [
  'Bot Aurora', 'Bot Bússola', 'Bot Cantil', 'Bot Dália', 'Bot Estrela',
  'Bot Fogueira', 'Bot Grilo', 'Bot Horizonte', 'Bot Íris', 'Bot Junco',
  'Bot Lince', 'Bot Murta', 'Bot Nébula', 'Bot Orvalho', 'Bot Pinhão',
  'Bot Quercus', 'Bot Raposa', 'Bot Sálvia', 'Bot Tordo', 'Bot Urze',
]
export const memberAvatarUrl = (m: VCMember) => (m.hasAvatar ? `/api/play/avatar/${encodeURIComponent(m.id)}` : null)

// ── Ajudantes ─────────────────────────────────────────────────────────

type R = HandlerResult<VCState>
const reply = (state: VCState, value: unknown = {}, extra: Omit<R, 'state' | 'reply'> = {}): R => ({ state, reply: value, ...extra })
const err = (state: VCState, error: string): R => ({ state, reply: { error } })

function isHost(actor: Actor) { return actor.role === 'control' }

function addEvent(state: VCState, ctx: RoomContext, day_number: number, event_type: VCEvent['event_type'], payload: Record<string, unknown>): VCState {
  // created_at estritamente crescente (a ordem dos eventos conta: eyes_closed, votos…)
  const last = state.events.length ? Date.parse(state.events[state.events.length - 1].created_at) : 0
  const ev: VCEvent = { id: ctx.newId(), session_id: state.session.id, day_number, event_type, payload, created_at: iso(Math.max(ctx.nowMs, last + 1)) }
  return { ...state, events: [...state.events, ev] }
}

/** Nova fase + temporizador. Com `from`, devolve null se a sessão já não estiver nessa fase. */
function setPhase(state: VCState, ctx: RoomContext, newStatus: VanaCampSession['status'], options: { day_number?: number; seconds?: number; from?: string } = {}): VCState | null {
  if (options.from && state.session.status !== options.from) return null
  const seconds = options.seconds ?? VANA_CAMP_DEFAULT_PHASE_SECONDS[newStatus] ?? 60
  return {
    ...state,
    session: {
      ...state.session,
      status: newStatus,
      phase_started_at: iso(ctx.nowMs),
      phase_ends_at: iso(ctx.nowMs + seconds * 1000),
      phase_paused_at: null,
      ...(options.day_number !== undefined ? { day_number: options.day_number } : {}),
    },
  }
}

const updatePlayers = (state: VCState, fn: (p: VCPlayer) => VCPlayer): VCState => ({ ...state, players: state.players.map(fn) })

function emitVibrationForRole(state: VCState, ctx: RoomContext, role: VanaCampRole, pattern: string): VCState {
  const ids = state.players.filter((p) => p.role === role && p.is_alive).map((p) => p.id)
  if (ids.length === 0) return state
  return addEvent(state, ctx, 0, 'vibrate', { target_player_ids: ids, pattern })
}

function roleCounts(players: VCPlayer[]): VanaCampRoleConfig {
  return {
    infiltrators: players.filter((p) => p.role === 'infiltrator').length,
    seer: players.filter((p) => p.role === 'seer').length,
    guardian: players.filter((p) => p.role === 'guardian').length,
    villagers: players.filter((p) => p.role === 'villager').length,
  }
}

/**
 * Quem age: o jogador deste telemóvel, ou — só o Narrador, só no modo Comunidade — um bot
 * (`actAsPlayerId`), como em resolveActorPlayerId do site.
 */
function resolveActor(state: VCState, actor: Actor, actAsPlayerId?: unknown): { player: VCPlayer } | { error: string } {
  if (typeof actAsPlayerId === 'string' && actAsPlayerId) {
    if (!isHost(actor)) return { error: 'Apenas o host pode impersonar.' }
    if (!state.session.is_test_session) return { error: 'Os bots só existem no modo Comunidade.' }
    const bot = state.players.find((p) => p.id === actAsPlayerId)
    if (!bot) return { error: 'Bot inválido.' }
    if (!bot.is_bot) return { error: 'Esse jogador não é bot.' }
    return { player: bot }
  }
  if (actor.role !== 'player') return { error: 'Não estás nesta sessão.' }
  const me = state.players.find((p) => p.id === actor.playerId)
  if (!me) return { error: 'Não estás nesta sessão.' }
  return { player: me }
}

function nextNightSubphase(state: VCState, current: string): 'night_seer' | 'night_guardian' | null {
  const alive = state.players.filter((p) => p.is_alive)
  const hasSeer = alive.some((p) => p.role === 'seer')
  const hasGuardian = alive.some((p) => p.role === 'guardian')
  if (current === 'night_infiltrators') return hasSeer ? 'night_seer' : hasGuardian ? 'night_guardian' : null
  if (current === 'night_seer') return hasGuardian ? 'night_guardian' : null
  return null
}

function finish(state: VCState, ctx: RoomContext, winner: VanaCampSide, dayNumber: number, fromStatus: string): VCState | null {
  if (state.session.status !== fromStatus) return null
  const next = { ...state, session: { ...state.session, status: 'finished' as const, winner_side: winner, ended_at: iso(ctx.nowMs) } }
  return addEvent(next, ctx, dayNumber, 'win', { side: winner })
}

function resolveNightAndAdvanceToDay(state: VCState, ctx: RoomContext, dayNumber: number, fromStatus: string): VCState | null {
  const actions = state.night_actions.filter((a) => a.day_number === dayNumber).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const resolution = resolveNight(actions)
  let s = state
  if (resolution.killed_player_id) {
    const target = s.players.find((p) => p.id === resolution.killed_player_id)
    s = updatePlayers(s, (p) => (p.id === resolution.killed_player_id ? { ...p, is_alive: false, eliminated_on_day: dayNumber, eliminated_by: 'sabotage' } : p))
    s = addEvent(s, ctx, dayNumber, 'death', { target_id: resolution.killed_player_id, target_name: target?.display_name ?? null, cause: 'sabotage' })
  } else if (resolution.saved) {
    s = addEvent(s, ctx, dayNumber, 'save', { protected_by_guardian: true })
  } else {
    s = addEvent(s, ctx, dayNumber, 'night_resolved', { outcome: 'nobody_targeted' })
  }
  const snapshots: PlayerSnapshot[] = s.players.filter((p) => p.role).map((p) => ({ id: p.id, role: p.role as VanaCampRole, is_alive: p.is_alive }))
  const winner = checkWinCondition(snapshots)
  if (winner) return finish(s, ctx, winner, dayNumber, fromStatus)
  const next = setPhase(s, ctx, 'day_announce', { from: fromStatus })
  if (!next) return null
  return addEvent(next, ctx, dayNumber, 'phase_change', { from: 'night', to: 'day_announce' })
}

// ── Prémios (como computeRewards do site) ─────────────────────────────

export const REWARDS = {
  winning_side: { xp: 30, gold: 15 },
  survived: { xp: 20, gold: 10 },
  seer_correct: { xp: 10, gold: 5 },
  guardian_save: { xp: 15, gold: 5 },
  mayor_tiebreak: { xp: 10, gold: 5 },
}

export interface VCPlayerReward {
  player_id: string
  user_id: string | null
  display_name: string
  is_bot: boolean
  xp: number
  gold: number
  reasons: string[]
}

export function computeRewards(state: Pick<VCState, 'players' | 'night_actions' | 'events'> & { session: Pick<VanaCampSession, 'winner_side'> }): VCPlayerReward[] {
  const winnerSide = state.session.winner_side
  const events = state.events.filter((e) => e.event_type === 'save' || e.event_type === 'vote_tally')
  return state.players.map((p) => {
    const reward: VCPlayerReward = { player_id: p.id, user_id: p.user_id, display_name: p.display_name, is_bot: p.is_bot, xp: 0, gold: 0, reasons: [] }
    if (!p.role) return reward
    const playerSide: VanaCampSide = p.role === 'infiltrator' ? 'infiltrators' : 'desbravadores'
    if (winnerSide && playerSide === winnerSide) {
      reward.xp += REWARDS.winning_side.xp
      reward.gold += REWARDS.winning_side.gold
      reward.reasons.push(`Lado vencedor (+${REWARDS.winning_side.xp} XP, +${REWARDS.winning_side.gold} gold)`)
    }
    if (p.is_alive) {
      reward.xp += REWARDS.survived.xp
      reward.gold += REWARDS.survived.gold
      reward.reasons.push(`Sobreviveu (+${REWARDS.survived.xp} XP, +${REWARDS.survived.gold} gold)`)
    }
    if (p.role === 'seer') {
      const correctIds = state.night_actions.filter((a) => a.phase === 'seer' && a.actor_player_id === p.id && a.result === 'infiltrado').length
      if (correctIds > 0) {
        const xp = correctIds * REWARDS.seer_correct.xp
        const gold = correctIds * REWARDS.seer_correct.gold
        reward.xp += xp; reward.gold += gold
        reward.reasons.push(`Identificou ${correctIds} infiltrado(s) (+${xp} XP, +${gold} gold)`)
      }
    }
    if (p.role === 'guardian') {
      const saves = state.night_actions.filter((ga) => ga.phase === 'guardian' && ga.actor_player_id === p.id).filter((ga) => {
        const hadSave = events.some((e) => e.event_type === 'save' && e.day_number === ga.day_number)
        if (!hadSave) return false
        const night = resolveNight(state.night_actions.filter((a) => a.day_number === ga.day_number))
        return night.saved && night.sabotage_target_id === ga.target_player_id
      }).length
      if (saves > 0) {
        const xp = saves * REWARDS.guardian_save.xp
        const gold = saves * REWARDS.guardian_save.gold
        reward.xp += xp; reward.gold += gold
        reward.reasons.push(`Salvou ${saves} desbravador(es) (+${xp} XP, +${gold} gold)`)
      }
    }
    if (p.is_mayor) {
      const tiebreaks = new Set(events.filter((e) => e.event_type === 'vote_tally' && (e.payload as { mayor_tiebreak_used?: boolean })?.mayor_tiebreak_used).map((e) => e.day_number)).size
      if (tiebreaks > 0) {
        const xp = tiebreaks * REWARDS.mayor_tiebreak.xp
        const gold = tiebreaks * REWARDS.mayor_tiebreak.gold
        reward.xp += xp; reward.gold += gold
        reward.reasons.push(`Desempate do Diretor ${tiebreaks}× (+${xp} XP, +${gold} gold)`)
      }
    }
    return reward
  })
}

// ── Ações (os nomes são os das server actions do site) ────────────────

type Args = Record<string, unknown>
type H = (ctx: RoomContext, state: VCState, actor: Actor, a: Args) => R

const hostOnly = (fn: H): H => (ctx, state, actor, a) => (isHost(actor) ? fn(ctx, state, actor, a) : err(state, 'Apenas o Narrador.'))
/** Consultas do Narrador que o projetor também faz (no site o projetor corre com a sessão do anfitrião). */
const hostRead = (fn: H): H => (ctx, state, actor, a) => (isHost(actor) || actor.role === 'presentation' ? fn(ctx, state, actor, a) : err(state, 'Apenas o Narrador.'))

const actions: Record<string, H> = {
  addTestPlayer: hostOnly((ctx, s, _a, a) => {
    if (!s.session.is_test_session) return err(s, 'Os bots só existem no modo Comunidade.')
    if (s.session.status !== 'lobby') return err(s, 'Só podes adicionar bots no lobby.')
    let name = typeof a.customName === 'string' ? a.customName.trim() : ''
    if (!name) {
      const used = new Set(s.players.map((p) => p.display_name))
      name = BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${ctx.nowMs % 1000}`
    }
    const bot: VCPlayer = {
      id: ctx.newId(), session_id: s.session.id, user_id: null, display_name: name.slice(0, 30), role: null, is_mayor: false,
      is_alive: true, is_bot: true, eliminated_on_day: null, eliminated_by: null, joined_at: iso(ctx.nowMs), player_key: ctx.newId(), avatar_url: null,
    }
    return reply({ ...s, players: [...s.players, bot] })
  }),

  removeTestPlayer: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'lobby') return err(s, 'Só podes remover no lobby.')
    return reply({ ...s, players: s.players.filter((p) => !(p.id === a.playerId && p.is_bot)) })
  }),

  getAllRolesForHost: hostRead((_c, s) => reply(s, {
    players: s.players.map(({ id, display_name, role, is_mayor, is_bot, is_alive }) => ({ id, display_name, role, is_mayor, is_bot, is_alive })),
  })),

  triggerVibration: hostOnly((ctx, s, _a, a) => {
    const target = a.target as { kind: string; role?: VanaCampRole; player_ids?: string[] }
    let ids: string[] | undefined
    if (target?.kind === 'alive') ids = s.players.filter((p) => p.is_alive).map((p) => p.id)
    else if (target?.kind === 'role') ids = s.players.filter((p) => p.role === target.role && p.is_alive).map((p) => p.id)
    else if (target?.kind === 'players') ids = (target.player_ids ?? []).filter((x) => typeof x === 'string')
    return reply(addEvent(s, ctx, 0, 'vibrate', { target_player_ids: ids, pattern: a.pattern ?? 'alert' }))
  }),

  getBotForImpersonation: hostOnly((_c, s, _a, a) => {
    if (!s.session.is_test_session) return err(s, 'Os bots só existem no modo Comunidade.')
    const bot = s.players.find((p) => p.id === a.playerId)
    if (!bot) return err(s, 'Bot não encontrado.')
    if (!bot.is_bot) return err(s, 'Esse jogador não é um bot.')
    return reply(s, { bot: { id: bot.id, display_name: bot.display_name, role: bot.role, is_mayor: bot.is_mayor, is_alive: bot.is_alive } })
  }),

  leaveSession: (_c, s, actor) => {
    if (s.session.status !== 'lobby') return err(s, 'Já não podes sair — o jogo começou.')
    if (actor.role !== 'player') return err(s, 'O host não pode sair. Cancela a sessão em vez disso.')
    return reply({ ...s, players: s.players.filter((p) => p.id !== actor.playerId) }, {}, { removed: [{ playerId: actor.playerId, reason: 'removed' }] })
  },

  cancelSession: hostOnly((ctx, s) => {
    if (s.session.status === 'finished') return err(s, 'Sessão já terminou.')
    return reply({ ...s, session: { ...s.session, status: 'cancelled', ended_at: iso(ctx.nowMs) } })
  }),

  advanceToRolePreview: hostOnly((ctx, s) => {
    if (s.session.status !== 'lobby') return err(s, 'Sessão não está no lobby.')
    const players = [...s.players].sort((a, b) => a.joined_at.localeCompare(b.joined_at))
    if (players.length < 4) return err(s, 'São precisos pelo menos 4 jogadores para começar.')
    let next = s
    if (s.session.role_assignment_mode !== 'manual') {
      const config = s.session.config_json?.role_counts ?? rolesDistribution(players.length)
      const validationErr = validateRoleConfig(config, players.length)
      if (validationErr) return err(s, validationErr)
      const assignments = assignRoles(players.map((p) => p.id), config)
      next = updatePlayers(next, (p) => ({ ...p, role: assignments.get(p.id) ?? null, is_mayor: false }))
      next = { ...next, session: { ...next.session, config_json: { ...next.session.config_json, role_counts: config } } }
    }
    if (s.session.mayor_mode === 'auto') {
      const mayor = players[Math.floor(Math.random() * players.length)]
      next = updatePlayers(next, (p) => ({ ...p, is_mayor: p.id === mayor.id }))
    }
    next = { ...next, session: { ...next.session, status: 'role_preview', phase_started_at: iso(ctx.nowMs) } }
    return reply(addEvent(next, ctx, 0, 'phase_change', { from: 'lobby', to: 'role_preview' }))
  }),

  getRolePreviewData: hostOnly((_c, s) => {
    if (s.session.status !== 'role_preview') return err(s, 'Esta vista só está disponível no preview.')
    const players = [...s.players].sort((a, b) => a.joined_at.localeCompare(b.joined_at))
    const previewPlayers: VanaCampPreviewPlayer[] = players.map((p) => ({
      id: p.id,
      user_id: p.user_id ?? '',
      display_name: p.display_name,
      role: p.role,
      is_mayor: p.is_mayor,
      recent_history: (p.user_id && s.history[p.user_id]) || [],
    }))
    return reply(s, {
      data: {
        players: previewPlayers,
        suggested_counts: s.session.config_json?.role_counts ?? rolesDistribution(players.length),
        current_counts: roleCounts(players),
      },
    })
  }),

  regenerateRoles: hostOnly((_c, s) => {
    if (s.session.status !== 'role_preview') return err(s, 'Não estás na fase de preview.')
    const players = [...s.players].sort((a, b) => a.joined_at.localeCompare(b.joined_at))
    if (players.length < 4) return err(s, 'Poucos jogadores.')
    const cfg = s.session.config_json?.role_counts ?? rolesDistribution(players.length)
    const assignments = assignRoles(players.map((p) => p.id), cfg)
    let next = updatePlayers(s, (p) => ({ ...p, role: assignments.get(p.id) ?? null, is_mayor: false }))
    if (s.session.mayor_mode === 'auto') {
      const mayor = players[Math.floor(Math.random() * players.length)]
      next = updatePlayers(next, (p) => ({ ...p, is_mayor: p.id === mayor.id }))
    }
    return reply(next)
  }),

  updatePlayerRole: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'role_preview') return err(s, 'Não estás na fase de preview.')
    if (!VALID_ROLES.includes(a.role as VanaCampRole)) return err(s, 'Papel inválido.')
    return reply(updatePlayers(s, (p) => (p.id === a.playerId ? { ...p, role: a.role as VanaCampRole } : p)))
  }),

  swapPlayerRoles: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'role_preview') return err(s, 'Não estás na fase de preview.')
    const pa = s.players.find((p) => p.id === a.playerAId)
    const pb = s.players.find((p) => p.id === a.playerBId)
    if (!pa || !pb || pa.id === pb.id) return err(s, 'Jogadores inválidos.')
    return reply(updatePlayers(s, (p) => (p.id === pa.id ? { ...p, role: pb.role } : p.id === pb.id ? { ...p, role: pa.role } : p)))
  }),

  setMayor: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'role_preview') return err(s, 'Só na fase de preview.')
    return reply(updatePlayers(s, (p) => ({ ...p, is_mayor: !!a.playerId && p.id === a.playerId })))
  }),

  confirmRolesAndReveal: hostOnly((ctx, s) => {
    if (s.session.status !== 'role_preview') return err(s, 'Não estás na fase de preview.')
    if (s.players.length < 4) return err(s, 'Poucos jogadores.')
    if (s.players.some((p) => !p.role)) return err(s, 'Há jogadores sem papel atribuído.')
    const e = validateRoleConfig(roleCounts(s.players), s.players.length)
    if (e) return err(s, e)
    if ((s.session.mayor_mode === 'auto' || s.session.mayor_mode === 'manual') && s.players.filter((p) => p.is_mayor).length !== 1) {
      return err(s, 'Tens de escolher exatamente 1 Diretor do Clube.')
    }
    const seconds = VANA_CAMP_DEFAULT_PHASE_SECONDS.role_reveal ?? 8
    const next = { ...s, session: { ...s.session, status: 'role_reveal' as const, phase_started_at: iso(ctx.nowMs), phase_ends_at: iso(ctx.nowMs + seconds * 1000), phase_paused_at: null } }
    return reply(addEvent(next, ctx, 0, 'phase_change', { from: 'role_preview', to: 'role_reveal' }))
  }),

  getMyRoleInSession: (_c, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, 'Não estás nesta sessão.')
    const me = r.player
    const fellow = me.role === 'infiltrator'
      ? s.players.filter((p) => p.role === 'infiltrator' && p.id !== me.id).map((p) => ({ id: p.id, display_name: p.display_name }))
      : []
    return reply(s, { role: me.role, is_mayor: me.is_mayor, is_alive: me.is_alive, fellow_infiltrators: fellow })
  },

  startMayorElection: hostOnly((ctx, s) => {
    if (s.session.status !== 'role_reveal') return err(s, 'Só podes começar a eleição depois do reveal.')
    if (s.session.mayor_mode !== 'vote_day1') return err(s, 'O modo de Mayor desta sessão não é por eleição.')
    const next = setPhase(s, ctx, 'mayor_election', { from: 'role_reveal' })
    if (!next) return err(s, PHASE_ALREADY_CHANGED)
    return reply(addEvent(next, ctx, 0, 'phase_change', { from: 'role_reveal', to: 'mayor_election' }))
  }),

  submitMayorVote: (ctx, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    if (!r.player.is_alive) return err(s, 'Já estás em casa.')
    if (s.session.status !== 'mayor_election') return err(s, 'Não é hora de votar no Diretor.')
    const target = s.players.find((p) => p.id === a.targetPlayerId)
    if (!target || !target.is_alive) return err(s, 'Alvo inválido.')
    return reply(upsertVote(s, ctx, 0, 'mayor_election', r.player.id, target.id))
  },

  getMyMayorVoteContext: (_c, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    const votes = s.votes.filter((v) => v.day_number === 0 && v.vote_type === 'mayor_election')
    return reply(s, {
      my_player_id: r.player.id,
      current_target_id: votes.find((v) => v.voter_player_id === r.player.id)?.target_player_id ?? null,
      players: aliveSorted(s).map(({ id, display_name }) => ({ id, display_name })),
      votes: votes.map((v) => ({ voter_id: v.voter_player_id, target_id: v.target_player_id })),
    })
  },

  resolveMayorElection: hostOnly((ctx, s) => {
    if (s.session.status !== 'mayor_election') return err(s, 'Não estás na eleição.')
    const tally = new Map<string, number>()
    for (const v of s.votes.filter((x) => x.day_number === 0 && x.vote_type === 'mayor_election')) tally.set(v.target_player_id, (tally.get(v.target_player_id) ?? 0) + 1)
    let mayorId: string | null = null
    if (tally.size > 0) {
      const sorted = [...tally.entries()].sort(([, x], [, y]) => y - x)
      // Em caso de empate fica sem Mayor (decisão de design)
      if (sorted.length === 1 || sorted[0][1] > sorted[1][1]) mayorId = sorted[0][0]
    }
    let next = updatePlayers(s, (p) => ({ ...p, is_mayor: p.id === mayorId }))
    const mayorName = mayorId ? next.players.find((p) => p.id === mayorId)?.display_name ?? null : null
    const newDay = 1
    const phased = setPhase(next, ctx, 'night_infiltrators', { day_number: newDay, from: 'mayor_election' })
    if (!phased) return err(s, PHASE_ALREADY_CHANGED)
    next = addEvent(phased, ctx, 0, 'mayor_elected', { mayor_id: mayorId, mayor_name: mayorName, counts: Object.fromEntries(tally) })
    next = addEvent(next, ctx, newDay, 'phase_change', { from: 'mayor_election', to: 'night_infiltrators', day: newDay })
    return reply(emitVibrationForRole(next, ctx, 'infiltrator', 'night_call'))
  }),

  startNight: hostOnly((ctx, s) => {
    const st = s.session.status
    if (st !== 'role_reveal' && st !== 'day_result' && st !== 'mayor_election') return err(s, 'Não estás no momento de começar a noite.')
    const newDay = st === 'mayor_election' ? s.session.day_number : (s.session.day_number ?? 0) + 1
    const next = setPhase(s, ctx, 'night_infiltrators', { day_number: newDay, from: st })
    if (!next) return err(s, PHASE_ALREADY_CHANGED)
    return reply(emitVibrationForRole(addEvent(next, ctx, newDay, 'phase_change', { from: st, to: 'night_infiltrators', day: newDay }), ctx, 'infiltrator', 'night_call'))
  }),

  advanceNightPhase: hostOnly((ctx, s) => {
    const st = s.session.status
    if (st !== 'night_infiltrators' && st !== 'night_seer' && st !== 'night_guardian') return err(s, 'Não estás numa fase noturna.')
    const nxt = nextNightSubphase(s, st)
    if (nxt) {
      const next = setPhase(s, ctx, nxt, { from: st })
      if (!next) return err(s, PHASE_ALREADY_CHANGED)
      return reply(emitVibrationForRole(addEvent(next, ctx, s.session.day_number, 'phase_change', { from: st, to: nxt }), ctx, nxt === 'night_seer' ? 'seer' : 'guardian', 'night_call'))
    }
    const resolved = resolveNightAndAdvanceToDay(s, ctx, s.session.day_number, st)
    return resolved ? reply(resolved) : err(s, PHASE_ALREADY_CHANGED)
  }),

  pausePhase: hostOnly((ctx, s) => {
    if (s.session.phase_paused_at) return err(s, 'Já está em pausa.')
    return reply({ ...s, session: { ...s.session, phase_paused_at: iso(ctx.nowMs) } })
  }),

  resumePhase: hostOnly((ctx, s) => {
    if (!s.session.phase_paused_at || !s.session.phase_ends_at) return err(s, 'Não está em pausa.')
    const offset = ctx.nowMs - Date.parse(s.session.phase_paused_at)
    return reply({ ...s, session: { ...s.session, phase_ends_at: iso(Date.parse(s.session.phase_ends_at) + offset), phase_paused_at: null } })
  }),

  extendPhase: hostOnly((ctx, s, _a, a) => {
    if (!s.session.phase_ends_at) return err(s, 'Sem timer ativo.')
    const seconds = Math.max(0, Math.min(3600, Number(a.seconds) || 0))
    const ref = s.session.phase_paused_at ? Date.parse(s.session.phase_paused_at) : ctx.nowMs
    const base = Math.max(Date.parse(s.session.phase_ends_at), ref)
    return reply({ ...s, session: { ...s.session, phase_ends_at: iso(base + seconds * 1000) } })
  }),

  submitNightAction: (ctx, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    const me = r.player
    if (!me.is_alive) return err(s, 'Já estás em casa.')
    let phase: 'infiltrators' | 'seer' | 'guardian'
    if (me.role === 'infiltrator') phase = 'infiltrators'
    else if (me.role === 'seer') phase = 'seer'
    else if (me.role === 'guardian') phase = 'guardian'
    else return err(s, 'O teu papel não age à noite.')
    if (s.session.status !== `night_${phase}`) return err(s, 'Não é a fase certa para agir.')
    const target = s.players.find((p) => p.id === a.targetPlayerId)
    if (!target) return err(s, 'Alvo inválido.')
    if (!target.is_alive) return err(s, 'Essa pessoa já foi para casa.')
    const day = s.session.day_number
    if (phase === 'guardian' && day > 1) {
      const prev = s.night_actions.find((x) => x.day_number === day - 1 && x.phase === 'guardian' && x.actor_player_id === me.id)
      if (prev && prev.target_player_id === target.id) return err(s, 'Não podes proteger a mesma pessoa duas noites seguidas.')
    }
    if (phase === 'seer' && s.night_actions.some((x) => x.day_number === day && x.phase === 'seer' && x.actor_player_id === me.id)) {
      return err(s, 'Já fizeste a tua profecia esta noite.')
    }
    const result = phase === 'seer' ? (target.role === 'infiltrator' ? 'infiltrado' : 'fiel') : null
    const existing = s.night_actions.find((x) => x.day_number === day && x.phase === phase && x.actor_player_id === me.id)
    const row: VanaCampNightAction = existing
      ? { ...existing, target_player_id: target.id, result }
      : { id: ctx.newId(), session_id: s.session.id, day_number: day, phase, actor_player_id: me.id, target_player_id: target.id, result, created_at: iso(ctx.nowMs) }
    return reply({ ...s, night_actions: existing ? s.night_actions.map((x) => (x.id === existing.id ? row : x)) : [...s.night_actions, row] }, { result })
  },

  getMyNightContext: (_c, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    const me = r.player
    const day = s.session.day_number
    const phase = me.role === 'infiltrator' ? 'infiltrators' : me.role === 'seer' ? 'seer' : me.role === 'guardian' ? 'guardian' : null
    let current_target_id: string | null = null
    let current_result: 'fiel' | 'infiltrado' | null = null
    let guardian_last_target_id: string | null = null
    let infiltrator_votes: { actor_id: string; target_id: string }[] | undefined
    if (phase) {
      const action = s.night_actions.find((x) => x.day_number === day && x.phase === phase && x.actor_player_id === me.id)
      if (action) { current_target_id = action.target_player_id; current_result = action.result }
      if (phase === 'guardian' && day > 1) {
        guardian_last_target_id = s.night_actions.find((x) => x.day_number === day - 1 && x.phase === 'guardian' && x.actor_player_id === me.id)?.target_player_id ?? null
      }
      if (phase === 'infiltrators') {
        infiltrator_votes = s.night_actions.filter((x) => x.day_number === day && x.phase === 'infiltrators').map((v) => ({ actor_id: v.actor_player_id, target_id: v.target_player_id }))
      }
    }
    return reply(s, {
      my_player_id: me.id, my_role: me.role, is_alive: me.is_alive, current_target_id, current_result,
      alive_players: aliveSorted(s).map(({ id, display_name }) => ({ id, display_name })),
      guardian_last_target_id, infiltrator_votes,
    })
  },

  getNightProgress: hostOnly((_c, s) => {
    const role: VanaCampRole | null = s.session.status === 'night_infiltrators' ? 'infiltrator' : s.session.status === 'night_seer' ? 'seer' : s.session.status === 'night_guardian' ? 'guardian' : null
    if (!role) return reply(s, { expected: 0, submitted: 0, pending_names: [], eyes_closed_names: [] })
    const day = s.session.day_number
    const actors = s.players.filter((p) => p.role === role && p.is_alive)
    const phase = role === 'infiltrator' ? 'infiltrators' : role
    const subbed = new Set(s.night_actions.filter((x) => x.day_number === day && x.phase === phase).map((x) => x.actor_player_id))
    const eyeState = new Map<string, boolean>()
    for (const e of s.events) {
      if (e.event_type !== 'eyes_closed' || e.day_number !== day) continue
      const p = e.payload as { player_id?: string; closed?: boolean; phase?: string }
      if (p.phase !== s.session.status || !p.player_id) continue
      eyeState.set(p.player_id, !!p.closed)
    }
    return reply(s, {
      expected: actors.length,
      submitted: subbed.size,
      pending_names: actors.filter((x) => !subbed.has(x.id)).map((x) => x.display_name),
      eyes_closed_names: actors.filter((x) => eyeState.get(x.id)).map((x) => x.display_name),
    })
  }),

  signalEyesState: (ctx, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    return reply(addEvent(s, ctx, s.session.day_number, 'eyes_closed', { player_id: r.player.id, player_name: r.player.display_name, closed: !!a.closed, phase: s.session.status }))
  },

  startDayDiscussion: hostOnly((ctx, s) => {
    if (s.session.status !== 'day_announce') return err(s, 'Só podes começar a discussão depois do anúncio.')
    const next = setPhase(s, ctx, 'day_discussion', { from: 'day_announce' })
    if (!next) return err(s, PHASE_ALREADY_CHANGED)
    return reply(addEvent(next, ctx, s.session.day_number, 'phase_change', { from: 'day_announce', to: 'day_discussion' }))
  }),

  startDayVote: hostOnly((ctx, s) => {
    if (s.session.status !== 'day_discussion') return err(s, 'Só podes começar a votação depois da discussão.')
    const phased = setPhase(s, ctx, 'day_vote', { from: 'day_discussion' })
    if (!phased) return err(s, PHASE_ALREADY_CHANGED)
    let next = addEvent(phased, ctx, s.session.day_number, 'phase_change', { from: 'day_discussion', to: 'day_vote' })
    const ids = next.players.filter((p) => p.is_alive).map((p) => p.id)
    if (ids.length > 0) next = addEvent(next, ctx, s.session.day_number, 'vibrate', { target_player_ids: ids, pattern: 'alert' })
    return reply(next)
  }),

  submitDayVote: (ctx, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    if (!r.player.is_alive) return err(s, 'Já estás em casa — não podes votar.')
    if (s.session.status !== 'day_vote') return err(s, 'Não é hora de votar.')
    const target = s.players.find((p) => p.id === a.targetPlayerId)
    if (!target) return err(s, 'Alvo inválido.')
    if (!target.is_alive) return err(s, 'Essa pessoa já foi para casa.')
    if (target.id === r.player.id) return err(s, 'Não podes votar em ti.')
    return reply(upsertVote(s, ctx, s.session.day_number, 'day_expulsion', r.player.id, target.id))
  },

  getMyDayVoteContext: (_c, s, actor, a) => {
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    const votes = s.votes.filter((v) => v.day_number === s.session.day_number && v.vote_type === 'day_expulsion')
    return reply(s, {
      my_player_id: r.player.id,
      is_alive: r.player.is_alive,
      is_mayor: r.player.is_mayor,
      current_target_id: votes.find((v) => v.voter_player_id === r.player.id)?.target_player_id ?? null,
      alive_players: aliveSorted(s).map(({ id, display_name, is_mayor }) => ({ id, display_name, is_mayor })),
      votes: votes.map((v) => ({ voter_id: v.voter_player_id, target_id: v.target_player_id })),
    })
  },

  getDayVoteProgress: hostRead((_c, s) => {
    const alive = s.players.filter((p) => p.is_alive)
    const votes = s.votes.filter((v) => v.day_number === s.session.day_number && v.vote_type === 'day_expulsion')
    const nameById = new Map(alive.map((p) => [p.id, p.display_name]))
    const voted = new Set(votes.map((v) => v.voter_player_id))
    const tally: Record<string, { count: number; name: string }> = {}
    for (const v of votes) {
      tally[v.target_player_id] ??= { count: 0, name: nameById.get(v.target_player_id) ?? '?' }
      tally[v.target_player_id].count += 1
    }
    return reply(s, { expected: alive.length, submitted: voted.size, pending_names: alive.filter((p) => !voted.has(p.id)).map((p) => p.display_name), tally })
  }),

  getMayorElectionProgress: hostRead((_c, s) => {
    const alive = aliveSorted(s)
    const votes = s.votes.filter((v) => v.day_number === 0 && v.vote_type === 'mayor_election')
    return reply(s, {
      players: alive.map(({ id, display_name }) => ({ id, display_name })),
      votes: votes.map((v) => ({ voter_id: v.voter_player_id, target_id: v.target_player_id })),
      expected: alive.length,
    })
  }),

  resolveDayVote: hostOnly((ctx, s) => {
    if (s.session.status !== 'day_vote') return err(s, 'Não estás na fase de votação.')
    const day = s.session.day_number
    const votes = s.votes.filter((v) => v.day_number === day && v.vote_type === 'day_expulsion')
    const mayor = s.players.find((p) => p.is_mayor && p.is_alive)
    const result = tallyVotes(votes, mayor?.id ?? null)
    let next = s
    let eliminated: { id: string; role: VanaCampRole | null; name: string } | null = null
    if (result.winner_id) {
      const target = s.players.find((p) => p.id === result.winner_id)
      if (target) {
        next = updatePlayers(next, (p) => (p.id === target.id ? { ...p, is_alive: false, eliminated_on_day: day, eliminated_by: 'vote' } : p))
        eliminated = { id: target.id, role: target.role, name: target.display_name }
      }
    }
    next = addEvent(next, ctx, day, 'vote_tally', { counts: result.counts, winner_id: result.winner_id, mayor_tiebreak_used: result.mayor_tiebreak_used, eliminated })
    const winner = checkWinCondition(next.players.filter((p) => p.role).map((p) => ({ id: p.id, role: p.role as VanaCampRole, is_alive: p.is_alive })))
    if (winner) {
      const fin = finish(next, ctx, winner, day, 'day_vote')
      return fin ? reply(fin) : err(s, PHASE_ALREADY_CHANGED)
    }
    const phased = setPhase(next, ctx, 'day_result', { from: 'day_vote' })
    if (!phased) return err(s, PHASE_ALREADY_CHANGED)
    return reply(addEvent(phased, ctx, day, 'phase_change', { from: 'day_vote', to: 'day_result' }))
  }),

  getDayResult: (_c, s, actor, a) => {
    if (actor.role !== 'control' && actor.role !== 'presentation' && !(actor.role === 'player' && s.players.some((p) => p.id === actor.playerId))) {
      return err(s, 'Não estás nesta sessão.')
    }
    const ev = [...s.events].reverse().find((e) => e.event_type === 'vote_tally' && e.day_number === Number(a.dayNumber))
    if (!ev) return reply(s, { eliminated: null, counts: {} })
    const p = ev.payload as { eliminated: unknown; counts: Record<string, number>; mayor_tiebreak_used: boolean }
    return reply(s, { eliminated: p.eliminated, mayor_tiebreak_used: p.mayor_tiebreak_used, counts: p.counts })
  },

  previewRewards: hostRead((_c, s) => reply(s, { rewards: computeRewards(s), already_awarded: !!s.rewards_saved_at, winner_side: s.session.winner_side })),

  getVictoryCardData: hostRead((_c, s) => {
    if (s.session.status !== 'finished' || !s.session.winner_side) return reply(s, { winner_side: null, winners: [] })
    const win = s.session.winner_side
    const winners = s.players
      .filter((p) => p.role && (win === 'infiltrators' ? p.role === 'infiltrator' : p.role !== 'infiltrator'))
      .map((w) => ({ id: w.id, display_name: w.display_name, avatar_url: w.avatar_url, is_mayor: w.is_mayor }))
      .sort((x, y) => (y.is_mayor ? 1 : 0) - (x.is_mayor ? 1 : 0) || x.display_name.localeCompare(y.display_name))
    return reply(s, { winner_side: win, winners })
  }),

  /** "Atribuir XP e Gold" → na app é "Guardar prémios" (só modo Oficial; o envio ao site é pela fila). */
  awardRewards: (ctx, s, actor) => {
    if (!isHost(actor)) return err(s, 'Apenas o Narrador ou um administrador podem atribuir prémios.')
    if (ctx.mode !== 'official') return err(s, 'O modo Comunidade não dá XP nem Gold.')
    if (s.session.status !== 'finished') return err(s, 'O jogo ainda não terminou.')
    if (s.rewards_saved_at) return err(s, 'Os prémios já foram atribuídos a esta sessão.')
    const rewards = computeRewards(s)
    const awarded = rewards.filter((r) => !r.is_bot && r.user_id && (r.xp > 0 || r.gold > 0)).length
    const skipped = rewards.filter((r) => r.is_bot || !r.user_id).length
    return reply({ ...s, rewards_saved_at: iso(ctx.nowMs), session: { ...s.session, rewards_awarded: true } }, { ok: true, awarded, skipped_bots: skipped }, { resultReady: true })
  },

  sendChatMessage: (ctx, s, actor, a) => {
    const channel = a.channel as VanaCampMessage['channel']
    if (!['lobby', 'infiltrators', 'day', 'dead'].includes(channel)) return err(s, 'Canal inválido.')
    const trimmed = String(a.content ?? '').trim().slice(0, 500)
    if (!trimmed) return err(s, 'Mensagem vazia.')
    const r = resolveActor(s, actor, a.actAsPlayerId)
    if ('error' in r) return err(s, r.error)
    const me = r.player
    if (channel === 'infiltrators' && (me.role !== 'infiltrator' || !me.is_alive)) return err(s, 'Canal restrito a infiltrados vivos.')
    if (channel === 'day' && !me.is_alive) return err(s, 'Já estás em casa — não podes falar na assembleia.')
    if (channel === 'dead' && me.is_alive) return err(s, 'Canal restrito a quem já foi para casa.')
    const msg: VanaCampMessage = { id: ctx.newId(), session_id: s.session.id, channel, sender_player_id: me.id, content: trimmed, created_at: iso(ctx.nowMs) }
    // Os ecrãs do site leem no máximo as últimas 300 — não guardar mais do que isso.
    return reply({ ...s, messages: [...s.messages, msg].slice(-400) })
  },
}

function upsertVote(s: VCState, ctx: RoomContext, day: number, vote_type: VanaCampVote['vote_type'], voter: string, target: string): VCState {
  const existing = s.votes.find((v) => v.day_number === day && v.vote_type === vote_type && v.voter_player_id === voter)
  if (existing) return { ...s, votes: s.votes.map((v) => (v.id === existing.id ? { ...v, target_player_id: target } : v)) }
  return { ...s, votes: [...s.votes, { id: ctx.newId(), session_id: s.session.id, day_number: day, vote_type, voter_player_id: voter, target_player_id: target, created_at: iso(ctx.nowMs) }] }
}

function aliveSorted(s: VCState) {
  return s.players.filter((p) => p.is_alive).sort((a, b) => a.display_name.localeCompare(b.display_name))
}

// ── Handlers do núcleo ────────────────────────────────────────────────

const handlers: GameServerModule<VCState>['handlers'] = {}
for (const [name, fn] of Object.entries(actions)) {
  handlers[`camp:${name}`] = (ctx, state, actor, payload) => fn(ctx, state, actor, (payload ?? {}) as Args)
}

/** Entrar (como joinSessionByCode do site): nome no modo Comunidade, membro no modo Oficial. */
handlers['system:join'] = (ctx, s, actor, payload) => {
  if (actor.role !== 'system') return err(s, 'Sem permissões')
  const p = (payload ?? {}) as { name?: unknown; userId?: unknown }
  const fail = (e: string) => ({ state: s, reply: { ok: false, error: e } })
  if (s.session.status === 'finished' || s.session.status === 'cancelled') return fail('Esta sessão já terminou.')

  const member = ctx.mode === 'official' && typeof p.userId === 'string' ? s.members?.find((m) => m.id === p.userId) ?? null : null
  if (ctx.mode === 'official') {
    // O VanaCamp do site é só para membros com conta: sem convidados.
    if (!member) return fail('Escolhe o teu nome na lista de membros.')
    const existing = s.players.find((x) => x.user_id === member.id)
    if (existing) {
      if (!existing.released) return fail('Este membro já está na sala. Se mudaste de telemóvel, pede ao Narrador para te libertar.')
      const key = ctx.newId()
      return { state: updatePlayers(s, (x) => (x.id === existing.id ? { ...x, released: false, player_key: key } : x)), reply: { ok: true, participantId: existing.id, playerKey: key, sessionId: s.session.id } }
    }
  }
  if (s.session.status !== 'lobby') return fail('A sessão já começou — não é possível entrar agora.')
  const name = member ? shortDisplayName(member.nome) : typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim().slice(0, 30) : ''
  if (name.length < 2) return fail('Escreve o teu nome (pelo menos 2 letras).')
  if (!member && s.players.some((x) => x.display_name.toLowerCase() === name.toLowerCase())) return fail('Já há alguém com esse nome. Escolhe outro.')
  const id = ctx.newId()
  const player: VCPlayer = {
    id, session_id: s.session.id,
    // Modo Comunidade: sem conta — o id do jogador serve de "user_id" (os ecrãs do site procuram a linha por user_id).
    user_id: member ? member.id : `local:${id}`,
    display_name: name, role: null, is_mayor: false, is_alive: true, is_bot: false,
    eliminated_on_day: null, eliminated_by: null, joined_at: iso(ctx.nowMs), player_key: ctx.newId(),
    avatar_url: member ? memberAvatarUrl(member) : null,
  }
  return { state: { ...s, players: [...s.players, player] }, reply: { ok: true, participantId: id, playerKey: player.player_key, sessionId: s.session.id } }
}

/** Saiu do lobby e não voltou (presença): sai, como o botão "Sair" do site. Nunca a meio do jogo. */
handlers['system:leave'] = (_ctx, s, actor, payload) => {
  if (actor.role !== 'system' || s.session.status !== 'lobby') return { state: s }
  const id = (payload as { participantId?: string })?.participantId
  const who = s.players.find((p) => p.id === id && !p.is_bot)
  if (!who) return { state: s }
  return {
    state: { ...s, players: s.players.filter((p) => p.id !== id) },
    removed: [{ playerId: who.id, reason: 'inactive' }],
    toast: { message: `${who.display_name} saiu da sala`, description: 'Removido da lista automaticamente.', icon: '👋' },
  }
}

/** Libertar um membro (modo Oficial) para entrar noutro telemóvel. */
handlers['host:releaseMember'] = (_ctx, s, actor, payload) => {
  if (!isHost(actor)) return err(s, 'Apenas o Narrador.')
  const who = s.players.find((p) => p.id === (payload as { participantId?: string })?.participantId)
  if (!who || who.is_bot || !s.members?.some((m) => m.id === who.user_id)) return err(s, 'Só se libertam membros do clube.')
  // Como no VanaQuest: só antes do jogo começar (decisão do Daniel).
  if (s.session.status !== 'lobby') return err(s, 'Só se pode libertar antes do jogo começar.')
  return {
    state: updatePlayers(s, (p) => (p.id === who.id ? { ...p, released: true, player_key: `released-${p.id}` } : p)),
    reply: { ok: true },
    removed: [{ playerId: who.id, reason: 'removed' }],
  }
}

/** QR em grande no projetor (o "broadcast" vc-present-cmd do site). */
handlers['host:display'] = (_ctx, s, actor, payload) => {
  if (!isHost(actor)) return err(s, 'Apenas o Narrador.')
  const q = (payload as { qrZoomed?: unknown })?.qrZoomed
  return typeof q === 'boolean' ? { state: { ...s, display: { qrZoomed: q } }, reply: {} } : { state: s, reply: {} }
}

// ── O que cada ecrã pode ver (RLS do site) ────────────────────────────

/** Tabelas visíveis para um ecrã. O substituto do cliente Supabase responde às consultas a partir daqui. */
export interface VCView {
  me: { id: string; user_id: string | null; display_name: string; is_alive: boolean } | null
  tables: {
    vanacamp_sessions: VanaCampSession[]
    vanacamp_players: Omit<VCPlayer, 'player_key'>[]
    vanacamp_players_public: Omit<VCPlayer, 'player_key' | 'role'>[]
    vanacamp_night_actions: VanaCampNightAction[]
    vanacamp_votes: VanaCampVote[]
    vanacamp_messages: VanaCampMessage[]
    vanacamp_events: VCEvent[]
  }
  display: VCState['display']
  members: { id: string; nome: string; avatar_url: string | null; taken: boolean }[] | null
  rewards_saved_at: string | null
}

function publicPlayer(p: VCPlayer) {
  const { player_key: _k, ...rest } = p
  return rest
}

export function viewFor(s: VCState, viewer: Viewer, mode: 'community' | 'official'): VCView {
  const host = viewer === 'control' || viewer === 'presentation'
  const meId = typeof viewer === 'object' ? viewer.playerId : null
  const me = meId ? s.players.find((p) => p.id === meId) ?? null : null
  const amInfiltrator = me?.role === 'infiltrator'

  const players = host ? s.players : s.players.filter((p) => p.id === me?.id || (p.role === 'infiltrator' && amInfiltrator))
  const events = host ? s.events : me ? s.events.filter((e) => {
    if (e.event_type === 'eyes_closed') return false
    if (e.event_type !== 'vibrate') return true
    const ids = (e.payload as { target_player_ids?: unknown }).target_player_ids
    return !Array.isArray(ids) || ids.includes(me.id)
  }) : []
  const messages = host ? s.messages : me ? s.messages.filter((m) =>
    m.channel === 'lobby' || m.channel === 'day'
    || (m.channel === 'infiltrators' && amInfiltrator)
    || (m.channel === 'dead' && !me.is_alive)) : []

  return {
    me: me && { id: me.id, user_id: me.user_id, display_name: me.display_name, is_alive: me.is_alive },
    tables: {
      vanacamp_sessions: [s.session],
      vanacamp_players: players.map(publicPlayer),
      vanacamp_players_public: s.players.map((p) => { const { player_key: _k, role: _r, ...rest } = p; return rest }),
      vanacamp_night_actions: host ? s.night_actions : s.night_actions.filter((a) => a.actor_player_id === me?.id),
      vanacamp_votes: host || me ? s.votes : [],
      vanacamp_messages: messages,
      vanacamp_events: events,
    },
    display: s.display,
    // Lista "Quem és tu?" (modo Oficial), só para quem ainda não entrou.
    members: mode === 'official' && s.members && !me
      ? s.members.map((m) => {
          const part = s.players.find((x) => x.user_id === m.id)
          return { id: m.id, nome: m.nome, avatar_url: memberAvatarUrl(m), taken: !!part && !part.released }
        })
      : null,
    rewards_saved_at: s.rewards_saved_at,
  }
}

/**
 * Histórico de papéis por membro (os 3 jogos terminados mais recentes, neste PC), para o
 * preview do Narrador — como getRolePreviewData do site, que lê os jogos anteriores.
 */
export function campRoleHistory(closed: { id: string; state: unknown; updatedAt: string }[]): Record<string, VanaCampRoleHistoryEntry[]> {
  const out: Record<string, VanaCampRoleHistoryEntry[]> = {}
  for (const room of closed) {
    const st = room.state as Partial<VCState> | null
    if (!st?.session || st.session.status !== 'finished' || !Array.isArray(st.players)) continue
    for (const p of st.players) {
      if (!p.user_id || p.user_id.startsWith('local:') || !p.role) continue
      const arr = (out[p.user_id] ??= [])
      if (arr.length < 3) arr.push({ session_id: room.id, role: p.role, was_mayor: p.is_mayor, ended_at: st.session.ended_at ?? null })
    }
  }
  return out
}

// ── Módulo ────────────────────────────────────────────────────────────

export const vanaCampServer: GameServerModule<VCState> = {
  id: 'vana-camp',
  nome: 'VanaCamp',
  contentKind: null,

  createRoom(ctx, setup) {
    const cfg = setup as VCSetup
    return {
      session: {
        id: ctx.roomId,
        host_id: 'host',
        code: ctx.pin,
        status: 'lobby',
        phase_started_at: null,
        phase_ends_at: null,
        phase_paused_at: null,
        day_number: 0,
        chat_mode: cfg.chat_mode === 'remote' ? 'remote' : 'presencial',
        mayor_mode: (['none', 'auto', 'vote_day1', 'manual'] as const).includes(cfg.mayor_mode) ? cfg.mayor_mode : 'none',
        role_assignment_mode: (['auto', 'auto_custom', 'manual'] as const).includes(cfg.role_assignment_mode) ? cfg.role_assignment_mode : 'auto',
        config_json: {},
        winner_side: null,
        rewards_awarded: false,
        // Vana Local: "sessão de teste" = bots permitidos, e isso é sempre (e só) no modo Comunidade,
        // que nunca dá XP/Gold. No modo Oficial não há bots.
        is_test_session: ctx.mode === 'community',
        created_at: iso(ctx.nowMs),
        ended_at: null,
      },
      players: [],
      night_actions: [],
      votes: [],
      messages: [],
      events: [],
      display: { qrZoomed: false },
      members: ctx.mode === 'official' ? cfg.members ?? [] : null,
      history: cfg.history ?? {},
      rewards_saved_at: null,
    }
  },

  handlers,

  publicState(state, viewer, view) {
    return viewFor(state, viewer, view.mode)
  },

  hasPlayer: (state, playerId) => state.players.some((p) => p.id === playerId),
  playerKey: (state, playerId) => state.players.find((p) => p.id === playerId)?.player_key ?? null,
  isFinished: (state) => state.session.status === 'finished' || state.session.status === 'cancelled',
  title: (state) => `Código ${state.session.code}`,

  buildResultBatch(state, ctx): ResultBatch {
    return {
      local_session_id: ctx.roomId,
      game_id: 'vana-camp',
      played_at: state.session.created_at,
      content_ids: [],
      participants: state.players.filter((p) => !p.is_bot).map((p) => ({
        local_id: p.id,
        user_id: p.user_id && !p.user_id.startsWith('local:') ? p.user_id : null,
        guest_name: null,
        rewards_recipient_id: null,
        rewards_skipped: false,
      })),
      // O site refaz tudo a partir disto: papéis, ações da noite, votos e eventos.
      actions: [{
        session: {
          chat_mode: state.session.chat_mode, mayor_mode: state.session.mayor_mode, role_assignment_mode: state.session.role_assignment_mode,
          day_number: state.session.day_number, winner_side: state.session.winner_side, ended_at: state.session.ended_at,
          is_test_session: state.session.is_test_session,
        },
        players: state.players.map(({ id, user_id, display_name, role, is_mayor, is_alive, is_bot, eliminated_on_day, eliminated_by, joined_at }) =>
          ({ id, user_id: user_id && !user_id.startsWith('local:') ? user_id : null, display_name, role, is_mayor, is_alive, is_bot, eliminated_on_day, eliminated_by, joined_at })),
        night_actions: state.night_actions.map(({ day_number, phase, actor_player_id, target_player_id, result, created_at }) => ({ day_number, phase, actor_player_id, target_player_id, result, created_at })),
        votes: state.votes.map(({ day_number, vote_type, voter_player_id, target_player_id, created_at }) => ({ day_number, vote_type, voter_player_id, target_player_id, created_at })),
        events: state.events.filter((e) => e.event_type !== 'vibrate' && e.event_type !== 'eyes_closed').map(({ day_number, event_type, payload, created_at }) => ({ day_number, event_type, payload, created_at })),
      }],
    }
  },
}
