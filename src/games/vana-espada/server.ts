/**
 * VanaEspada ("Onde Está?") — lógica do jogo no servidor local.
 *
 * Adaptado de desbravadores-abrantes @ aca118e:
 *   - lib/actions/vana-espada.ts (criar, entrar, responder, prémios)
 *   - supabase-setup-vana-espada.sql (vanaespada_open_round, _begin_round, _close_round,
 *     _show_leaderboard, _finish_session, _sync_answered e as RPC públicas)
 * As mesmas transições e condições, mas sobre estado em memória. A pontuação é a do
 * site (scoreLocate, em src/shared/utils/vana-espada.ts) e o tempo é medido aqui.
 *
 * Diferença do site: lá são os ecrãs que pedem "começa a ronda" / "fecha a ronda" quando
 * o tempo acaba; aqui o servidor é o único relógio e faz isso sozinho (onTick). Os
 * pedidos dos ecrãs continuam a funcionar (são condicionais e idempotentes).
 */
import type { GameServerModule, HandlerResult, RoomContext, Viewer, Actor, ResultBatch } from '../../shared/types'
import { getBook, isValidChapter } from '../../shared/utils/bible-books'
import { DEFAULT_LOCATE_SECONDS, isValidVerse, pickRounds, scoreLocate } from '../../shared/utils/vana-espada'
import { shortDisplayName } from '../../shared/utils/display-name'
import type { EspadaDifficulty, EspadaGuess, EspadaStatus, LocateBreakdown } from '../../shared/site-types/vana-espada'

// ── Estado ────────────────────────────────────────────────────────────

export interface VESessionRow {
  id: string
  pin: string
  status: EspadaStatus
  current_round: number
  total_rounds: number
  current_kind: 'locate' | null
  phase_started_at: string | null
  phase_ends_at: string | null
  answered_count: number
  found_count: number
  settings: { physical_bible_only: boolean }
  points_awarded_at: string | null
  created_at: string
  ended_at: string | null
}

export interface VERound {
  round_index: number
  kind: 'locate'
  verse_id: string
  book_id: number
  chapter: number
  verse_start: number
  verse_end: number
  excerpt: string | null
  translation: string | null
  time_seconds: number
  started_at: string | null
  closed_at: string | null
}

export interface VEPlayer {
  id: string
  player_key: string
  user_id: string | null
  is_guest: boolean
  display_name: string
  avatar_url: string | null
  total_points: number
  last_round_points: number | null
  rewards_recipient_id: string | null
  rewards_skipped: boolean
  joined_at: string
  /** Modo Oficial: o anfitrião libertou este membro para entrar noutro telemóvel. */
  released?: boolean
}

export interface VEAnswer {
  id: string
  round_index: number
  player_id: string
  guess_book: number | null
  guess_chapter: number | null
  guess_verse: number | null
  elapsed_ms: number
  is_correct: boolean
  points: number
  breakdown: LocateBreakdown
  answered_at: string
}

export interface VEMember { id: string; nome: string; hasAvatar?: boolean }

/** Um versículo do banco (da comunidade ou do pacote oficial). */
export interface VEVerse {
  id: string
  book_id: number
  chapter: number
  verse_start: number
  verse_end: number
  excerpt: string | null
  translation: string | null
  difficulty: EspadaDifficulty
}

export interface VEState {
  session: VESessionRow
  rounds: VERound[]
  players: VEPlayer[]
  answers: VEAnswer[]
  display: { qrZoomed: boolean; musicEnabled: boolean }
  /** Modo Oficial: membros do clube ("Quem és tu?" e a quem doar). */
  members: VEMember[] | null
  rewards_saved_at: string | null
}

export interface VESetup {
  /** Banco de onde se sorteiam as rondas (só versículos ativos com excerto). */
  verses: VEVerse[]
  rounds: number
  difficulty: EspadaDifficulty | 'any'
  timeSeconds: number
  /** Versículos usados nas últimas sessões deste PC (evita repetir). */
  excludeVerseIds?: string[]
  members?: VEMember[]
}

const iso = (ms: number) => new Date(ms).toISOString()
export const memberAvatarUrl = (m: VEMember) => (m.hasAvatar ? `/api/play/avatar/${encodeURIComponent(m.id)}` : null)
/** "Ronda 3/10" antes de cada ronda (no Modo A, 2 s). */
const READY_MS = 2000
const REVEALED: EspadaStatus[] = ['round_reveal', 'leaderboard', 'finished']

type R = HandlerResult<VEState>
const ok = (state: VEState, extra: Omit<R, 'state'> = {}): R => ({ state, ...extra })
const fail = (state: VEState, error: string): R => ({ state, reply: { ok: false, error } })
const isControl = (a: Actor) => a.role === 'control'

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

// ── Transições (as funções SQL do site) ───────────────────────────────

const withSession = (s: VEState, patch: Partial<VESessionRow>): VEState => ({ ...s, session: { ...s.session, ...patch } })

/** lobby/leaderboard → round_ready da ronda i (vanaespada_open_round). */
function openRound(s: VEState, i: number, now: number): VEState | null {
  if (!s.rounds.some((r) => r.round_index === i)) return null
  if (!['lobby', 'leaderboard'].includes(s.session.status) || s.session.current_round >= i) return null
  return withSession(s, {
    status: 'round_ready', current_round: i, current_kind: 'locate',
    phase_started_at: iso(now), phase_ends_at: iso(now + READY_MS), answered_count: 0, found_count: 0,
  })
}

/** round_ready → round_active (vanaespada_begin_round; 1 s de tolerância). */
function beginRound(s: VEState, i: number, now: number, force: boolean): VEState | null {
  const round = s.rounds.find((r) => r.round_index === i)
  if (!round || s.session.status !== 'round_ready' || s.session.current_round !== i) return null
  const ends = s.session.phase_ends_at ? Date.parse(s.session.phase_ends_at) : null
  if (!force && ends !== null && now < ends - 1000) return null
  const next = withSession(s, {
    status: 'round_active', phase_started_at: iso(now), phase_ends_at: iso(now + round.time_seconds * 1000),
    answered_count: 0, found_count: 0,
  })
  return { ...next, rounds: next.rounds.map((r) => (r.round_index === i ? { ...r, started_at: iso(now) } : r)) }
}

/** round_active → round_reveal + pontos consolidados (vanaespada_close_round). */
function closeRound(s: VEState, i: number, now: number, force: boolean): VEState | null {
  if (s.session.status !== 'round_active' || s.session.current_round !== i) return null
  const ends = s.session.phase_ends_at ? Date.parse(s.session.phase_ends_at) : null
  const allAnswered = s.players.length > 0 && s.session.answered_count >= s.players.length
  if (!force && ends !== null && now < ends && !allAnswered) return null
  const next = withSession(s, { status: 'round_reveal', phase_started_at: iso(now), phase_ends_at: null })
  return {
    ...next,
    rounds: next.rounds.map((r) => (r.round_index === i && !r.closed_at ? { ...r, closed_at: iso(now) } : r)),
    // Recalcula a partir das respostas (como o SQL): repetir dá sempre o mesmo.
    players: next.players.map((p) => {
      const mine = next.answers.filter((a) => a.player_id === p.id)
      return {
        ...p,
        total_points: Math.max(0, mine.reduce((sum, a) => sum + a.points, 0)),
        last_round_points: mine.filter((a) => a.round_index === i).reduce((sum, a) => sum + a.points, 0),
      }
    }),
  }
}

const showLeaderboard = (s: VEState, now: number): VEState | null =>
  s.session.status === 'round_reveal' ? withSession(s, { status: 'leaderboard', phase_started_at: iso(now), phase_ends_at: null }) : null

const finishSession = (s: VEState, now: number): VEState | null =>
  s.session.status !== 'finished' ? withSession(s, { status: 'finished', phase_ends_at: null, ended_at: iso(now) }) : null

/** answered_count a partir das respostas (vanaespada_sync_answered). */
function syncAnswered(s: VEState, i: number): VEState {
  const answered = s.answers.filter((a) => a.round_index === i).length
  return s.session.current_round === i ? withSession(s, { answered_count: answered }) : s
}

// ── Palpites (sanitizeGuess do site) ──────────────────────────────────

function sanitizeGuess(guess: unknown): EspadaGuess | null {
  const g = (guess ?? {}) as Partial<EspadaGuess>
  const book = getBook(Number(g.bookId))
  if (!book) return null
  if (g.chapter == null) return { bookId: book.id, chapter: null, verse: null }
  if (!isValidChapter(book.id, Number(g.chapter))) return null
  if (g.verse == null) return { bookId: book.id, chapter: Number(g.chapter), verse: null }
  if (!isValidVerse(Number(g.verse))) return null
  return { bookId: book.id, chapter: Number(g.chapter), verse: Number(g.verse) }
}

function memberOf(state: VEState, id: unknown): VEMember | null {
  return typeof id === 'string' ? state.members?.find((m) => m.id === id) ?? null : null
}

// ── Ações ─────────────────────────────────────────────────────────────

const handlers: GameServerModule<VEState>['handlers'] = {
  /** lobby → round_ready da ronda 0 (startGame do site). */
  'espada:startGame': (ctx, s, actor) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    if (s.session.total_rounds < 1) return fail(s, 'Esta sessão não tem rondas.')
    if (s.players.length === 0) return fail(s, 'Ainda não entrou ninguém.')
    const next = openRound(s, 0, ctx.nowMs)
    return next ? ok(next, { reply: { ok: true } }) : ok(s, { reply: { ok: true } })
  },

  /** round_ready → round_active. Qualquer ecrã pode pedir; só passa depois do aviso. */
  'espada:beginRound': (ctx, s, _actor, payload) => {
    const next = beginRound(s, Number((payload as { roundIndex?: number })?.roundIndex), ctx.nowMs, false)
    return next ? ok(next, { reply: { ok: true } }) : ok(s, { reply: { ok: false } })
  },

  /** round_active → round_reveal. Sem ser o anfitrião, só quando o tempo acabou (ou todos responderam). */
  'espada:closeRound': (ctx, s, actor, payload) => {
    const p = (payload ?? {}) as { roundIndex?: number; force?: boolean }
    const force = !!p.force
    if (force && !isControl(actor)) return fail(s, 'Sem permissões')
    const next = closeRound(s, Number(p.roundIndex), ctx.nowMs, force)
    return next ? ok(next, { reply: { ok: true } }) : ok(s, { reply: { ok: false } })
  },

  /** round_reveal → leaderboard, ou → finished na última ronda. */
  'espada:advanceAfterReveal': (ctx, s, actor) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    if (s.session.status !== 'round_reveal') return ok(s, { reply: { ok: false } })
    if (s.session.current_round >= s.session.total_rounds - 1) {
      return ok(finishSession(s, ctx.nowMs) ?? s, { reply: { ok: true, finished: true } })
    }
    const next = showLeaderboard(s, ctx.nowMs)
    return ok(next ?? s, { reply: { ok: !!next } })
  },

  /** leaderboard → round_ready da ronda seguinte, ou → finished. */
  'espada:nextRound': (ctx, s, actor) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    const next = s.session.current_round + 1
    if (next >= s.session.total_rounds) return ok(finishSession(s, ctx.nowMs) ?? s, { reply: { ok: true, finished: true } })
    return ok(openRound(s, next, ctx.nowMs) ?? s, { reply: { ok: true } })
  },

  /** Palpite (submitLocate do site): tempo e pontos calculados aqui; repetir não duplica. */
  'espada:submitLocate': (ctx, s, actor, payload) => {
    if (actor.role !== 'player') return fail(s, 'Sem permissões')
    const p = (payload ?? {}) as { roundIndex?: number; guess?: unknown }
    const roundIndex = Number(p.roundIndex)
    const round = s.rounds.find((r) => r.round_index === roundIndex)
    const player = s.players.find((x) => x.id === actor.playerId)
    if (!round) return ok(s, { reply: { ok: false, error: 'Ronda não encontrada.' } })
    if (!player) return ok(s, { reply: { ok: false, error: 'Jogador não encontrado.' } })
    if (s.session.status !== 'round_active') return ok(s, { reply: { ok: false, error: 'A ronda já não está a decorrer.' } })
    if (s.session.current_round !== roundIndex) return ok(s, { reply: { ok: false, error: 'Essa ronda já passou.' } })

    const existing = s.answers.find((a) => a.round_index === roundIndex && a.player_id === player.id)
    if (existing) return ok(s, { reply: { ok: false, alreadyAnswered: true, points: existing.points, breakdown: existing.breakdown } })

    const clean = sanitizeGuess(p.guess)
    if (!clean) return ok(s, { reply: { ok: false, error: 'Palpite inválido.' } })
    const endsAt = s.session.phase_ends_at ? Date.parse(s.session.phase_ends_at) : null
    if (endsAt && ctx.nowMs > endsAt + 1500) return ok(s, { reply: { ok: false, error: 'Tempo esgotado.' } })

    const startedAt = round.started_at ? Date.parse(round.started_at) : ctx.nowMs
    const limitMs = round.time_seconds * 1000
    const elapsedMs = Math.max(0, Math.min(ctx.nowMs - startedAt, limitMs))
    const { points, breakdown } = scoreLocate(
      clean,
      { bookId: round.book_id, chapter: round.chapter, verseStart: round.verse_start, verseEnd: round.verse_end },
      elapsedMs,
      limitMs,
    )
    const isCorrect = clean.bookId === round.book_id && clean.chapter === round.chapter && clean.verse != null
      && clean.verse >= round.verse_start && clean.verse <= round.verse_end
    const answer: VEAnswer = {
      id: ctx.newId(), round_index: roundIndex, player_id: player.id,
      guess_book: clean.bookId, guess_chapter: clean.chapter, guess_verse: clean.verse,
      elapsed_ms: elapsedMs, is_correct: isCorrect, points, breakdown, answered_at: iso(ctx.nowMs),
    }
    let next = syncAnswered({ ...s, answers: [...s.answers, answer] }, roundIndex)
    // Já responderam todos → fecha a ronda (como o site).
    next = closeRound(next, roundIndex, ctx.nowMs, false) ?? next
    return ok(next, { reply: { ok: true, points, breakdown } })
  },

  /** O meu palpite, para voltar ao ecrã certo depois de recarregar (getMyAnswer). */
  'espada:getMyAnswer': (_ctx, s, actor, payload) => {
    if (actor.role !== 'player') return ok(s, { reply: { answered: false } })
    const roundIndex = Number((payload as { roundIndex?: number })?.roundIndex)
    const a = s.answers.find((x) => x.round_index === roundIndex && x.player_id === actor.playerId)
    if (!a) return ok(s, { reply: { answered: false } })
    if (!REVEALED.includes(s.session.status)) return ok(s, { reply: { answered: true } })
    return ok(s, { reply: { answered: true, points: a.points, breakdown: a.breakdown } })
  },

  /** Expulsar (anfitrião): apaga o jogador e as respostas dele. */
  'host:kick': (_ctx, s, actor, payload) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    const id = (payload as { participantId?: string })?.participantId
    if (!id || !s.players.some((p) => p.id === id)) return fail(s, 'Jogador não encontrado')
    return ok(
      { ...s, players: s.players.filter((p) => p.id !== id), answers: s.answers.filter((a) => a.player_id !== id) },
      { reply: { ok: true }, removed: [{ playerId: id, reason: 'removed' }] },
    )
  },

  /** Ampliar QR / música ligada (comando → projetor). */
  'host:display': (_ctx, s, actor, payload) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    const p = (payload ?? {}) as { qrZoomed?: unknown; musicEnabled?: unknown }
    const display = { ...s.display }
    if (typeof p.qrZoomed === 'boolean') display.qrZoomed = p.qrZoomed
    if (typeof p.musicEnabled === 'boolean') display.musicEnabled = p.musicEnabled
    return ok({ ...s, display }, { reply: { ok: true } })
  },

  /** Libertar um membro (modo Oficial), como no VanaQuest. */
  'host:releaseMember': (_ctx, s, actor, payload) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    const who = s.players.find((p) => p.id === (payload as { participantId?: string })?.participantId)
    if (!who || !who.user_id) return fail(s, 'Só se libertam membros do clube.')
    return ok(
      { ...s, players: s.players.map((p) => (p.id === who.id ? { ...p, released: true, player_key: `released-${p.id}` } : p)) },
      { reply: { ok: true }, removed: [{ playerId: who.id, reason: 'removed' }] },
    )
  },

  /** "Atribuir XP e Gold" → "Guardar prémios" (só modo Oficial; o envio é pela fila). */
  'host:saveRewards': (ctx, s, actor) => {
    if (!isControl(actor)) return fail(s, 'Sem permissões')
    if (ctx.mode !== 'official') return fail(s, 'O modo Comunidade não dá XP nem Gold.')
    if (s.session.status !== 'finished') return fail(s, 'A sessão ainda não terminou.')
    if (s.rewards_saved_at) return ok(s, { reply: { ok: true, alreadyAwarded: true } })
    const at = iso(ctx.nowMs)
    return ok(withSession({ ...s, rewards_saved_at: at }, { points_awarded_at: at }), { reply: { ok: true }, resultReady: true })
  },

  /** Entrar (joinSession do site): nome, ou membro no modo Oficial. Só na sala de espera. */
  'system:join': (ctx, s, actor, payload) => {
    if (actor.role !== 'system') return fail(s, 'Sem permissões')
    const p = (payload ?? {}) as { name?: unknown; userId?: unknown }
    const member = ctx.mode === 'official' ? memberOf(s, p.userId) : null
    if (ctx.mode === 'official' && p.userId !== undefined && p.userId !== null && !member) return fail(s, 'Membro desconhecido.')
    if (member) {
      const existing = s.players.find((x) => x.user_id === member.id)
      if (existing) {
        if (!existing.released) return fail(s, 'Este membro já está na sala. Se mudaste de telemóvel, pede ao anfitrião para te libertar.')
        const key = ctx.newId()
        return ok(
          { ...s, players: s.players.map((x) => (x.id === existing.id ? { ...x, released: false, player_key: key } : x)) },
          { reply: { ok: true, participantId: existing.id, playerKey: key, sessionId: s.session.id } },
        )
      }
    }
    if (s.session.status !== 'lobby') return fail(s, 'O jogo já começou. Fala com o anfitrião.')
    const name = member ? shortDisplayName(member.nome) : typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim().slice(0, 30) : ''
    if (name.length < 2) return fail(s, 'Escreve o teu nome (pelo menos 2 letras).')
    const player: VEPlayer = {
      id: ctx.newId(), player_key: ctx.newId(), user_id: member?.id ?? null, is_guest: !member,
      display_name: name, avatar_url: member ? memberAvatarUrl(member) : null,
      total_points: 0, last_round_points: null, rewards_recipient_id: null, rewards_skipped: false, joined_at: iso(ctx.nowMs),
    }
    return ok({ ...s, players: [...s.players, player] }, { reply: { ok: true, participantId: player.id, playerKey: player.player_key, sessionId: s.session.id } })
  },

  /** Saiu da sala de espera e não voltou: sai (nunca a meio do jogo). */
  'system:leave': (_ctx, s, actor, payload) => {
    if (actor.role !== 'system') return fail(s, 'Sem permissões')
    const id = (payload as { participantId?: string })?.participantId
    if (s.session.status !== 'lobby' || !id) return ok(s)
    const who = s.players.find((p) => p.id === id)
    if (!who) return ok(s)
    return ok(
      { ...s, players: s.players.filter((p) => p.id !== id) },
      {
        removed: [{ playerId: id, reason: 'inactive' }],
        toast: { message: `${who.display_name} saiu da sala`, description: 'Removido da lista automaticamente.', icon: '👋' },
      },
    )
  },

  /** Convidado escolhe o membro que recebe os prémios (só modo Oficial). */
  'player:setRecipient': (ctx, s, actor, payload) => {
    if (actor.role !== 'player') return fail(s, 'Sem permissões')
    if (ctx.mode !== 'official') return fail(s, 'O modo Comunidade não dá prémios.')
    const recipient = memberOf(s, (payload as { recipientId?: string })?.recipientId)
    if (!recipient) return fail(s, 'Escolhe um desbravador da lista.')
    return ok(
      { ...s, players: s.players.map((p) => (p.id === actor.playerId && p.is_guest ? { ...p, rewards_recipient_id: recipient.id, rewards_skipped: false } : p)) },
      { reply: { ok: true } },
    )
  },

  'player:skipRewards': (ctx, s, actor) => {
    if (actor.role !== 'player') return fail(s, 'Sem permissões')
    if (ctx.mode !== 'official') return fail(s, 'O modo Comunidade não dá prémios.')
    return ok(
      { ...s, players: s.players.map((p) => (p.id === actor.playerId && p.is_guest ? { ...p, rewards_recipient_id: null, rewards_skipped: true } : p)) },
      { reply: { ok: true } },
    )
  },
}

// ── O que cada ecrã vê ────────────────────────────────────────────────

type AnswerJson = {
  player_id: string; display_name: string; avatar_url: string | null
  guess_book: number | null; guess_chapter: number | null; guess_verse: number | null
  points: number | null; is_correct: boolean | null; answered_at: string | null; elapsed_ms: number | null
}

export interface VEView {
  me: { id: string; user_id: string | null; display_name: string; avatar_url: string | null; is_guest: boolean } | null
  tables: {
    vanaespada_sessions: VESessionRow[]
    vanaespada_players: (Omit<VEPlayer, 'player_key' | 'released'> & { session_id: string })[]
  }
  /** Respostas das RPC do site, já calculadas para este ecrã. */
  rpc: Record<string, unknown>
  /** Só no comando: as rondas com a resposta certa (o que a página do site lia com o service role). */
  rounds: { round_index: number; book_id: number; chapter: number; verse_start: number; verse_end: number; excerpt: string | null; translation: string | null; time_seconds: number }[] | null
  display: VEState['display']
  members: { id: string; nome: string; avatar_url: string | null; taken: boolean }[] | null
  rewards_saved_at: string | null
}

export function viewFor(s: VEState, viewer: Viewer, mode: 'community' | 'official'): VEView {
  const host = viewer === 'control'
  const meId = typeof viewer === 'object' ? viewer.playerId : null
  const me = meId ? s.players.find((p) => p.id === meId) ?? null : null
  const round = s.rounds.find((r) => r.round_index === s.session.current_round)
  const revealed = REVEALED.includes(s.session.status)

  const answerJson = (p: VEPlayer, a: VEAnswer | undefined): AnswerJson => ({
    player_id: p.id, display_name: p.display_name, avatar_url: p.avatar_url,
    guess_book: a?.guess_book ?? null, guess_chapter: a?.guess_chapter ?? null, guess_verse: a?.guess_verse ?? null,
    points: a?.points ?? null, is_correct: a?.is_correct ?? null, answered_at: a?.answered_at ?? null, elapsed_ms: a?.elapsed_ms ?? null,
  })
  const current = s.answers.filter((a) => a.round_index === s.session.current_round)

  const rpc: Record<string, unknown> = {
    // Ronda atual SEM a resposta enquanto não for revelada.
    get_vanaespada_round_public: round
      ? {
          round_index: round.round_index, kind: round.kind, time_seconds: round.time_seconds,
          excerpt: round.excerpt, translation: round.translation,
          reference: revealed ? { book_id: round.book_id, chapter: round.chapter, verse_start: round.verse_start, verse_end: round.verse_end } : null,
          prompt: null, options: null, correct_index: null,
        }
      : null,
    // Palpites de toda a gente — só na revelação.
    get_vanaespada_reveal: revealed
      ? current
          .map((a) => answerJson(s.players.find((p) => p.id === a.player_id)!, a))
          .filter((x) => x.player_id)
          .sort((x, y) => (y.points ?? -1) - (x.points ?? -1))
      : [],
  }
  // Respostas ao vivo: só o anfitrião (get_vanaespada_host_answers).
  if (host) {
    rpc.get_vanaespada_host_answers = s.players
      .map((p) => ({ ...answerJson(p, current.find((a) => a.player_id === p.id)), is_guest: p.is_guest, total_points: p.total_points }))
      .sort((x, y) => (x.answered_at ?? '\uffff').localeCompare(y.answered_at ?? '\uffff') || x.display_name.localeCompare(y.display_name))
  }

  return {
    me: me && { id: me.id, user_id: me.user_id, display_name: me.display_name, avatar_url: me.avatar_url, is_guest: me.is_guest },
    tables: {
      vanaespada_sessions: [s.session],
      // session_id: os ecrãs do site filtram por ele (.eq('session_id', …) e o realtime).
      vanaespada_players: s.players.map(({ player_key: _k, released: _r, ...rest }) => ({ ...rest, session_id: s.session.id })),
    },
    rpc,
    rounds: host
      ? s.rounds.map(({ round_index, book_id, chapter, verse_start, verse_end, excerpt, translation, time_seconds }) =>
          ({ round_index, book_id, chapter, verse_start, verse_end, excerpt, translation, time_seconds }))
      : null,
    display: s.display,
    // "Quem és tu?" (para quem ainda não entrou) e a lista para os convidados doarem.
    members: mode === 'official' && s.members
      ? s.members.map((m) => {
          const part = s.players.find((x) => x.user_id === m.id)
          return { id: m.id, nome: m.nome, avatar_url: memberAvatarUrl(m), taken: !!part && !part.released }
        })
      : null,
    rewards_saved_at: s.rewards_saved_at,
  }
}

// ── Módulo ────────────────────────────────────────────────────────────

export const vanaEspadaServer: GameServerModule<VEState> = {
  id: 'vana-espada',
  nome: 'VanaEspada',
  contentKind: 'verses',

  /** createQuickSession do site: sorteia N versículos com excerto. */
  createRoom(ctx, setup) {
    const cfg = setup as VESetup
    const rounds = clampInt(cfg.rounds, 1, 30, 10)
    // Slider de 20 s a 2 min, de 5 em 5.
    const timeSeconds = Math.round(clampInt(cfg.timeSeconds, 20, 120, DEFAULT_LOCATE_SECONDS) / 5) * 5
    const difficulty = (['easy', 'medium', 'hard', 'any'] as const).includes(cfg.difficulty) ? cfg.difficulty : 'any'
    const usable = (cfg.verses ?? []).filter((v) => (v.excerpt ?? '').trim().length > 0)
    const eligible = difficulty === 'any' ? usable : usable.filter((v) => v.difficulty === difficulty)
    if (eligible.length === 0) throw new Error('Não há versículos com excerto neste nível. Adiciona-os em Conteúdo → Versículos.')
    if (eligible.length < rounds) {
      throw new Error(`Só há ${eligible.length} versículo${eligible.length === 1 ? '' : 's'} com excerto neste nível — escolhe menos rondas ou adiciona mais versículos.`)
    }
    const picked = pickRounds(eligible, { count: rounds, difficulty, excludeVerseIds: cfg.excludeVerseIds ?? [] })
    return {
      session: {
        id: ctx.roomId, pin: ctx.pin, status: 'lobby', current_round: -1, total_rounds: picked.length, current_kind: null,
        phase_started_at: null, phase_ends_at: null, answered_count: 0, found_count: 0,
        settings: { physical_bible_only: true }, points_awarded_at: null, created_at: iso(ctx.nowMs), ended_at: null,
      },
      rounds: picked.map((v, index) => ({
        round_index: index, kind: 'locate', verse_id: v.id, book_id: v.book_id, chapter: v.chapter,
        verse_start: v.verse_start, verse_end: v.verse_end, excerpt: v.excerpt, translation: v.translation,
        time_seconds: timeSeconds, started_at: null, closed_at: null,
      })),
      players: [],
      answers: [],
      display: { qrZoomed: false, musicEnabled: true },
      members: ctx.mode === 'official' ? cfg.members ?? [] : null,
      rewards_saved_at: null,
    }
  },

  handlers,

  /** O servidor é o relógio: o aviso "Ronda X/Y" e o fim do tempo avançam sozinhos. */
  onTick(ctx, s) {
    const ends = s.session.phase_ends_at ? Date.parse(s.session.phase_ends_at) : null
    if (ends === null || ctx.nowMs < ends) return s
    if (s.session.status === 'round_ready') return beginRound(s, s.session.current_round, ctx.nowMs, false) ?? s
    if (s.session.status === 'round_active') return closeRound(s, s.session.current_round, ctx.nowMs, false) ?? s
    return s
  },

  /** A app fechou a meio de uma ronda: recomeça o aviso / dá o tempo todo outra vez. */
  onResume(ctx, s) {
    const round = s.rounds.find((r) => r.round_index === s.session.current_round)
    if (s.session.status === 'round_ready') return withSession(s, { phase_started_at: iso(ctx.nowMs), phase_ends_at: iso(ctx.nowMs + READY_MS) })
    if (s.session.status === 'round_active' && round) {
      const next = withSession(s, { phase_started_at: iso(ctx.nowMs), phase_ends_at: iso(ctx.nowMs + round.time_seconds * 1000) })
      return { ...next, rounds: next.rounds.map((r) => (r.round_index === round.round_index ? { ...r, started_at: iso(ctx.nowMs) } : r)) }
    }
    return s
  },

  publicState(state, viewer, view) {
    return viewFor(state, viewer, view.mode)
  },

  hasPlayer: (s, id) => s.players.some((p) => p.id === id),
  playerKey: (s, id) => s.players.find((p) => p.id === id)?.player_key ?? null,
  isFinished: (s) => s.session.status === 'finished',
  title: (s) => `${s.session.total_rounds} ronda${s.session.total_rounds === 1 ? '' : 's'}`,

  /** Lote para o site: quem jogou, as rondas (versículo + tempo) e cada palpite com o tempo. O site recalcula. */
  buildResultBatch(s, ctx): ResultBatch {
    return {
      local_session_id: ctx.roomId,
      game_id: 'vana-espada',
      played_at: s.session.created_at,
      content_ids: s.rounds.map((r) => r.verse_id),
      participants: s.players.map((p) => ({
        local_id: p.id,
        user_id: p.user_id,
        guest_name: p.is_guest ? p.display_name : null,
        rewards_recipient_id: p.rewards_recipient_id,
        rewards_skipped: p.rewards_skipped,
      })),
      actions: [{
        rounds: s.rounds.map((r) => ({ round_index: r.round_index, verse_id: r.verse_id, time_seconds: r.time_seconds })),
        answers: s.answers.map((a) => ({
          participant_id: a.player_id, round_index: a.round_index,
          guess_book: a.guess_book, guess_chapter: a.guess_chapter, guess_verse: a.guess_verse,
          elapsed_ms: a.elapsed_ms, created_at: a.answered_at,
        })),
      }],
    }
  },
}
