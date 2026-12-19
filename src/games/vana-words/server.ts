/**
 * VanaWords — lógica do jogo no servidor local.
 *
 * Adaptado de desbravadores-abrantes/lib/actions/vana-words.ts @ aca118e: as mesmas
 * fases (lobby → equipas → sorteio dos Arautos → jogo → fim), validações, regras da
 * dica e dos palpites e prémios, sobre estado em memória. Cada ecrã recebe só o que as
 * regras do site lhe deixam ver: as cores das palavras escondidas só vão para o
 * anfitrião e para os Arautos (get_vanawords_with_teams); os outros recebem a grelha
 * pública (get_vanawords_public), com as cores só das reveladas (e de todas no fim).
 *
 * O VanaWords não tem tempos: é sempre o anfitrião que avança.
 */
import type { GameServerModule, HandlerResult, RoomContext, Viewer, Actor, ResultBatch } from '../../shared/types'
import { generateWordGrid, proposeTeams, selectArauto, type PlayerForTeam } from '../../shared/utils/vana-words'
import { shortDisplayName } from '../../shared/utils/display-name'
import type {
  TeamId, VanaWordsGuess, VanaWordsPlayer, VanaWordsSession, VanaWordsTurn, VanaWordsWord, WordTeam,
} from '../../shared/site-types/vana-words'

// ── Estado ────────────────────────────────────────────────────────────

export interface VWPlayer extends VanaWordsPlayer {
  player_key: string
  released?: boolean
}

export interface VWMember { id: string; nome: string; hasAvatar?: boolean }

export interface VWState {
  session: VanaWordsSession
  players: VWPlayer[]
  words: VanaWordsWord[]
  guesses: VanaWordsGuess[]
  turns: VanaWordsTurn[]
  display: { qrZoomed: boolean; musicEnabled: boolean }
  /** Banco de palavras (da comunidade ou do pacote oficial). Com menos de 25, usa a lista do site. */
  wordPool: string[]
  /** Modo Oficial: membros do clube ("Quem és tu?"); null no modo Comunidade. */
  members: VWMember[] | null
  /** Última vez que cada membro foi Arauto, neste PC (para o sorteio). */
  arautoHistory: Record<string, string>
  rewards_saved_at: string | null
}

export interface VWSetup {
  wordPool?: string[]
  members?: VWMember[]
  arautoHistory?: Record<string, string>
}

const iso = (ms: number) => new Date(ms).toISOString()
export const memberAvatarUrl = (m: VWMember) => (m.hasAvatar ? `/api/play/avatar/${encodeURIComponent(m.id)}` : null)
/** Prémios do site (awardVanaWordsPoints): vencedores 100 XP + 50 Gold, quem perde 40 XP + 20 Gold. */
export const VANA_WORDS_REWARDS = { win: { xp: 100, gold: 50 }, lose: { xp: 40, gold: 20 } }

type R = HandlerResult<VWState>
const reply = (state: VWState, value: unknown = {}, extra: Omit<R, 'state' | 'reply'> = {}): R => ({ state, reply: value, ...extra })
const err = (state: VWState, error: string): R => ({ state, reply: { error } })
const isHost = (a: Actor) => a.role === 'control'
const other = (t: TeamId): TeamId => (t === 'a' ? 'b' : 'a')
const withSession = (s: VWState, patch: Partial<VanaWordsSession>): VWState => ({ ...s, session: { ...s.session, ...patch } })
const updatePlayers = (s: VWState, fn: (p: VWPlayer) => VWPlayer): VWState => ({ ...s, players: s.players.map(fn) })
const normalize = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/** O jogador deste telemóvel (ou o bot que o anfitrião controla, só no modo Comunidade). */
function actingPlayer(s: VWState, actor: Actor, asBotId?: unknown): VWPlayer | null {
  if (typeof asBotId === 'string' && asBotId) {
    if (!isHost(actor) || !s.session.is_test_session) return null
    return s.players.find((p) => p.id === asBotId && p.is_bot) ?? null
  }
  if (actor.role !== 'player') return null
  return s.players.find((p) => p.id === actor.playerId) ?? null
}

/** Arautos recentes (para o sorteio): do histórico deste PC. */
function recentArautos(s: VWState) {
  return Object.entries(s.arautoHistory).map(([user_id, last_at]) => ({ user_id, last_at }))
}

function lastTurn(s: VWState): VanaWordsTurn | null {
  return s.turns.reduce<VanaWordsTurn | null>((acc, t) => (!acc || t.turn_order > acc.turn_order ? t : acc), null)
}

const updateLastTurn = (s: VWState, patch: Partial<VanaWordsTurn>): VWState => {
  const last = lastTurn(s)
  return last ? { ...s, turns: s.turns.map((t) => (t.id === last.id ? { ...t, ...patch } : t)) } : s
}

// ── Ações (os nomes são os das server actions do site) ────────────────

type Args = Record<string, unknown>
type H = (ctx: RoomContext, s: VWState, actor: Actor, a: Args) => R
const hostOnly = (fn: H): H => (ctx, s, actor, a) => (isHost(actor) ? fn(ctx, s, actor, a) : err(s, 'Sem permissão'))

const actions: Record<string, H> = {
  /** Propor equipas e gerar a grelha (proposeVanaWordsTeams). */
  proposeTeams: hostOnly((ctx, s) => {
    if (s.session.status !== 'lobby') return err(s, 'Estado inválido')
    if (s.players.length < 4) return err(s, 'Precisas de pelo menos 4 jogadores (2 por equipa: um Arauto e um que adivinha).')
    const { teamA, teamB } = proposeTeams(s.players.map(({ id, user_id, display_name, section }) => ({ id, user_id, display_name, section })))
    const a = new Set(teamA.map((p) => p.id))
    const b = new Set(teamB.map((p) => p.id))
    const next = updatePlayers(s, (p) => ({ ...p, team: a.has(p.id) ? 'a' : b.has(p.id) ? 'b' : p.team }))
    const grid = generateWordGrid(s.wordPool.length >= 25 ? s.wordPool : undefined)
    const words: VanaWordsWord[] = grid.map((w) => ({ id: ctx.newId(), session_id: s.session.id, word: w.word, team: w.team, grid_pos: w.grid_pos, is_revealed: false, revealed_at: null }))
    return reply(withSession({ ...next, words }, { status: 'team_preview' }))
  }),

  movePlayer: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'team_preview') return reply(s)
    const to = a.toTeam === 'b' ? 'b' : 'a'
    return reply(updatePlayers(s, (p) => (p.id === a.playerId ? { ...p, team: to, swap_requested: false } : p)))
  }),

  requestSwap: (_c, s, actor, a) => {
    if (s.session.status !== 'team_preview') return err(s, 'Estado inválido')
    const me = actingPlayer(s, actor)
    if (!me) return err(s, 'Não estás nesta sessão')
    return reply(updatePlayers(s, (p) => (p.id === me.id ? { ...p, swap_requested: !!a.requested } : p)))
  },

  respondSwap: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'team_preview') return err(s, 'Sem permissão')
    const who = s.players.find((p) => p.id === a.playerId)
    if (a.accept) {
      if (!who?.team) return err(s, 'Jogador sem equipa')
      return reply(updatePlayers(s, (p) => (p.id === who.id ? { ...p, team: other(who.team as TeamId), swap_requested: false } : p)))
    }
    return reply(updatePlayers(s, (p) => (p.id === a.playerId ? { ...p, swap_requested: false } : p)))
  }),

  /** Confirmar equipas e sortear um Arauto por equipa (confirmVanaWordsTeams). */
  confirmTeams: hostOnly((_c, s) => {
    if (s.session.status !== 'team_preview') return err(s, 'Estado inválido')
    const toTeam = (t: TeamId) => s.players.filter((p) => p.team === t).map(({ id, user_id, display_name, section }) => ({ id, user_id, display_name, section }) as PlayerForTeam)
    const teamA = toTeam('a')
    const teamB = toTeam('b')
    if (!teamA.length || !teamB.length) return err(s, 'Equipas vazias')
    const arautoA = selectArauto(teamA, recentArautos(s))
    const arautoB = selectArauto(teamB, recentArautos(s))
    const next = updatePlayers(s, (p) => ({ ...p, is_arauto: p.id === arautoA.id || p.id === arautoB.id }))
    return reply(withSession(next, { status: 'arauto_spin' }))
  }),

  /** Trocar o Arauto (sorteio, ou escolha do anfitrião; com ou sem roleta). */
  rerollArauto: hostOnly((_c, s, _a, a) => {
    if (s.session.status !== 'arauto_spin' && s.session.status !== 'arauto_ready') return err(s, 'Estado inválido')
    const team: TeamId = a.team === 'b' ? 'b' : 'a'
    const teamPlayers = s.players.filter((p) => p.team === team)
    if (teamPlayers.length < 2) return err(s, 'Não há jogadores suficientes para trocar.')
    const current = teamPlayers.find((p) => p.is_arauto)
    const candidates = teamPlayers.filter((p) => !p.is_arauto)
    if (!candidates.length) return err(s, 'Sem candidatos')
    const opts = (a.opts ?? {}) as { playerId?: string; instant?: boolean }
    let chosen: { id: string }
    if (opts.playerId) {
      const picked = candidates.find((p) => p.id === opts.playerId)
      if (!picked) return err(s, 'Jogador inválido')
      chosen = picked
    } else {
      chosen = selectArauto(candidates.map(({ id, user_id, display_name, section }) => ({ id, user_id, display_name, section })), recentArautos(s))
    }
    let next = s
    if (s.session.status === 'arauto_spin') {
      next = withSession(next, team === 'a' ? { arauto_reveal_a: opts.instant ? 'instant' : 'spin' } : { arauto_reveal_b: opts.instant ? 'instant' : 'spin' })
    }
    next = updatePlayers(next, (p) => {
      if (p.id === current?.id) return { ...p, is_arauto: false }
      if (p.id === chosen.id) return { ...p, is_arauto: true, arauto_response: 'pending' }
      return p
    })
    return reply(next)
  }),

  /** O Arauto diz se aceita (só uma preferência para o anfitrião ver). */
  respondArautoChoice: (_c, s, actor, a) => {
    const me = actingPlayer(s, actor, a.asBotId)
    if (!me || !me.is_arauto) return err(s, 'Não és o Arauto desta equipa')
    return reply(updatePlayers(s, (p) => (p.id === me.id ? { ...p, arauto_response: a.accept ? 'accepted' : 'declined' } : p)))
  },

  confirmArautos: hostOnly((_c, s) => {
    if (s.session.status !== 'arauto_spin') return err(s, 'Estado inválido')
    return reply(withSession(s, { status: 'arauto_ready' }))
  }),

  /** Arautos prontos → começa o jogo, com o 1.º turno aberto (startVanaWordsGame). */
  startGame: hostOnly((ctx, s) => {
    if (s.session.status !== 'arauto_ready') return err(s, 'Estado inválido')
    const next = withSession(s, {
      status: 'playing', current_team: 'a', current_phase: 'hinting', started_at: iso(ctx.nowMs),
      board_version: (s.session.board_version ?? 0) + 1,
    })
    const turn: VanaWordsTurn = { id: ctx.newId(), session_id: s.session.id, team: 'a', hint_word: null, hint_number: null, words_revealed: [], end_reason: null, turn_order: 1, created_at: iso(ctx.nowMs) }
    return reply({ ...next, turns: [...next.turns, turn] })
  }),

  /** O Arauto da equipa da vez (ou o anfitrião) dá a dica (submitHint). */
  submitHint: (_c, s, actor, a) => {
    if (s.session.status !== 'playing' || s.session.current_phase !== 'hinting') return err(s, 'Estado inválido para submeter dica.')
    const me = actor.role === 'player' ? s.players.find((p) => p.id === actor.playerId) : null
    if (!isHost(actor) && (!me || !me.is_arauto || me.team !== s.session.current_team)) return err(s, 'Não és o Arauto da equipa activa.')
    const clean = String(a.hintWord ?? '').trim()
    if (!clean) return err(s, 'Escreve uma dica.')
    if (/[\s-]/.test(clean)) return err(s, 'A dica tem de ser uma única palavra.')
    if (clean.length > 40) return err(s, 'A dica é demasiado comprida.')
    if (s.words.some((w) => normalize(w.word) === normalize(clean))) return err(s, 'A dica não pode ser uma palavra que está no quadro.')
    const n = Math.min(5, Math.max(1, Math.floor(Number(a.hintNumber)) || 1))
    let next = withSession(s, { current_hint: clean.toUpperCase(), current_hint_number: n, current_phase: 'guessing', guesses_remaining: n + 1 })
    next = updateLastTurn(next, { hint_word: clean.toUpperCase(), hint_number: n })
    return reply({ ...next, guesses: [] })
  },

  /** Palpite de um jogador (ou de um bot, pelo anfitrião, no modo Comunidade). */
  toggleGuess: (ctx, s, actor, a) => {
    if (s.session.status !== 'playing' || s.session.current_phase !== 'guessing') return err(s, 'Não é a fase de palpites.')
    let me: VWPlayer | null
    if (typeof a.asBotId === 'string' && a.asBotId) {
      if (!isHost(actor) || !s.session.is_test_session) return err(s, 'Sem permissão para impersonar bots.')
      me = s.players.find((p) => p.id === a.asBotId && p.is_bot) ?? null
      if (!me || me.team !== s.session.current_team) return err(s, 'Não é a vez deste bot.')
    } else {
      me = actor.role === 'player' ? s.players.find((p) => p.id === actor.playerId) ?? null : null
      if (!me || me.team !== s.session.current_team) return err(s, 'Não é a tua vez.')
    }
    if (me.is_arauto) return err(s, 'O Arauto não pode votar.')
    const word = s.words.find((w) => w.id === a.wordId)
    if (!word || word.is_revealed) return err(s, 'Palavra inválida')
    const mine = s.guesses.filter((g) => g.word_id === word.id && g.player_id === me.id)
    if (mine.length) return reply({ ...s, guesses: s.guesses.filter((g) => !(g.word_id === word.id && g.player_id === me.id)) })
    const guess: VanaWordsGuess = { id: ctx.newId(), session_id: s.session.id, word_id: word.id, player_id: me.id, created_at: iso(ctx.nowMs) }
    return reply({ ...s, guesses: [...s.guesses, guess] })
  },

  /** O anfitrião confirma a palavra escolhida pela equipa (confirmWord). */
  confirmWord: hostOnly((ctx, s, _a, a) => {
    if (s.session.status !== 'playing' || s.session.current_phase !== 'guessing') return err(s, 'Estado inválido')
    const word = s.words.find((w) => w.id === a.wordId)
    if (!word || word.is_revealed) return err(s, 'Palavra inválida')
    const current = s.session.current_team as TeamId
    const opp = other(current)

    let next: VWState = { ...s, words: s.words.map((w) => (w.id === word.id ? { ...w, is_revealed: true, revealed_at: iso(ctx.nowMs) } : w)), guesses: [] }
    let endReason: VanaWordsTurn['end_reason'] = null
    let nextTeam: TeamId = current
    let nextPhase: 'hinting' | 'guessing' = 'guessing'
    let nextGuesses = (s.session.guesses_remaining ?? 1) - 1
    let status: VanaWordsSession['status'] = 'playing'
    let winner: TeamId | null = null
    let winReason: VanaWordsSession['win_reason'] = null

    if (word.team === 'black') {
      endReason = 'black'; winner = opp; winReason = 'black_hit'; status = 'finished'
    } else if (word.team === opp) {
      endReason = 'opponent'; nextTeam = opp; nextPhase = 'hinting'; nextGuesses = 0
    } else if (word.team === 'neutral') {
      endReason = 'neutral'; nextTeam = opp; nextPhase = 'hinting'; nextGuesses = 0
    } else if (nextGuesses <= 0) {
      endReason = 'limit'; nextTeam = opp; nextPhase = 'hinting'; nextGuesses = 0
    }

    // Alguma equipa revelou todas as suas palavras?
    if (status !== 'finished') {
      for (const t of ['a', 'b'] as TeamId[]) {
        const all = next.words.filter((w) => w.team === t)
        if (all.length > 0 && all.every((w) => w.is_revealed)) { status = 'finished'; winner = t; winReason = 'all_found'; break }
      }
    }

    // Histórico do turno
    const last = lastTurn(next)
    if (last && (last.end_reason === null || !endReason)) {
      next = updateLastTurn(next, {
        words_revealed: [...(last.words_revealed ?? []), { word: word.word, team: word.team as WordTeam }],
        ...(endReason ? { end_reason: endReason } : {}),
      })
    }
    if (endReason && status === 'playing') {
      const t: VanaWordsTurn = { id: ctx.newId(), session_id: s.session.id, team: nextTeam, hint_word: null, hint_number: null, words_revealed: [], end_reason: null, turn_order: (last?.turn_order ?? 0) + 1, created_at: iso(ctx.nowMs) }
      next = { ...next, turns: [...next.turns, t] }
    }
    const enteringHinting = status === 'playing' && nextPhase === 'hinting'
    next = withSession(next, {
      status,
      current_team: status === 'finished' ? s.session.current_team : nextTeam,
      current_phase: status === 'finished' ? s.session.current_phase : nextPhase,
      current_hint: enteringHinting ? null : s.session.current_hint,
      current_hint_number: enteringHinting ? null : s.session.current_hint_number,
      guesses_remaining: nextGuesses,
      winner_team: winner,
      win_reason: winReason,
      board_version: (s.session.board_version ?? 0) + 1,
      ended_at: status === 'finished' ? iso(ctx.nowMs) : null,
    })
    return reply(next)
  }),

  /** O anfitrião passa a vez (passTurn). */
  passTurn: hostOnly((ctx, s) => {
    if (s.session.status !== 'playing' || s.session.current_phase !== 'guessing') return err(s, 'Estado inválido')
    const nextTeam = other(s.session.current_team as TeamId)
    const last = lastTurn(s)
    let next = updateLastTurn({ ...s, guesses: [] }, { end_reason: 'pass' })
    const t: VanaWordsTurn = { id: ctx.newId(), session_id: s.session.id, team: nextTeam, hint_word: null, hint_number: null, words_revealed: [], end_reason: null, turn_order: (last?.turn_order ?? 0) + 1, created_at: iso(ctx.nowMs) }
    next = { ...next, turns: [...next.turns, t] }
    return reply(withSession(next, { current_team: nextTeam, current_phase: 'hinting', current_hint: null, current_hint_number: null, guesses_remaining: 0 }))
  }),

  /** "Atribuir XP e Gold" → "Guardar prémios" (só modo Oficial; o envio é pela fila). */
  awardPoints: (ctx, s, actor) => {
    if (!isHost(actor)) return err(s, 'Sem permissão')
    if (ctx.mode !== 'official') return err(s, 'O modo Comunidade não dá XP nem Gold.')
    if (s.session.status !== 'finished') return err(s, 'O jogo ainda não terminou.')
    if (s.rewards_saved_at) return err(s, 'Pontos já atribuídos.')
    if (!s.session.winner_team) return err(s, 'Sem vencedor definido.')
    const at = iso(ctx.nowMs)
    return reply(withSession({ ...s, rewards_saved_at: at }, { rewards_awarded: true }), {}, { resultReady: true })
  },

  /** Bot (só no modo Comunidade). */
  addBot: hostOnly((ctx, s, _a, a) => {
    if (!s.session.is_test_session) return err(s, 'Os bots só existem no modo Comunidade.')
    if (s.session.status !== 'lobby') return err(s, 'Só podes adicionar bots no lobby.')
    const name = String(a.displayName ?? '').trim().slice(0, 30)
    if (!name) return err(s, 'Nome inválido.')
    if (s.players.some((p) => p.display_name.trim().toLocaleLowerCase('pt-PT') === name.toLocaleLowerCase('pt-PT'))) {
      return err(s, `Já existe um jogador chamado "${name}" nesta sessão.`)
    }
    const bot: VWPlayer = {
      id: ctx.newId(), session_id: s.session.id, user_id: null, display_name: name, avatar_url: null, section: null, team: null,
      is_arauto: false, is_bot: true, swap_requested: false, arauto_response: 'pending', joined_at: iso(ctx.nowMs), player_key: ctx.newId(),
    }
    return reply({ ...s, players: [...s.players, bot] }, { botId: bot.id })
  }),

  /** O anfitrião controla um bot (getVanaWordsBotForImpersonation). */
  getBot: hostOnly((_c, s, _a, a) => {
    if (!s.session.is_test_session) return err(s, 'Bot não encontrado.')
    const bot = s.players.find((p) => p.id === a.playerId && p.is_bot)
    if (!bot) return err(s, 'Bot não encontrado.')
    return reply(s, { bot: { id: bot.id, display_name: bot.display_name, team: bot.team, is_arauto: bot.is_arauto } })
  }),
}

const handlers: GameServerModule<VWState>['handlers'] = {}
for (const [name, fn] of Object.entries(actions)) {
  handlers[`words:${name}`] = (ctx, state, actor, payload) => fn(ctx, state, actor, (payload ?? {}) as Args)
}

/** Entrar (joinVanaWordsSession): nome no modo Comunidade; no Oficial só membros (como no site). */
handlers['system:join'] = (ctx, s, actor, payload) => {
  if (actor.role !== 'system') return err(s, 'Sem permissões')
  const p = (payload ?? {}) as { name?: unknown; userId?: unknown }
  const fail = (e: string) => ({ state: s, reply: { ok: false, error: e } })
  if (s.session.status === 'finished') return fail('Código inválido.')
  const member = ctx.mode === 'official' && typeof p.userId === 'string' ? s.members?.find((m) => m.id === p.userId) ?? null : null
  if (ctx.mode === 'official') {
    if (!member) return fail('Apenas membros do clube podem jogar.')
    const existing = s.players.find((x) => x.user_id === member.id)
    if (existing) {
      if (!existing.released) return fail('Este membro já está na sala. Se mudaste de telemóvel, pede ao anfitrião para te libertar.')
      const key = ctx.newId()
      return { state: updatePlayers(s, (x) => (x.id === existing.id ? { ...x, released: false, player_key: key } : x)), reply: { ok: true, participantId: existing.id, playerKey: key, sessionId: s.session.id } }
    }
  }
  if (s.session.status !== 'lobby') return fail('A sessão já começou.')
  const name = member ? shortDisplayName(member.nome) : typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim().slice(0, 30) : ''
  if (name.length < 2) return fail('Escreve o teu nome (pelo menos 2 letras).')
  if (!member && s.players.some((x) => x.display_name.toLocaleLowerCase('pt-PT') === name.toLocaleLowerCase('pt-PT'))) {
    return fail('Já há alguém com esse nome. Escolhe outro.')
  }
  const player: VWPlayer = {
    id: ctx.newId(), session_id: s.session.id, user_id: member?.id ?? null,
    // No modo Oficial guarda-se o nome completo (o site também): os ecrãs encurtam (shortDisplayNames).
    display_name: member ? member.nome : name,
    avatar_url: member ? memberAvatarUrl(member) : null, section: null, team: null,
    is_arauto: false, is_bot: false, swap_requested: false, arauto_response: 'pending', joined_at: iso(ctx.nowMs), player_key: ctx.newId(),
  }
  return { state: { ...s, players: [...s.players, player] }, reply: { ok: true, participantId: player.id, playerKey: player.player_key, sessionId: s.session.id } }
}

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

/** Libertar um membro (modo Oficial) — só no lobby, como nos outros jogos. */
handlers['host:releaseMember'] = (_ctx, s, actor, payload) => {
  if (!isHost(actor)) return err(s, 'Sem permissão')
  const who = s.players.find((p) => p.id === (payload as { participantId?: string })?.participantId)
  if (!who || who.is_bot || !who.user_id) return err(s, 'Só se libertam membros do clube.')
  if (s.session.status !== 'lobby') return err(s, 'Só se pode libertar antes do jogo começar.')
  return { state: updatePlayers(s, (p) => (p.id === who.id ? { ...p, released: true, player_key: `released-${p.id}` } : p)), reply: { ok: true }, removed: [{ playerId: who.id, reason: 'removed' }] }
}

/** QR em grande / música (o broadcast "vanawords-present" do site). */
handlers['host:display'] = (_ctx, s, actor, payload) => {
  if (!isHost(actor)) return err(s, 'Sem permissão')
  const p = (payload ?? {}) as { qrZoomed?: unknown; musicEnabled?: unknown }
  const display = { ...s.display }
  if (typeof p.qrZoomed === 'boolean') display.qrZoomed = p.qrZoomed
  if (typeof p.musicEnabled === 'boolean') display.musicEnabled = p.musicEnabled
  return { state: { ...s, display }, reply: {} }
}

// ── O que cada ecrã vê ────────────────────────────────────────────────

export interface VWView {
  me: Omit<VWPlayer, 'player_key' | 'released'> | null
  tables: {
    vanawords_sessions: VanaWordsSession[]
    vanawords_players: Omit<VWPlayer, 'player_key' | 'released'>[]
    vanawords_guesses: VanaWordsGuess[]
    vanawords_turns: VanaWordsTurn[]
    /** A tabela das palavras com as cores: só o anfitrião a lê (como no site). */
    vanawords_words: VanaWordsWord[]
  }
  rpc: Record<string, unknown>
  display: VWState['display']
  members: { id: string; nome: string; avatar_url: string | null; taken: boolean }[] | null
  rewards_saved_at: string | null
}

const publicPlayer = ({ player_key: _k, released: _r, ...rest }: VWPlayer) => rest

export function viewFor(s: VWState, viewer: Viewer, mode: 'community' | 'official'): VWView {
  const host = viewer === 'control'
  const meId = typeof viewer === 'object' ? viewer.playerId : null
  const me = meId ? s.players.find((p) => p.id === meId) ?? null : null
  const sorted = [...s.words].sort((a, b) => a.grid_pos - b.grid_pos)
  const finished = s.session.status === 'finished'
  const rpc: Record<string, unknown> = {
    // Grelha pública: cor só das palavras reveladas (e de todas no fim).
    get_vanawords_public: sorted.map((w) => ({ ...w, team: w.is_revealed || finished ? w.team : null })),
  }
  // Com as cores: só o anfitrião e os Arautos.
  if (host || me?.is_arauto) rpc.get_vanawords_with_teams = sorted
  return {
    me: me ? publicPlayer(me) : null,
    tables: {
      vanawords_sessions: [s.session],
      vanawords_players: s.players.map(publicPlayer),
      vanawords_guesses: s.guesses,
      vanawords_turns: s.turns,
      vanawords_words: host ? sorted : [],
    },
    rpc,
    display: s.display,
    members: mode === 'official' && s.members && !me
      ? s.members.map((m) => {
          const part = s.players.find((x) => x.user_id === m.id)
          return { id: m.id, nome: m.nome, avatar_url: memberAvatarUrl(m), taken: !!part && !part.released }
        })
      : null,
    rewards_saved_at: s.rewards_saved_at,
  }
}

/** Arautos dos jogos oficiais terminados neste PC: a última vez de cada membro. */
export function wordsArautoHistory(closed: { state: unknown; updatedAt: string }[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const room of closed) {
    const st = room.state as Partial<VWState> | null
    for (const p of st?.players ?? []) {
      if (!p.is_arauto || !p.user_id) continue
      const at = st?.session?.created_at ?? room.updatedAt
      if (!out[p.user_id] || out[p.user_id] < at) out[p.user_id] = at
    }
  }
  return out
}

// ── Módulo ────────────────────────────────────────────────────────────

export const vanaWordsServer: GameServerModule<VWState> = {
  id: 'vana-words',
  nome: 'VanaWords',
  contentKind: 'word-bank',

  createRoom(ctx, setup) {
    const cfg = (setup ?? {}) as VWSetup
    return {
      session: {
        id: ctx.roomId, host_id: 'host', code: ctx.pin, status: 'lobby', current_team: null, current_phase: null,
        current_hint: null, current_hint_number: null, guesses_remaining: 0, winner_team: null, win_reason: null,
        // Vana Local: "sessão de teste" = bots permitidos: sempre (e só) no modo Comunidade.
        board_version: 0, is_test_session: ctx.mode === 'community', rewards_awarded: false,
        arauto_reveal_a: 'spin', arauto_reveal_b: 'spin', created_at: iso(ctx.nowMs), started_at: null, ended_at: null,
      },
      players: [],
      words: [],
      guesses: [],
      turns: [],
      display: { qrZoomed: false, musicEnabled: true },
      wordPool: [...new Set((cfg.wordPool ?? []).map((w) => String(w).trim()).filter(Boolean))],
      members: ctx.mode === 'official' ? cfg.members ?? [] : null,
      arautoHistory: cfg.arautoHistory ?? {},
      rewards_saved_at: null,
    }
  },

  handlers,

  publicState(state, viewer, view) {
    return viewFor(state, viewer, view.mode)
  },

  hasPlayer: (s, id) => s.players.some((p) => p.id === id),
  playerKey: (s, id) => s.players.find((p) => p.id === id)?.player_key ?? null,
  isFinished: (s) => s.session.status === 'finished',
  title: (s) => `Código ${s.session.code}`,

  /** Lote para o site: equipas, a grelha e cada turno (dica e palavras reveladas). O site volta a jogar. */
  buildResultBatch(s, ctx): ResultBatch {
    const posOf = new Map(s.words.map((w) => [w.word, w.grid_pos]))
    return {
      local_session_id: ctx.roomId,
      game_id: 'vana-words',
      played_at: s.session.created_at,
      content_ids: [],
      participants: s.players.filter((p) => !p.is_bot).map((p) => ({
        local_id: p.id, user_id: p.user_id, guest_name: null, rewards_recipient_id: null, rewards_skipped: false,
      })),
      actions: [{
        session: { winner_team: s.session.winner_team, win_reason: s.session.win_reason, is_test_session: s.session.is_test_session, started_at: s.session.started_at, ended_at: s.session.ended_at },
        players: s.players.map(({ id, user_id, team, is_arauto, is_bot }) => ({ id, user_id, team, is_arauto, is_bot })),
        words: [...s.words].sort((a, b) => a.grid_pos - b.grid_pos).map(({ word, team, grid_pos }) => ({ word, team, grid_pos })),
        turns: [...s.turns].sort((a, b) => a.turn_order - b.turn_order).map((t) => ({
          turn_order: t.turn_order, team: t.team, hint_word: t.hint_word, hint_number: t.hint_number, end_reason: t.end_reason,
          revealed: (t.words_revealed ?? []).map((w) => posOf.get(w.word) ?? -1),
        })),
      }],
    }
  },
}
