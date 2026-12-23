/**
 * VanaQuest — lógica do jogo no servidor local.
 *
 * Adaptado de desbravadores-abrantes/lib/actions/vana-quest.ts @ aca118e: as mesmas
 * fases, transições condicionais, pontuação e recálculo das streaks, mas sobre estado
 * em memória em vez de queries ao Supabase. O servidor local é o único relógio:
 * os avanços automáticos e o tempo de resposta são medidos aqui.
 */
import type { GameServerModule, HandlerResult, RoomContext, Viewer, Actor, ResultBatch } from '../../shared/types'
import { calcPoints, introDurationMs, QUEST_INTRO_MS } from '../../shared/utils/vana-quest'
import { normalizeThemeId } from './theme-ids'
import { shortDisplayName } from '../../shared/utils/display-name'
import type {
  VQAnswer, VQMember, VQParticipant, VQPlayerView, VQPresentationView, VQPublicParticipant, VQQuestion, VQState, VQStatus,
} from './types'

/** Foto de um membro: servida pelo servidor local a partir do pacote oficial (não vai dentro do estado). */
export const memberAvatarUrl = (m: VQMember) => (m.hasAvatar ? `/api/play/avatar/${encodeURIComponent(m.id)}` : null)

/** O que o núcleo passa ao criar a sala: a quest escolhida (comunidade ou oficial). */
export interface VQSetup {
  quest: { id: string; title: string; description: string | null; theme: string }
  questions: Array<Omit<VQQuestion, 'question_order'> & { question_order?: number }>
  /** Modo Oficial: os membros do clube (do pacote oficial). */
  members?: VQMember[]
  /** Modo Evento: os núcleos participantes (e `members` são os inscritos). */
  nucleos?: { id: string; nome: string }[]
}

const iso = (ms: number) => new Date(ms).toISOString()
const ok = (state: VQState, extra: Omit<HandlerResult<VQState>, 'state'> = {}): HandlerResult<VQState> => ({ state, ...extra })
const fail = (state: VQState, error: string): HandlerResult<VQState> => ({ state, reply: { ok: false, error } })

// ── Máquina de estados (igual ao computeNextPatch do site) ─────────────

type Patch = Partial<Pick<VQState['session'], 'status' | 'current_question_index' | 'question_started_at' | 'ended_at'>>

function computeNextPatch(session: VQState['session'], totalQuestions: number, nowIso: string): Patch | null {
  const nextIndex = session.current_question_index + 1
  switch (session.status) {
    case 'waiting':
      if (totalQuestions === 0) return { status: 'finished', ended_at: nowIso }
      // Ecrã de boas-vindas (uma vez antes da 1.ª pergunta)
      return { status: 'quest_intro', question_started_at: nowIso }
    case 'quest_intro':
      return { status: 'question_intro', current_question_index: 0, question_started_at: nowIso }
    case 'question_intro':
      return { status: 'question_active', question_started_at: nowIso }
    case 'question_active':
      return { status: 'question_results' }
    case 'question_results':
      return session.current_question_index >= totalQuestions - 1
        ? { status: 'finished', ended_at: nowIso }
        : { status: 'question_leaderboard' }
    case 'question_leaderboard':
      if (nextIndex >= totalQuestions) return { status: 'finished', ended_at: nowIso }
      return { status: 'question_intro', current_question_index: nextIndex, question_started_at: nowIso }
  }
  return null
}

/**
 * A pergunta acabou: recalcula streak/max_streak/correct_answers de cada participante a
 * partir do histórico de respostas (fonte única de verdade), como no site.
 */
function recalcParticipantStats(state: VQState, upToIndex: number): VQParticipant[] {
  const byParticipant = new Map<string, Map<string, boolean>>()
  for (const a of state.answers) {
    if (!byParticipant.has(a.participant_id)) byParticipant.set(a.participant_id, new Map())
    byParticipant.get(a.participant_id)!.set(a.question_id, a.is_correct)
  }
  return state.participants.map((p) => {
    const answered = byParticipant.get(p.id) ?? new Map<string, boolean>()
    let streak = 0
    let max = 0
    let correct = 0
    for (let i = 0; i <= upToIndex; i++) {
      const q = state.questions[i]
      if (!q) continue
      if (answered.get(q.id) === true) {
        streak += 1
        correct += 1
        if (streak > max) max = streak
      } else {
        // errada ou sem resposta → quebra streak
        streak = 0
      }
    }
    if (p.current_streak === streak && p.max_streak === max && p.correct_answers === correct) return p
    return { ...p, current_streak: streak, max_streak: max, correct_answers: correct }
  })
}

/** Avança UMA fase (transição condicional: quem chama já confirmou a fase esperada). */
function advance(state: VQState, nowMs: number): VQState {
  const patch = computeNextPatch(state.session, state.questions.length, iso(nowMs))
  if (!patch) return state
  let participants = state.participants
  if (state.session.status === 'question_active') {
    participants = recalcParticipantStats(state, state.session.current_question_index)
  }
  return { ...state, participants, session: { ...state.session, ...patch } }
}

/** Duração da fase atual, se avançar sozinha com o tempo (como o autoAdvance do site). */
function timedStageDurationMs(state: VQState): number | null {
  const s = state.session
  const q = s.current_question_index >= 0 ? state.questions[s.current_question_index] : null
  switch (s.status) {
    case 'quest_intro': return QUEST_INTRO_MS
    case 'question_intro': return q ? introDurationMs(q) : null
    case 'question_active': return q ? q.time_seconds * 1000 : null
    default: return null
  }
}

function currentQuestion(state: VQState): VQQuestion | null {
  const i = state.session.current_question_index
  return i >= 0 ? state.questions[i] ?? null : null
}

function allAnswered(state: VQState): boolean {
  const q = currentQuestion(state)
  if (!q || state.participants.length === 0) return false
  const ids = new Set(state.participants.map((p) => p.id))
  const n = state.answers.filter((a) => a.question_id === q.id && ids.has(a.participant_id)).length
  return n >= state.participants.length
}

function publicParticipant(p: VQParticipant): VQPublicParticipant {
  const { player_key: _key, ...rest } = p
  return rest
}

function memberOf(state: VQState, id: unknown): VQMember | null {
  return typeof id === 'string' ? state.members?.find((m) => m.id === id) ?? null : null
}

function isControl(actor: Actor) { return actor.role === 'control' }

// ── Ações ─────────────────────────────────────────────────────────────

const handlers: GameServerModule<VQState>['handlers'] = {
  /**
   * Avança uma fase (anfitrião). `expected` = a fase que o anfitrião está a ver: se a
   * sessão já estiver noutra (toque duplo, ecrã atrasado, avanço automático ao mesmo
   * tempo), não avança — devolve o estado atual, como o nextStage do site.
   */
  'host:next': (ctx, state, actor, payload) => {
    if (!isControl(actor)) return fail(state, 'Sem permissões')
    const expected = payload as { status?: string; index?: number } | undefined
    if (expected && (state.session.status !== expected.status || state.session.current_question_index !== expected.index)) {
      return ok(state, { reply: { ok: true, row: state.session } })
    }
    const next = advance(state, ctx.nowMs)
    return ok(next, { reply: { ok: true, row: next.session } })
  },

  /** Expulsar (anfitrião). Apaga o participante e as respostas dele (como o CASCADE do site). */
  'host:kick': (_ctx, state, actor, payload) => {
    if (!isControl(actor)) return fail(state, 'Sem permissões')
    const id = (payload as { participantId?: string })?.participantId
    if (!id || !state.participants.some((p) => p.id === id)) return fail(state, 'Jogador não encontrado')
    return ok(
      {
        ...state,
        participants: state.participants.filter((p) => p.id !== id),
        answers: state.answers.filter((a) => a.participant_id !== id),
      },
      { reply: { ok: true }, removed: [{ playerId: id, reason: 'removed' }] }
    )
  },

  /** Ampliar QR / música ligada (comando → apresentação). */
  'host:display': (_ctx, state, actor, payload) => {
    if (!isControl(actor)) return fail(state, 'Sem permissões')
    const p = (payload ?? {}) as { qrZoomed?: unknown; musicEnabled?: unknown }
    const display = { ...state.display }
    if (typeof p.qrZoomed === 'boolean') display.qrZoomed = p.qrZoomed
    if (typeof p.musicEnabled === 'boolean') display.musicEnabled = p.musicEnabled
    return ok({ ...state, display }, { reply: { ok: true } })
  },

  /**
   * Libertar um membro (modo Oficial): o telemóvel antigo deixa de ser aceite e o membro
   * pode voltar a escolher o nome noutro telemóvel, com os mesmos pontos.
   */
  'host:releaseMember': (_ctx, state, actor, payload) => {
    if (!isControl(actor)) return fail(state, 'Sem permissões')
    const id = (payload as { participantId?: string })?.participantId
    const who = state.participants.find((p) => p.id === id)
    if (!who || !who.user_id) return fail(state, 'Só se liberta quem escolheu o nome na lista.')
    return ok(
      { ...state, participants: state.participants.map((p) => (p.id === who.id ? { ...p, released: true, player_key: `released-${p.id}-${Date.now()}` } : p)) },
      { reply: { ok: true }, removed: [{ playerId: who.id, reason: 'removed' }] }
    )
  },

  /** "Guardar prémios" (modo Oficial) ou "Guardar resultados" (modo Evento). */
  'host:saveRewards': (ctx, state, actor) => {
    if (!isControl(actor)) return fail(state, 'Sem permissões')
    if (ctx.mode === 'community') return fail(state, 'O modo Comunidade não dá XP nem Gold.')
    if (state.session.status !== 'finished') return fail(state, 'O jogo ainda não terminou.')
    if (state.rewards_saved_at) return ok(state, { reply: { ok: false, alreadyAwarded: true } })
    return ok({ ...state, rewards_saved_at: iso(ctx.nowMs) }, { reply: { ok: true }, resultReady: true })
  },

  /** Entrar na sala (como o joinSession do site). Só na sala de espera. */
  'system:join': (ctx, state, actor, payload) => {
    if (actor.role !== 'system') return fail(state, 'Sem permissões')
    const p = (payload ?? {}) as { name?: unknown; userId?: unknown; nucleoId?: unknown; avatarUrl?: unknown; playerKey?: unknown }

    // Modos Oficial e Evento: escolheu o nome na lista de membros (ou de inscritos).
    const member = ctx.mode !== 'community' ? memberOf(state, p.userId) : null
    if (ctx.mode !== 'community' && p.userId !== undefined && p.userId !== null && !member) return fail(state, 'Membro desconhecido.')
    if (member) {
      const existing = state.participants.find((x) => x.user_id === member.id)
      if (existing) {
        // Um membro só está uma vez na sala; o anfitrião pode libertá-lo para outro telemóvel.
        if (!existing.released) return fail(state, 'Este membro já está na sala. Se mudaste de telemóvel, pede ao anfitrião para te libertar.')
        const key = ctx.newId()
        return ok(
          { ...state, participants: state.participants.map((x) => (x.id === existing.id ? { ...x, released: false, player_key: key } : x)) },
          { reply: { ok: true, participantId: existing.id, playerKey: key, sessionId: state.session.id } }
        )
      }
    }

    if (state.session.status !== 'waiting') return fail(state, 'O jogo já começou. Fala com o anfitrião.')
    const name = member
      ? shortDisplayName(member.nome)
      : typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim().slice(0, 30) : ''
    if (name.length < 2) return fail(state, 'Escreve o teu nome (pelo menos 2 letras).')
    const userId = member?.id ?? null
    const participant: VQParticipant = {
      id: ctx.newId(),
      player_key: typeof p.playerKey === 'string' ? p.playerKey : ctx.newId(),
      user_id: userId,
      guest_name: userId ? null : name,
      is_guest: !userId,
      display_name: name || 'Jogador',
      avatar_url: member ? memberAvatarUrl(member) : null,
      total_points: 0,
      correct_answers: 0,
      current_streak: 0,
      max_streak: 0,
      rewards_recipient_id: null,
      rewards_skipped: false,
      joined_at: iso(ctx.nowMs),
      // Um convidado pode dizer de que núcleo é, ou não.
      ...(ctx.mode === 'event' ? { nucleo_id: member ? member.nucleo_id ?? null : state.nucleos?.find((n) => n.id === p.nucleoId)?.id ?? null } : {}),
    }
    return ok(
      { ...state, participants: [...state.participants, participant] },
      { reply: { ok: true, participantId: participant.id, playerKey: participant.player_key, sessionId: state.session.id } }
    )
  },

  /**
   * Quem saiu da SALA DE ESPERA e não voltou dentro da tolerância (o núcleo trata do
   * tempo). Nunca apaga a meio do jogo — como o leaveSession do site.
   */
  'system:leave': (_ctx, state, actor, payload) => {
    if (actor.role !== 'system') return fail(state, 'Sem permissões')
    const id = (payload as { participantId?: string })?.participantId
    if (state.session.status !== 'waiting' || !id) return ok(state)
    const who = state.participants.find((p) => p.id === id)
    if (!who) return ok(state)
    return ok(
      { ...state, participants: state.participants.filter((p) => p.id !== id), answers: state.answers.filter((a) => a.participant_id !== id) },
      {
        removed: [{ playerId: id, reason: 'inactive' }],
        toast: { message: `${who.display_name || 'Um jogador'} saiu da sala`, description: 'Removido da lista automaticamente.', icon: '👋' },
      }
    )
  },

  /**
   * Resposta de um jogador (como o submitAnswer do site). Idempotente: uma resposta
   * repetida devolve a que já existe. O tempo é medido pelo servidor, desde o início da
   * pergunta até à receção — na rede local a latência é desprezável e evita batota.
   */
  'player:answer': (ctx, state, actor, payload) => {
    if (actor.role !== 'player') return fail(state, 'Sem permissões')
    const { questionId, option } = (payload ?? {}) as { questionId?: string; option?: string }
    const participant = state.participants.find((p) => p.id === actor.playerId)
    if (!participant) return fail(state, 'Participante não encontrado.')

    const existing = state.answers.find((a) => a.participant_id === participant.id && a.question_id === questionId)
    if (existing) return ok(state, { reply: { ok: false, alreadyAnswered: true } })

    const q = currentQuestion(state)
    if (state.session.status !== 'question_active' || !q || q.id !== questionId) {
      return fail(state, 'A pergunta já não está activa.')
    }
    if (!['A', 'B', 'C', 'D'].includes(option ?? '')) return fail(state, 'Opção inválida.')

    const startedMs = state.session.question_started_at ? Date.parse(state.session.question_started_at) : ctx.nowMs
    const elapsedMs = Math.max(0, ctx.nowMs - startedMs)
    const isCorrect = option === q.correct_option
    const currentStreak = participant.current_streak || 0
    const newStreak = isCorrect ? currentStreak + 1 : 0
    const { speedPoints, streakBonus, finalPoints } = isCorrect
      ? calcPoints(q.time_seconds, elapsedMs, q.points_multiplier, newStreak)
      : { speedPoints: 0, streakBonus: 0, finalPoints: 0 }

    const answer: VQAnswer = {
      id: ctx.newId(),
      participant_id: participant.id,
      question_id: q.id,
      chosen_option: option!,
      elapsed_ms: elapsedMs,
      is_correct: isCorrect,
      speed_points: speedPoints,
      streak_bonus: streakBonus,
      final_points: finalPoints,
      streak_at_answer: isCorrect ? newStreak : currentStreak,
      created_at: iso(ctx.nowMs),
    }
    const participants = state.participants.map((p) =>
      p.id !== participant.id
        ? p
        : {
            ...p,
            total_points: (p.total_points || 0) + finalPoints,
            correct_answers: isCorrect ? p.correct_answers + 1 : p.correct_answers,
            current_streak: newStreak,
            max_streak: Math.max(newStreak, p.max_streak),
          }
    )
    let next: VQState = { ...state, participants, answers: [...state.answers, answer] }
    // Todos responderam → mostra o resultado (no site era o painel do anfitrião a pedir isto).
    if (allAnswered(next)) next = advance(next, ctx.nowMs)
    return ok(next, { reply: { ok: true } })
  },

  /** Convidado escolhe o membro que recebe os seus prémios (só modo Oficial). */
  'player:setRecipient': (ctx, state, actor, payload) => {
    if (actor.role !== 'player') return fail(state, 'Sem permissões')
    if (ctx.mode === 'event') return fail(state, 'Num evento os convidados não doam pontos.')
    if (ctx.mode !== 'official') return fail(state, 'O modo Comunidade não dá prémios.')
    const recipient = memberOf(state, (payload as { recipientId?: string })?.recipientId)
    if (!recipient) return fail(state, 'Escolhe um desbravador da lista.')
    return ok(
      { ...state, participants: state.participants.map((p) => (p.id === actor.playerId && p.is_guest ? { ...p, rewards_recipient_id: recipient.id, rewards_skipped: false } : p)) },
      { reply: { ok: true } }
    )
  },

  /** Convidado dispensa os prémios (só modo Oficial). */
  'player:skipRewards': (ctx, state, actor) => {
    if (actor.role !== 'player') return fail(state, 'Sem permissões')
    if (ctx.mode === 'event') return fail(state, 'Num evento os convidados não doam pontos.')
    if (ctx.mode !== 'official') return fail(state, 'O modo Comunidade não dá prémios.')
    return ok(
      { ...state, participants: state.participants.map((p) => (p.id === actor.playerId && p.is_guest ? { ...p, rewards_recipient_id: null, rewards_skipped: true } : p)) },
      { reply: { ok: true } }
    )
  },
}

// ── Módulo ────────────────────────────────────────────────────────────

export const vanaQuestServer: GameServerModule<VQState> = {
  id: 'vana-quest',
  nome: 'VanaQuest',
  contentKind: 'quests',

  createRoom(ctx: RoomContext, setup: unknown): VQState {
    const { quest, questions } = setup as VQSetup
    const theme = normalizeThemeId(quest.theme)
    return {
      session: {
        id: ctx.roomId,
        status: 'waiting',
        pin: ctx.pin,
        current_question_index: -1,
        question_started_at: null,
        ended_at: null,
        created_at: iso(ctx.nowMs),
        vana_quests: { title: quest.title, theme },
      },
      quest: { ...quest, theme },
      questions: questions.map((q, i) => ({
        id: q.id,
        question_text: q.question_text,
        option_a: q.option_a,
        option_b: q.option_b,
        option_c: q.option_c,
        option_d: q.option_d,
        correct_option: q.correct_option,
        explanation: q.explanation ?? null,
        time_seconds: Number(q.time_seconds) || 20,
        points_multiplier: Number(q.points_multiplier) || 1,
        question_order: i,
      })),
      participants: [],
      answers: [],
      display: { qrZoomed: false, musicEnabled: true },
      rewards_saved_at: null,
      members: ctx.mode !== 'community' ? (setup as VQSetup).members ?? [] : null,
      ...(ctx.mode === 'event' ? { nucleos: (setup as VQSetup).nucleos ?? [] } : {}),
    }
  },

  handlers,

  /** Avanços automáticos (intro do quiz, intro da pergunta, fim do tempo), pelo relógio do servidor. */
  onTick(ctx, state) {
    const duration = timedStageDurationMs(state)
    const startedAt = state.session.question_started_at
    if (duration === null || !startedAt) return state
    if (ctx.nowMs < Date.parse(startedAt) + duration) return state
    return advance(state, ctx.nowMs)
  },

  /** Retomar depois de a app fechar à força: a fase com tempo recomeça do início. */
  onResume(ctx, state) {
    if (timedStageDurationMs(state) === null) return state
    return { ...state, session: { ...state.session, question_started_at: iso(ctx.nowMs) } }
  },

  publicState(state, viewer: Viewer, view): VQPresentationView | VQPlayerView {
    const q = currentQuestion(state)
    if (viewer === 'presentation' || viewer === 'control') {
      return {
        session: state.session,
        questions: state.questions,
        participants: state.participants.map(publicParticipant),
        answers: q
          ? state.answers
              .filter((a) => a.question_id === q.id)
              .map(({ id, participant_id, question_id, chosen_option, is_correct }) => ({ id, participant_id, question_id, chosen_option, is_correct }))
          : [],
        display: state.display,
        rewards_saved_at: state.rewards_saved_at,
      } satisfies VQPresentationView
    }

    // Jogador: só o que o telemóvel dele pode ver.
    const status: VQStatus = state.session.status
    const revealed = status === 'question_results' || status === 'question_leaderboard' || status === 'finished'
    const me = state.participants.find((p) => p.id === viewer.playerId) ?? null
    const mine = q && me ? state.answers.find((a) => a.participant_id === me.id && a.question_id === q.id) : undefined
    const ids = new Set(state.participants.map((p) => p.id))

    let rank: VQPlayerView['rank'] = null
    if (me && (status === 'question_leaderboard' || status === 'finished')) {
      const sorted = [...state.participants].sort((a, b) => b.total_points - a.total_points)
      const idx = sorted.findIndex((p) => p.id === me.id)
      const above = idx > 0 ? sorted[idx - 1].total_points : null
      rank = {
        rank: idx + 1,
        total: sorted.length,
        pointsToNext: above === null ? null : Math.max(0, above - me.total_points),
        topPoints: sorted[0]?.total_points ?? 0,
      }
    }

    return {
      session: state.session,
      questions: state.questions.map((x) => ({ id: x.id, time_seconds: x.time_seconds, points_multiplier: x.points_multiplier })),
      me: me && {
        id: me.id,
        display_name: me.display_name,
        is_guest: me.is_guest,
        avatar_url: me.avatar_url,
        stats: revealed || status === 'waiting'
          ? { total_points: me.total_points, correct_answers: me.correct_answers, current_streak: me.current_streak }
          : null,
        rewards_recipient_id: me.rewards_recipient_id,
        rewards_skipped: me.rewards_skipped,
      },
      myAnswer: mine
        ? revealed
          ? { question_id: mine.question_id, chosen: mine.chosen_option, isCorrect: mine.is_correct, finalPoints: mine.final_points }
          : { question_id: mine.question_id, chosen: mine.chosen_option }
        : null,
      answeredCount: q ? state.answers.filter((a) => a.question_id === q.id && ids.has(a.participant_id)).length : 0,
      playersCount: state.participants.length,
      rank,
      // Lista de membros: para escolher o nome (antes de entrar) e para os convidados doarem (no fim).
      members: view.mode === 'official' && state.members && (!me || status === 'waiting' || (status === 'finished' && me.is_guest))
        ? state.members.map((m) => {
            const part = state.participants.find((x) => x.user_id === m.id)
            return { id: m.id, nome: m.nome, avatar_url: memberAvatarUrl(m), taken: !!part && !part.released }
          })
        : null,
      nucleos: view.mode === 'event' && !me ? state.nucleos ?? [] : null,
    } satisfies VQPlayerView
  },

  roster(state, nucleoId) {
    const taken = new Set(state.participants.filter((p) => !p.released).map((p) => p.user_id))
    return state.nucleos ? (state.members ?? []).filter((m) => m.nucleo_id === nucleoId).map((m) => ({ id: m.id, nome: m.nome, taken: taken.has(m.id) })) : []
  },

  hasPlayer: (state, playerId) => state.participants.some((p) => p.id === playerId),
  playerKey: (state, playerId) => state.participants.find((p) => p.id === playerId)?.player_key ?? null,
  isFinished: (state) => state.session.status === 'finished',
  title: (state) => state.quest.title,

  buildResultBatch(state, ctx): ResultBatch {
    return {
      local_session_id: ctx.roomId,
      game_id: 'vana-quest',
      played_at: state.session.created_at,
      content_ids: [state.quest.id],
      participants: state.participants.map((p) => ({
        local_id: p.id,
        user_id: p.user_id,
        guest_name: p.is_guest ? p.display_name : null,
        rewards_recipient_id: p.rewards_recipient_id,
        rewards_skipped: p.rewards_skipped,
        ...(state.nucleos ? { nome: p.display_name, nucleo_id: p.nucleo_id ?? null } : {}),
      })),
      // O servidor do site recalcula tudo a partir das respostas: os totais da app não contam.
      actions: state.answers.map((a) => ({
        participant_id: a.participant_id,
        question_id: a.question_id,
        chosen_option: a.chosen_option,
        elapsed_ms: a.elapsed_ms,
        created_at: a.created_at,
      })),
    }
  },
}
