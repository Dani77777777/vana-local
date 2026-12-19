import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { vanaEspadaServer as M, viewFor, type VEState, type VEVerse } from './server'
import { scoreLocate } from '../../shared/utils/vana-espada'
import type { Actor, RoomContext } from '../../shared/types'

const T0 = Date.parse('2026-12-19T10:00:00.000Z')
const ctxAt = (nowMs: number, mode: 'community' | 'official' = 'community'): RoomContext => ({ roomId: 'room-espada', pin: '112233', mode, nowMs, newId: randomUUID })
const control: Actor = { role: 'control' }
const presentation: Actor = { role: 'presentation' }
const system: Actor = { role: 'system' }
const player = (id: string): Actor => ({ role: 'player', playerId: id })

// Jo 3:16, Gn 1:1, Sl 23:1
const VERSES: VEVerse[] = [
  { id: 'v-jo', book_id: 43, chapter: 3, verse_start: 16, verse_end: 16, excerpt: 'Porque Deus amou o mundo…', translation: 'Almeida', difficulty: 'easy' },
  { id: 'v-gn', book_id: 1, chapter: 1, verse_start: 1, verse_end: 1, excerpt: 'No princípio criou Deus…', translation: 'Almeida', difficulty: 'easy' },
  { id: 'v-sl', book_id: 19, chapter: 23, verse_start: 1, verse_end: 2, excerpt: 'O Senhor é o meu pastor…', translation: 'Almeida', difficulty: 'medium' },
  { id: 'v-sem', book_id: 19, chapter: 1, verse_start: 1, verse_end: 1, excerpt: null, translation: null, difficulty: 'easy' },
]

function newRoom(over: Record<string, unknown> = {}, mode: 'community' | 'official' = 'community') {
  return M.createRoom(ctxAt(T0, mode), { verses: VERSES, rounds: 3, difficulty: 'any', timeSeconds: 30, ...over }) as VEState
}
function run(s: VEState, actor: Actor, type: string, payload?: unknown, now = T0, mode: 'community' | 'official' = 'community') {
  return M.handlers[type](ctxAt(now, mode), s, actor, payload)
}
function join(s: VEState, body: Record<string, unknown>, mode: 'community' | 'official' = 'community') {
  const r = run(s, system, 'system:join', body, T0, mode)
  const reply = r.reply as { ok: boolean; participantId: string; error?: string }
  if (!reply.ok) throw new Error(reply.error)
  return { state: r.state, id: reply.participantId }
}
const tick = (s: VEState, now: number) => M.onTick!(ctxAt(now), s)

describe('VanaEspada no servidor local', () => {
  test('sorteio: só versículos com excerto; erro claro se não chegam', () => {
    const s = newRoom()
    expect(s.rounds.map((r) => r.verse_id).sort()).toEqual(['v-gn', 'v-jo', 'v-sl'])
    expect(s.rounds.every((r) => r.time_seconds === 30)).toBe(true)
    expect(() => newRoom({ rounds: 4 })).toThrow('Só há 3 versículos')
    expect(() => newRoom({ difficulty: 'hard' })).toThrow('Não há versículos')
    // tempo arredondado de 5 em 5, entre 20 s e 2 min
    expect(newRoom({ timeSeconds: 33, rounds: 1 }).rounds[0].time_seconds).toBe(35)
    expect(newRoom({ timeSeconds: 500, rounds: 1 }).rounds[0].time_seconds).toBe(120)
    // evita os versículos das últimas sessões, se houver outros
    expect(newRoom({ rounds: 1, difficulty: 'easy', excludeVerseIds: ['v-jo'] }).rounds[0].verse_id).toBe('v-gn')
  })

  test('jogo completo: o servidor avança sozinho, pontos do site, revelação e pódio', () => {
    let s = newRoom()
    const a = join(s, { name: 'Ana' }); s = a.state
    const b = join(s, { name: 'Bruno' }); s = b.state
    expect((run(s, player(a.id), 'espada:startGame').reply as { ok: boolean }).ok).toBe(false)
    s = run(s, control, 'espada:startGame').state
    expect(s.session.status).toBe('round_ready')
    // o aviso "Ronda 1/3" dura 2 s; antes disso ninguém o salta
    expect(run(s, presentation, 'espada:beginRound', { roundIndex: 0 }, T0 + 500).state).toBe(s)
    s = tick(s, T0 + 2000)
    expect(s.session.status).toBe('round_active')

    const round = s.rounds[0]
    // durante a ronda ninguém vê a resposta
    const pv = viewFor(s, { playerId: a.id }, 'community')
    expect((pv.rpc.get_vanaespada_round_public as { reference: unknown }).reference).toBeNull()
    expect(pv.rpc.get_vanaespada_host_answers).toBeUndefined()
    expect(pv.rounds).toBeNull()
    expect(viewFor(s, 'presentation', 'community').rounds).toBeNull()
    expect(JSON.stringify(pv)).not.toContain('player_key')

    // Ana acerta aos 5 s; Bruno só sabe o livro aos 10 s
    let r = run(s, player(a.id), 'espada:submitLocate', { roundIndex: 0, guess: { bookId: round.book_id, chapter: round.chapter, verse: round.verse_start } }, T0 + 7000)
    s = r.state
    const expectedAna = scoreLocate({ bookId: round.book_id, chapter: round.chapter, verse: round.verse_start }, { bookId: round.book_id, chapter: round.chapter, verseStart: round.verse_start, verseEnd: round.verse_end }, 5000, 30000)
    expect((r.reply as { points: number }).points).toBe(expectedAna.points)
    // repetir não conta duas vezes
    expect((run(s, player(a.id), 'espada:submitLocate', { roundIndex: 0, guess: { bookId: 1, chapter: null, verse: null } }, T0 + 8000).reply as { alreadyAnswered: boolean }).alreadyAnswered).toBe(true)
    // o anfitrião vê ao vivo quem já respondeu
    const live = viewFor(s, 'control', 'community').rpc.get_vanaespada_host_answers as { player_id: string; points: number | null }[]
    expect(live.find((x) => x.player_id === a.id)!.points).toBe(expectedAna.points)
    expect(live.find((x) => x.player_id === b.id)!.points).toBeNull()

    r = run(s, player(b.id), 'espada:submitLocate', { roundIndex: 0, guess: { bookId: round.book_id, chapter: null, verse: null } }, T0 + 12000)
    s = r.state
    // todos responderam → revelação
    expect(s.session.status).toBe('round_reveal')
    expect((viewFor(s, { playerId: b.id }, 'community').rpc.get_vanaespada_round_public as { reference: { book_id: number } }).reference.book_id).toBe(round.book_id)
    expect((viewFor(s, 'presentation', 'community').rpc.get_vanaespada_reveal as unknown[]).length).toBe(2)
    expect(s.players.find((p) => p.id === a.id)!.total_points).toBe(expectedAna.points)
    expect((run(s, player(a.id), 'espada:getMyAnswer', { roundIndex: 0 }).reply as { points: number }).points).toBe(expectedAna.points)

    // ronda 2: ninguém responde → o tempo fecha a ronda
    s = run(s, control, 'espada:advanceAfterReveal').state
    expect(s.session.status).toBe('leaderboard')
    s = run(s, control, 'espada:nextRound', {}, T0 + 20000).state
    s = tick(s, T0 + 22000)
    expect(s.session.status).toBe('round_active')
    s = tick(s, T0 + 22000 + 29000)
    expect(s.session.status).toBe('round_active')
    s = tick(s, T0 + 22000 + 30000)
    expect(s.session.status).toBe('round_reveal')
    expect((run(s, player(a.id), 'espada:submitLocate', { roundIndex: 1, guess: { bookId: 1, chapter: null, verse: null } }).reply as { error: string }).error).toContain('já não está')

    // ronda 3 e fim
    s = run(s, control, 'espada:advanceAfterReveal').state
    s = run(s, control, 'espada:nextRound', {}, T0 + 60000).state
    s = tick(s, T0 + 62000)
    s = run(s, control, 'espada:closeRound', { roundIndex: 2, force: true }, T0 + 63000).state
    expect(s.session.status).toBe('round_reveal')
    s = run(s, control, 'espada:advanceAfterReveal', {}, T0 + 64000).state
    expect(s.session.status).toBe('finished')
    expect(M.isFinished(s)).toBe(true)
    // Comunidade: nunca XP/Gold
    expect((run(s, control, 'host:saveRewards').reply as { error: string }).error).toContain('Comunidade')
  })

  test('só o anfitrião força o fim de uma ronda', () => {
    let s = newRoom()
    const a = join(s, { name: 'Ana' }); s = a.state
    s = run(s, control, 'espada:startGame').state
    s = tick(s, T0 + 2000)
    expect((run(s, presentation, 'espada:closeRound', { roundIndex: 0, force: true }).reply as { error: string }).error).toBe('Sem permissões')
    expect(run(s, presentation, 'espada:closeRound', { roundIndex: 0 }, T0 + 5000).state.session.status).toBe('round_active')
  })

  test('entrar: só na sala de espera; sair da sala de espera; expulsar', () => {
    let s = newRoom()
    const a = join(s, { name: 'Ana' }); s = a.state
    expect((run(s, system, 'system:join', { name: 'x' }).reply as { error: string }).error).toContain('2 letras')
    const left = run(s, system, 'system:leave', { participantId: a.id })
    expect(left.state.players).toHaveLength(0)
    expect(left.removed).toEqual([{ playerId: a.id, reason: 'inactive' }])
    s = run(s, control, 'espada:startGame').state
    expect((run(s, system, 'system:join', { name: 'Atrasado' }).reply as { error: string }).error).toContain('começou')
    expect(run(s, system, 'system:leave', { participantId: a.id }).state.players).toHaveLength(1)
    const kicked = run(s, control, 'host:kick', { participantId: a.id })
    expect(kicked.state.players).toHaveLength(0)
  })

  test('modo Oficial: membros, convidado que doa, guardar prémios e lote para o site', () => {
    const members = [{ id: 'm-ana', nome: 'Ana Maria Costa', hasAvatar: true }, { id: 'm-rui', nome: 'Rui Sá' }]
    let s = newRoom({ rounds: 1, difficulty: 'easy', members }, 'official')
    const ana = join(s, { userId: 'm-ana' }, 'official'); s = ana.state
    const visita = join(s, { name: 'Visita' }, 'official'); s = visita.state
    expect(s.players.find((p) => p.id === ana.id)).toMatchObject({ display_name: 'Ana Costa', is_guest: false, avatar_url: '/api/play/avatar/m-ana' })
    expect((run(s, system, 'system:join', { userId: 'm-ana' }, T0, 'official').reply as { error: string }).error).toContain('libertar')
    s = run(s, control, 'espada:startGame', {}, T0, 'official').state
    s = tick(s, T0 + 2000)
    const round = s.rounds[0]
    s = run(s, player(ana.id), 'espada:submitLocate', { roundIndex: 0, guess: { bookId: round.book_id, chapter: round.chapter, verse: round.verse_start } }, T0 + 4000, 'official').state
    s = run(s, player(visita.id), 'espada:submitLocate', { roundIndex: 0, guess: { bookId: round.book_id, chapter: round.chapter, verse: null } }, T0 + 6000, 'official').state
    s = run(s, control, 'espada:advanceAfterReveal', {}, T0 + 8000, 'official').state
    expect(s.session.status).toBe('finished')
    expect((run(s, player(visita.id), 'player:setRecipient', { recipientId: 'm-desconhecido' }, T0, 'official').reply as { error: string }).error).toContain('lista')
    s = run(s, player(visita.id), 'player:setRecipient', { recipientId: 'm-rui' }, T0, 'official').state
    const saved = run(s, control, 'host:saveRewards', {}, T0 + 9000, 'official')
    expect(saved.resultReady).toBe(true)
    s = saved.state
    expect(s.session.points_awarded_at).not.toBeNull()
    expect((run(s, control, 'host:saveRewards', {}, T0, 'official').reply as { alreadyAwarded: boolean }).alreadyAwarded).toBe(true)

    const batch = M.buildResultBatch(s, { roomId: 'room-espada' })
    expect(batch.game_id).toBe('vana-espada')
    expect(batch.content_ids).toEqual([round.verse_id])
    expect(batch.participants).toEqual([
      { local_id: ana.id, user_id: 'm-ana', guest_name: null, rewards_recipient_id: null, rewards_skipped: false },
      { local_id: visita.id, user_id: null, guest_name: 'Visita', rewards_recipient_id: 'm-rui', rewards_skipped: false },
    ])
    const a0 = batch.actions[0] as { rounds: unknown[]; answers: { elapsed_ms: number }[] }
    expect(a0.rounds).toEqual([{ round_index: 0, verse_id: round.verse_id, time_seconds: 30 }])
    expect(a0.answers.map((x) => x.elapsed_ms)).toEqual([2000, 4000])
    expect(JSON.stringify(batch)).not.toMatch(/points|player_key/)
  })

  test('app fechada a meio de uma ronda: ao retomar, a ronda tem o tempo todo outra vez', () => {
    let s = newRoom()
    s = join(s, { name: 'Ana' }).state
    s = run(s, control, 'espada:startGame').state
    s = tick(s, T0 + 2000)
    const resumed = M.onResume!(ctxAt(T0 + 600_000), s)
    expect(Date.parse(resumed.session.phase_ends_at!)).toBe(T0 + 600_000 + 30_000)
    expect(resumed.rounds[0].started_at).toBe(new Date(T0 + 600_000).toISOString())
  })
})
