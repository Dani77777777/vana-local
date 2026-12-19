import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { vanaWordsServer as M, viewFor, wordsArautoHistory, type VWState } from './server'
import type { Actor, RoomContext } from '../../shared/types'
import type { TeamId } from '../../shared/site-types/vana-words'

let now = Date.parse('2026-12-19T15:00:00Z')
type Mode = 'community' | 'official'
const ctx = (mode: Mode = 'community'): RoomContext => ({ roomId: 'room-words', pin: '445566', mode, nowMs: (now += 1000), newId: randomUUID })
const control: Actor = { role: 'control' }
const system: Actor = { role: 'system' }
const player = (id: string): Actor => ({ role: 'player', playerId: id })

function run(s: VWState, actor: Actor, type: string, payload?: unknown, mode: Mode = 'community') {
  return M.handlers[type](ctx(mode), s, actor, payload)
}
function ok(s: VWState, actor: Actor, action: string, args: Record<string, unknown> = {}, mode: Mode = 'community') {
  const r = run(s, actor, `words:${action}`, args, mode)
  const e = (r.reply as { error?: string } | undefined)?.error
  if (e) throw new Error(`${action}: ${e}`)
  return r
}
const fail = (s: VWState, actor: Actor, action: string, args: Record<string, unknown> = {}, mode: Mode = 'community') =>
  ((run(s, actor, `words:${action}`, args, mode).reply as { error?: string }).error ?? '')

function lobby(names = ['Ana', 'Bruno', 'Carla', 'Dinis'], setup: Record<string, unknown> = {}, mode: Mode = 'community') {
  let s = M.createRoom(ctx(mode), setup) as VWState
  const ids: string[] = []
  for (const n of names) {
    const r = run(s, system, 'system:join', mode === 'official' ? { userId: n } : { name: n }, mode)
    const reply = r.reply as { ok: boolean; participantId: string; error?: string }
    if (!reply.ok) throw new Error(reply.error)
    s = r.state
    ids.push(reply.participantId)
  }
  return { s, ids }
}

/** Até ao jogo a decorrer, com equipas e Arautos fixos (para testes deterministas). */
function toPlaying() {
  let { s, ids } = lobby()
  s = ok(s, control, 'proposeTeams').state
  const [ana, bruno, carla, dinis] = ids
  for (const [id, t] of [[ana, 'a'], [bruno, 'a'], [carla, 'b'], [dinis, 'b']] as const) s = ok(s, control, 'movePlayer', { playerId: id, toTeam: t }).state
  s = ok(s, control, 'confirmTeams').state
  // Arautos: Ana (a) e Carla (b)
  if (!s.players.find((p) => p.id === ana)!.is_arauto) s = ok(s, control, 'rerollArauto', { team: 'a', opts: { playerId: ana, instant: true } }).state
  if (!s.players.find((p) => p.id === carla)!.is_arauto) s = ok(s, control, 'rerollArauto', { team: 'b', opts: { playerId: carla, instant: true } }).state
  s = ok(s, control, 'confirmArautos').state
  s = ok(s, control, 'startGame').state
  return { s, ana, bruno, carla, dinis }
}
const wordsOf = (s: VWState, team: string) => s.words.filter((w) => w.team === team && !w.is_revealed)

describe('VanaWords no servidor local', () => {
  test('entrar, mínimo 4, equipas e grelha 5×5 (5+5+1 preta+14 neutras)', () => {
    let { s } = lobby(['Ana', 'Bruno', 'Carla'])
    expect(fail(s, control, 'proposeTeams')).toContain('pelo menos 4')
    expect((run(s, system, 'system:join', { name: 'ana' }).reply as { error: string }).error).toContain('nome')
    s = lobby().s
    s = ok(s, control, 'proposeTeams').state
    expect(s.session.status).toBe('team_preview')
    expect(s.players.filter((p) => p.team === 'a')).toHaveLength(2)
    expect(s.words).toHaveLength(25)
    const count = (t: string) => s.words.filter((w) => w.team === t).length
    expect([count('a'), count('b'), count('black'), count('neutral')]).toEqual([5, 5, 1, 14])
    expect((run(s, system, 'system:join', { name: 'Eva' }).reply as { error: string }).error).toContain('começou')
  })

  test('banco de palavras próprio quando tem 25 ou mais', () => {
    const pool = Array.from({ length: 30 }, (_, i) => `Palavra${i}`)
    let { s } = lobby(undefined, { wordPool: pool })
    s = ok(s, control, 'proposeTeams').state
    expect(s.words.every((w) => w.word.startsWith('Palavra'))).toBe(true)
  })

  test('cores escondidas: só o anfitrião e os Arautos as veem', () => {
    const { s, ana, bruno } = toPlaying()
    const playerView = viewFor(s, { playerId: bruno }, 'community')
    expect((playerView.rpc.get_vanawords_public as { team: string | null }[]).every((w) => w.team === null)).toBe(true)
    expect(playerView.rpc.get_vanawords_with_teams).toBeUndefined()
    expect(playerView.tables.vanawords_words).toEqual([])
    expect(JSON.stringify(playerView)).not.toContain('player_key')
    const proj = viewFor(s, 'presentation', 'community')
    expect(proj.rpc.get_vanawords_with_teams).toBeUndefined()
    expect(proj.tables.vanawords_words).toEqual([])
    expect((viewFor(s, { playerId: ana }, 'community').rpc.get_vanawords_with_teams as unknown[]).length).toBe(25)
    expect(viewFor(s, 'control', 'community').tables.vanawords_words).toHaveLength(25)
  })

  test('dica: só o Arauto da vez; uma palavra; não pode estar no quadro; N+1 tentativas', () => {
    let { s, ana, bruno, carla } = toPlaying()
    expect(fail(s, player(bruno), 'submitHint', { hintWord: 'Água', hintNumber: 2 })).toContain('Arauto')
    expect(fail(s, player(carla), 'submitHint', { hintWord: 'Água', hintNumber: 2 })).toContain('Arauto')
    expect(fail(s, player(ana), 'submitHint', { hintWord: 'dois termos', hintNumber: 2 })).toContain('única palavra')
    expect(fail(s, player(ana), 'submitHint', { hintWord: s.words[0].word.toLowerCase(), hintNumber: 2 })).toContain('no quadro')
    s = ok(s, player(ana), 'submitHint', { hintWord: 'Xyzzy', hintNumber: 9 }).state
    expect(s.session).toMatchObject({ current_phase: 'guessing', current_hint: 'XYZZY', current_hint_number: 5, guesses_remaining: 6 })
    expect(s.turns.at(-1)).toMatchObject({ hint_word: 'XYZZY', hint_number: 5 })
  })

  test('palpites (o Arauto não vota; só a equipa da vez), acertos, troca de vez e vitória por todas as palavras', () => {
    let { s, ana, bruno, carla, dinis } = toPlaying()
    s = ok(s, player(ana), 'submitHint', { hintWord: 'Xyzzy', hintNumber: 5 }).state
    const target = wordsOf(s, 'a')[0]
    expect(fail(s, player(ana), 'toggleGuess', { wordId: target.id })).toContain('Arauto')
    expect(fail(s, player(dinis), 'toggleGuess', { wordId: target.id })).toContain('vez')
    s = ok(s, player(bruno), 'toggleGuess', { wordId: target.id }).state
    expect(s.guesses).toHaveLength(1)
    s = ok(s, player(bruno), 'toggleGuess', { wordId: target.id }).state
    expect(s.guesses).toHaveLength(0)
    // Leão revela as 5 dele (N+1 = 6 tentativas chegam)
    for (const w of wordsOf(s, 'a')) s = ok(s, control, 'confirmWord', { wordId: w.id }).state
    expect(s.session).toMatchObject({ status: 'finished', winner_team: 'a', win_reason: 'all_found' })
    // No fim, as cores ficam públicas
    expect((viewFor(s, { playerId: dinis }, 'community').rpc.get_vanawords_public as { team: string | null }[]).every((w) => w.team !== null)).toBe(true)
    void carla
  })

  test('neutra passa a vez; palavra preta dá a vitória aos outros; passar a vez', () => {
    let { s, ana, carla } = toPlaying()
    s = ok(s, player(ana), 'submitHint', { hintWord: 'Xyzzy', hintNumber: 2 }).state
    s = ok(s, control, 'confirmWord', { wordId: wordsOf(s, 'neutral')[0].id }).state
    expect(s.session).toMatchObject({ current_team: 'b', current_phase: 'hinting', current_hint: null })
    expect(s.turns.map((t) => [t.team, t.end_reason])).toEqual([['a', 'neutral'], ['b', null]])
    s = ok(s, player(carla), 'submitHint', { hintWord: 'Plugh', hintNumber: 1 }).state
    s = ok(s, control, 'passTurn').state
    expect(s.session.current_team).toBe('a')
    s = ok(s, player(ana), 'submitHint', { hintWord: 'Xyzzy', hintNumber: 1 }).state
    s = ok(s, control, 'confirmWord', { wordId: wordsOf(s, 'black')[0].id }).state
    expect(s.session).toMatchObject({ status: 'finished', winner_team: 'b' as TeamId, win_reason: 'black_hit' })
  })

  test('bots sempre no modo Comunidade e controlados pelo anfitrião', () => {
    let s = M.createRoom(ctx(), {}) as VWState
    for (const n of ['Bot 1', 'Bot 2', 'Bot 3']) s = ok(s, control, 'addBot', { displayName: n }).state
    expect(fail(s, control, 'addBot', { displayName: 'bot 1' })).toContain('Já existe')
    const human = run(s, system, 'system:join', { name: 'Ana' })
    s = human.state
    s = ok(s, control, 'proposeTeams').state
    const bots = s.players.filter((p) => p.is_bot)
    expect((ok(s, control, 'getBot', { playerId: bots[0].id }).reply as { bot: { id: string } }).bot.id).toBe(bots[0].id)
    // No modo Oficial não há bots (nem que o pedido diga que é teste)
    const off = M.createRoom(ctx('official'), { is_test_session: true, members: [] }) as VWState
    expect(off.session.is_test_session).toBe(false)
    expect(fail(off, control, 'addBot', { displayName: 'X' }, 'official')).toContain('Comunidade')
  })

  test('modo Oficial: só membros, guardar prémios e lote para o site', () => {
    const members = [{ id: 'm1', nome: 'Ana Maria Costa', hasAvatar: true }, { id: 'm2', nome: 'Bruno Sá' }, { id: 'm3', nome: 'Carla Dias' }, { id: 'm4', nome: 'Dinis Rocha' }]
    let s = M.createRoom(ctx('official'), { members }) as VWState
    expect((run(s, system, 'system:join', { name: 'Convidado' }, 'official').reply as { error: string }).error).toContain('membros')
    const ids: string[] = []
    for (const m of members) {
      const r = run(s, system, 'system:join', { userId: m.id }, 'official')
      s = r.state
      ids.push((r.reply as { participantId: string }).participantId)
    }
    expect((run(s, system, 'system:join', { userId: 'm1' }, 'official').reply as { error: string }).error).toContain('libertar')
    s = ok(s, control, 'proposeTeams', {}, 'official').state
    for (const [i, t] of ['a', 'a', 'b', 'b'].entries()) s = ok(s, control, 'movePlayer', { playerId: ids[i], toTeam: t }, 'official').state
    s = ok(s, control, 'confirmTeams', {}, 'official').state
    s = ok(s, control, 'confirmArautos', {}, 'official').state
    s = ok(s, control, 'startGame', {}, 'official').state
    s = ok(s, control, 'submitHint', { hintWord: 'Xyzzy', hintNumber: 5 }, 'official').state
    for (const w of wordsOf(s, 'a')) s = ok(s, control, 'confirmWord', { wordId: w.id }, 'official').state
    expect(s.session.winner_team).toBe('a')
    expect(fail(s, control, 'awardPoints')).toContain('Comunidade')
    const saved = ok(s, control, 'awardPoints', {}, 'official')
    expect(saved.resultReady).toBe(true)
    s = saved.state
    expect(fail(s, control, 'awardPoints', {}, 'official')).toContain('já atribuídos')

    const batch = M.buildResultBatch(s, { roomId: 'room-words' })
    expect(batch.game_id).toBe('vana-words')
    expect(batch.participants.map((p) => p.user_id).sort()).toEqual(['m1', 'm2', 'm3', 'm4'])
    const a0 = batch.actions[0] as { words: unknown[]; turns: { revealed: number[] }[]; players: { team: string }[] }
    expect(a0.words).toHaveLength(25)
    expect(a0.turns[0].revealed).toHaveLength(5)
    expect(a0.turns[0].revealed.every((p) => p >= 0 && p < 25)).toBe(true)
    expect(JSON.stringify(batch)).not.toContain('player_key')
    // histórico de Arautos para o próximo sorteio
    const hist = wordsArautoHistory([{ state: s, updatedAt: '' }])
    expect(Object.keys(hist).sort()).toEqual(s.players.filter((p) => p.is_arauto).map((p) => p.user_id as string).sort())
  })
})
