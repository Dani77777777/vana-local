import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { vanaQuestServer as M } from './server'
import { calcPoints, introDurationMs, QUEST_INTRO_MS } from '../../shared/utils/vana-quest'
import { VANA_QUEST_THEME_IDS } from './theme-ids'
import { VANA_QUEST_THEMES } from './ui/themes'
import type { RoomContext, RoomMode, Actor } from '../../shared/types'
import type { VQPlayerView, VQPresentationView, VQState } from './types'

const T0 = Date.parse('2026-12-18T10:00:00.000Z')

function ctxAt(nowMs: number, mode: RoomMode = 'community'): RoomContext {
  return { roomId: 'room-1', pin: '123456', mode, nowMs, newId: randomUUID }
}

function questions(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `q${i}`,
    question_text: `Pergunta ${i + 1}?`,
    option_a: 'A', option_b: 'B', option_c: 'C', option_d: 'D',
    correct_option: 'B',
    explanation: null,
    time_seconds: 20,
    points_multiplier: i === 2 ? 2 : 1,
  }))
}

function newRoom(n = 3) {
  return M.createRoom(ctxAt(T0), { quest: { id: 'quest-1', title: 'Quest', description: null, theme: 'natal' }, questions: questions(n) }) as VQState
}

const control: Actor = { role: 'control' }
const system: Actor = { role: 'system' }
const player = (id: string): Actor => ({ role: 'player', playerId: id })

function run(state: VQState, actor: Actor, type: string, payload?: unknown, now = T0) {
  return M.handlers[type](ctxAt(now), state, actor, payload)
}

function join(state: VQState, name: string) {
  const res = run(state, system, 'system:join', { name })
  const reply = res.reply as { participantId: string }
  return { state: res.state, id: reply.participantId }
}

/** Avança com o relógio até a fase mudar (como o tick do servidor). */
function tickUntilChange(state: VQState, from: number) {
  for (let t = from; t < from + 60_000; t += 100) {
    const next = M.onTick!(ctxAt(t), state)
    if (next !== state) return { state: next, at: t }
  }
  throw new Error('não avançou')
}

describe('VanaQuest no servidor local', () => {
  test('os temas do servidor batem certo com os da interface', () => {
    expect([...VANA_QUEST_THEME_IDS] as string[]).toEqual(VANA_QUEST_THEMES.map((t) => t.id))
  })

  test('fases: waiting → quest_intro → question_intro → question_active → results → leaderboard → … → finished', () => {
    let s = newRoom(2)
    ;({ state: s } = join(s, 'Ana'))
    let now = T0
    const seen: string[] = [s.session.status]
    while (s.session.status !== 'finished') {
      const st = s.session.status
      if (st === 'quest_intro' || st === 'question_intro' || st === 'question_active') {
        ;({ state: s, at: now } = tickUntilChange(s, now)) // avançam sozinhos com o tempo
      } else {
        s = run(s, control, 'host:next', { status: st, index: s.session.current_question_index }, now).state
      }
      seen.push(s.session.status)
    }
    expect(seen).toEqual([
      'waiting', 'quest_intro', 'question_intro', 'question_active', 'question_results', 'question_leaderboard',
      'question_intro', 'question_active', 'question_results', 'finished',
    ])
  })

  test('tempos dos avanços automáticos: QUEST_INTRO_MS, introDurationMs e time_seconds', () => {
    let s = newRoom(3)
    ;({ state: s } = join(s, 'Ana'))
    s = run(s, control, 'host:next', { status: 'waiting', index: -1 }, T0).state
    let r = tickUntilChange(s, T0)
    expect(r.at - T0).toBe(QUEST_INTRO_MS)
    const introStart = r.at
    r = tickUntilChange(r.state, introStart)
    expect(r.at - introStart).toBe(introDurationMs(s.questions[0]))
    const activeStart = r.at
    r = tickUntilChange(r.state, activeStart)
    expect(r.at - activeStart).toBe(20_000)
    expect(r.state.session.status).toBe('question_results')
  })

  test('avanço condicional: um pedido repetido não salta fases', () => {
    let s = newRoom(2)
    ;({ state: s } = join(s, 'Ana'))
    s = run(s, control, 'host:next', { status: 'waiting', index: -1 }).state
    const again = run(s, control, 'host:next', { status: 'waiting', index: -1 })
    expect(again.state).toBe(s)
    expect(s.session.status).toBe('quest_intro')
  })

  function toActive(s: VQState, now = T0) {
    s = run(s, control, 'host:next', { status: 'waiting', index: -1 }, now).state
    let r = tickUntilChange(s, now)
    r = tickUntilChange(r.state, r.at)
    expect(r.state.session.status).toBe('question_active')
    return r
  }

  test('pontos iguais ao calcPoints do site, medidos pelo relógio do servidor; resposta idempotente', () => {
    let s = newRoom(3)
    let ana: string, rui: string, eva: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    ;({ state: s, id: rui } = join(s, 'Rui'))
    ;({ state: s, id: eva } = join(s, 'Eva'))
    const r = toActive(s)
    s = r.state
    const started = r.at
    s = run(s, player(ana), 'player:answer', { questionId: 'q0', option: 'B' }, started + 3_500).state
    // repetida (toque duplo / retry): não conta duas vezes
    const dup = run(s, player(ana), 'player:answer', { questionId: 'q0', option: 'A' }, started + 4_000)
    expect((dup.reply as { alreadyAnswered?: boolean }).alreadyAnswered).toBe(true)
    expect(dup.state).toBe(s)
    s = run(s, player(rui), 'player:answer', { questionId: 'q0', option: 'C' }, started + 2_000).state
    expect(s.session.status).toBe('question_active')
    // o último a responder fecha a pergunta (todos responderam)
    s = run(s, player(eva), 'player:answer', { questionId: 'q0', option: 'B' }, started + 19_000).state
    expect(s.session.status).toBe('question_results')

    const p = (id: string) => s.participants.find((x) => x.id === id)!
    expect(p(ana).total_points).toBe(calcPoints(20, 3_500, 1, 1).finalPoints)
    expect(p(rui).total_points).toBe(0)
    expect(p(eva).total_points).toBe(calcPoints(20, 19_000, 1, 1).finalPoints)
    expect(p(ana).correct_answers).toBe(1)
    expect(p(rui).current_streak).toBe(0)
  })

  test('streaks recalculadas no fim de cada pergunta (sem resposta quebra a streak) e multiplicador da pergunta', () => {
    let s = newRoom(3)
    let ana: string, rui: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    ;({ state: s, id: rui } = join(s, 'Rui'))
    let r = toActive(s)
    s = r.state
    let now = r.at
    for (let qi = 0; qi < 3; qi++) {
      s = run(s, player(ana), 'player:answer', { questionId: `q${qi}`, option: 'B' }, now + 1_000).state
      if (qi !== 1) s = run(s, player(rui), 'player:answer', { questionId: `q${qi}`, option: 'B' }, now + 1_000).state
      else { r = tickUntilChange(s, now); s = r.state } // Rui não responde à 2.ª
      expect(s.session.status).toBe('question_results')
      s = run(s, control, 'host:next', { status: 'question_results', index: qi }, now).state
      if (s.session.status === 'finished') break
      s = run(s, control, 'host:next', { status: 'question_leaderboard', index: qi }, now).state
      r = tickUntilChange(s, now) // intro → ativa
      s = r.state
      now = r.at
    }
    const a = s.participants.find((x) => x.id === ana)!
    const b = s.participants.find((x) => x.id === rui)!
    expect(s.session.status).toBe('finished')
    expect(a.max_streak).toBe(3)
    expect(a.correct_answers).toBe(3)
    expect(b.current_streak).toBe(1)
    expect(b.max_streak).toBe(1)
    // 3.ª pergunta vale ×2 e a Ana tem streak 3 (×2) → como no site
    expect(s.answers.find((x) => x.participant_id === ana && x.question_id === 'q2')!.final_points)
      .toBe(calcPoints(20, 1_000, 2, 3).finalPoints)
  })

  test('privacidade: o telemóvel não recebe a resposta certa, o texto, nem dados de outros jogadores', () => {
    let s = newRoom(2)
    let ana: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    ;({ state: s } = join(s, 'Rui'))
    const r = toActive(s)
    s = run(r.state, player(ana), 'player:answer', { questionId: 'q0', option: 'B' }, r.at + 1_000).state
    const view = M.publicState(s, { playerId: ana }, { mode: 'community', nowMs: r.at }) as VQPlayerView
    const json = JSON.stringify(view)
    expect(json).not.toContain('correct_option')
    expect(json).not.toContain('Pergunta 1?')
    expect(json).not.toContain('player_key')
    expect(json).not.toContain('Rui')
    // antes dos resultados: sabe que respondeu, mas não se acertou nem os pontos
    expect(view.myAnswer).toEqual({ question_id: 'q0', chosen: 'B' })
    expect(view.me!.stats).toBeNull()

    const pres = M.publicState(s, 'presentation', { mode: 'community', nowMs: r.at }) as VQPresentationView
    expect(JSON.stringify(pres)).not.toContain('player_key')
  })

  test('nos resultados o jogador recebe a correção e os pontos', () => {
    let s = newRoom(2)
    let ana: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    const r = toActive(s)
    s = run(r.state, player(ana), 'player:answer', { questionId: 'q0', option: 'B' }, r.at + 1_000).state
    expect(s.session.status).toBe('question_results')
    const view = M.publicState(s, { playerId: ana }, { mode: 'community', nowMs: r.at }) as VQPlayerView
    expect(view.myAnswer?.isCorrect).toBe(true)
    expect(view.myAnswer?.finalPoints).toBe(calcPoints(20, 1_000, 1, 1).finalPoints)
    expect(view.me?.stats?.total_points).toBe(view.myAnswer?.finalPoints)
  })

  test('sair da sala de espera só remove na espera; expulsar apaga as respostas', () => {
    let s = newRoom(2)
    let ana: string, rui: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    ;({ state: s, id: rui } = join(s, 'Rui'))
    const left = run(s, system, 'system:leave', { participantId: rui })
    expect(left.state.participants.map((p) => p.id)).toEqual([ana])
    expect(left.removed).toEqual([{ playerId: rui, reason: 'inactive' }])

    const r = toActive(s)
    const mid = run(r.state, system, 'system:leave', { participantId: rui })
    expect(mid.state).toBe(r.state) // a meio do jogo nunca remove
    let st = run(r.state, player(rui), 'player:answer', { questionId: 'q0', option: 'A' }, r.at + 500).state
    st = run(st, control, 'host:kick', { participantId: rui }).state
    expect(st.participants.some((p) => p.id === rui)).toBe(false)
    expect(st.answers.some((a) => a.participant_id === rui)).toBe(false)
  })

  test('não se entra a meio do jogo; nome com pelo menos 2 letras', () => {
    let s = newRoom(2)
    expect((run(s, system, 'system:join', { name: ' a ' }).reply as { ok: boolean }).ok).toBe(false)
    ;({ state: s } = join(s, 'Ana'))
    s = run(s, control, 'host:next', { status: 'waiting', index: -1 }).state
    expect((run(s, system, 'system:join', { name: 'Tardio' }).reply as { ok: boolean }).ok).toBe(false)
  })

  test('modo Comunidade: nada de prémios (guardar, escolher destinatário, dispensar)', () => {
    let s = newRoom(1)
    let ana: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    expect((run(s, control, 'host:saveRewards').reply as { ok: boolean }).ok).toBe(false)
    expect((run(s, player(ana), 'player:setRecipient', { recipientId: 'x' }).reply as { ok: boolean }).ok).toBe(false)
    expect((run(s, player(ana), 'player:skipRewards').reply as { ok: boolean }).ok).toBe(false)
  })

  test('só o comando avança fases e só jogadores respondem', () => {
    let s = newRoom(1)
    let ana: string
    ;({ state: s, id: ana } = join(s, 'Ana'))
    expect(run(s, player(ana), 'host:next', { status: 'waiting', index: -1 }).state).toBe(s)
    expect(run(s, { role: 'presentation' }, 'host:kick', { participantId: ana }).state).toBe(s)
  })

  test('retomar depois de a app fechar: a fase com tempo recomeça', () => {
    let s = newRoom(1)
    ;({ state: s } = join(s, 'Ana'))
    const r = toActive(s)
    const later = r.at + 3_600_000
    const resumed = M.onResume!(ctxAt(later), r.state)
    expect(Date.parse(resumed.session.question_started_at!)).toBe(later)
    expect(M.onTick!(ctxAt(later + 1000), resumed)).toBe(resumed)
  })
})

describe('VanaQuest no modo Oficial', () => {
  const members = [
    { id: 'm-ana', nome: 'Ana Maria Costa', hasAvatar: true },
    { id: 'm-rui', nome: 'Rui Sá' },
  ]
  function officialRoom() {
    return M.createRoom(ctxAt(T0, 'official'), {
      quest: { id: 'quest-1', title: 'Quest', description: null, theme: 'normal' },
      questions: questions(2),
      members,
    }) as VQState
  }
  const join2 = (s: VQState, payload: Record<string, unknown>) => M.handlers['system:join'](ctxAt(T0, 'official'), s, system, payload)

  test('membro escolhe o nome na lista: nome curto e foto pelo servidor local', () => {
    const r = join2(officialRoom(), { userId: 'm-ana' })
    const p = r.state.participants[0]
    expect(p.display_name).toBe('Ana Costa')
    expect(p.user_id).toBe('m-ana')
    expect(p.is_guest).toBe(false)
    expect(p.avatar_url).toBe('/api/play/avatar/m-ana')
    // sem foto no pacote: a inicial do nome (sem pedir uma imagem que não existe)
    const rui = join2(officialRoom(), { userId: 'm-rui' }).state.participants[0]
    expect(rui.avatar_url).toBeNull()
  })

  test('um membro só pode estar uma vez na sala; libertado, entra noutro telemóvel com os mesmos pontos', () => {
    let s = join2(officialRoom(), { userId: 'm-ana' }).state
    const first = s.participants[0]
    const dup = join2(s, { userId: 'm-ana' })
    expect((dup.reply as { ok: boolean }).ok).toBe(false)

    const view = M.publicState(s, { playerId: '' }, { mode: 'official', nowMs: T0 }) as VQPlayerView
    expect(view.members?.find((m) => m.id === 'm-ana')?.taken).toBe(true)
    expect(view.members?.find((m) => m.id === 'm-rui')?.taken).toBe(false)

    const rel = M.handlers['host:releaseMember'](ctxAt(T0, 'official'), s, control, { participantId: first.id })
    expect(rel.removed).toEqual([{ playerId: first.id, reason: 'removed' }])
    s = rel.state
    expect(s.participants[0].player_key).not.toBe(first.player_key) // o telemóvel antigo deixa de ser aceite
    const again = join2(s, { userId: 'm-ana' })
    const reply = again.reply as { ok: boolean; participantId: string; playerKey: string }
    expect(reply.participantId).toBe(first.id)
    expect(again.state.participants).toHaveLength(1)
    expect(again.state.participants[0].player_key).toBe(reply.playerKey)
  })

  test('membro desconhecido é recusado; convidado escreve o nome', () => {
    expect((join2(officialRoom(), { userId: 'intruso' }).reply as { ok: boolean }).ok).toBe(false)
    const g = join2(officialRoom(), { name: 'Visita' })
    expect(g.state.participants[0]).toMatchObject({ is_guest: true, display_name: 'Visita', user_id: null })
  })

  test('convidado só pode doar a um membro da lista', () => {
    let s = officialRoom()
    const g = join2(s, { name: 'Visita' })
    s = g.state
    const gid = (g.reply as { participantId: string }).participantId
    const ctx = ctxAt(T0, 'official')
    expect((M.handlers['player:setRecipient'](ctx, s, player(gid), { recipientId: 'qualquer' }).reply as { ok: boolean }).ok).toBe(false)
    const ok = M.handlers['player:setRecipient'](ctx, s, player(gid), { recipientId: 'm-rui' })
    expect(ok.state.participants[0].rewards_recipient_id).toBe('m-rui')
  })

  test('a lista de membros só vai para o telemóvel quando faz falta', () => {
    let s = officialRoom()
    const r = join2(s, { userId: 'm-ana' })
    s = r.state
    const id = (r.reply as { participantId: string }).participantId
    s = M.handlers['host:next'](ctxAt(T0, 'official'), s, control, { status: 'waiting', index: -1 }).state
    const v = M.publicState(s, { playerId: id }, { mode: 'official', nowMs: T0 }) as VQPlayerView
    expect(v.members).toBeNull() // a meio do jogo, um membro não precisa da lista
    // modo Comunidade: nunca há lista
    const c = M.publicState(newRoom(1), { playerId: '' }, { mode: 'community', nowMs: T0 }) as VQPlayerView
    expect(c.members).toBeNull()
  })

  test('"Guardar prémios" só no fim, uma vez', () => {
    let s = officialRoom()
    s = join2(s, { userId: 'm-ana' }).state
    const ctx = ctxAt(T0, 'official')
    expect((M.handlers['host:saveRewards'](ctx, s, control, undefined).reply as { ok: boolean }).ok).toBe(false)
    s = { ...s, session: { ...s.session, status: 'finished' } }
    const saved = M.handlers['host:saveRewards'](ctx, s, control, undefined)
    expect(saved.state.rewards_saved_at).toBeTruthy()
    expect((M.handlers['host:saveRewards'](ctx, saved.state, control, undefined).reply as { alreadyAwarded?: boolean }).alreadyAwarded).toBe(true)
  })
})

describe('modo Evento', () => {
  const NUCLEOS = [{ id: 'n1', nome: 'Desbravadores de Braga' }, { id: 'n2', nome: 'Desbravadores de Leiria' }]
  const ev = (now = T0) => ctxAt(now, 'event')
  const room = () => M.createRoom(ev(), {
    quest: { id: 'quest-1', title: 'Quest', description: null, theme: 'normal' }, questions: questions(1), nucleos: NUCLEOS,
    members: [{ id: 'i1', nome: 'Lara G.', nucleo_id: 'n1' }, { id: 'i2', nome: 'Tomás S.', nucleo_id: 'n2' }],
  }) as VQState
  const enter = (state: VQState, payload: unknown) => M.handlers['system:join'](ev(), state, system, payload)

  test('escolhe-se o núcleo e o nome; a lista de inscritos não vai no estado do jogo', () => {
    let s = room()
    const before = M.publicState(s, { playerId: '' }, { mode: 'event', nowMs: T0 }) as VQPlayerView
    expect(before.nucleos).toEqual(NUCLEOS)
    expect(JSON.stringify(before)).not.toContain('Lara')
    expect(M.roster!(s, 'n1')).toEqual([{ id: 'i1', nome: 'Lara G.', taken: false }])
    s = enter(s, { userId: 'i1' }).state
    expect(M.roster!(s, 'n1')[0].taken).toBe(true)
    expect(M.roster!(s, 'outro')).toEqual([])
    expect((enter(s, { userId: 'i1' }).reply as { ok: boolean }).ok).toBe(false)
    expect(s.participants).toHaveLength(1)
  })

  test('o convidado pode indicar o núcleo e não doa pontos; o lote leva o nome e o núcleo', () => {
    let s = room()
    s = enter(s, { userId: 'i2' }).state
    s = enter(s, { name: 'Rui', nucleoId: 'n1' }).state
    s = enter(s, { name: 'Eva', nucleoId: 'inventado' }).state
    const guest = player(s.participants[1].id)
    for (const a of ['player:setRecipient', 'player:skipRewards']) {
      const r = M.handlers[a](ev(), s, guest, { recipientId: 'i2' })
      expect(r.reply).toMatchObject({ ok: false })
      expect(r.state).toBe(s)
    }
    const batch = M.buildResultBatch(s, { roomId: 'room-1' })
    expect(batch.participants.map((p) => [p.user_id, p.guest_name, p.nome, p.nucleo_id, p.rewards_recipient_id])).toEqual([
      ['i2', null, 'Tomás S.', 'n2', null], [null, 'Rui', 'Rui', 'n1', null], [null, 'Eva', 'Eva', null, null],
    ])
  })

  test('«Guardar resultados» cria o lote; o lote do clube não ganha campos novos', () => {
    const s = { ...room(), session: { ...room().session, status: 'finished' as const } }
    expect(M.handlers['host:saveRewards'](ev(), s, control, undefined).resultReady).toBe(true)
    const club = M.createRoom(ctxAt(T0, 'official'), { quest: { id: 'q', title: 'Q', description: null, theme: 'normal' }, questions: questions(1), members: [{ id: 'm1', nome: 'Ana' }] }) as VQState
    const joined = M.handlers['system:join'](ctxAt(T0, 'official'), club, system, { userId: 'm1' }).state
    expect(Object.keys(M.buildResultBatch(joined, { roomId: 'r' }).participants[0])).toEqual(['local_id', 'user_id', 'guest_name', 'rewards_recipient_id', 'rewards_skipped'])
    expect(M.roster!(joined, 'n1')).toEqual([])
  })
})
