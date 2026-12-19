import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { vanaCampServer as M, computeRewards, campRoleHistory, viewFor, type VCState } from './server'
import type { Actor, RoomContext } from '../../shared/types'

const T0 = Date.parse('2026-12-18T20:00:00.000Z')
let now = T0
const ctx = (mode: 'community' | 'official' = 'community'): RoomContext => ({ roomId: 'room-camp', pin: '654321', mode, nowMs: (now += 1000), newId: randomUUID })

const control: Actor = { role: 'control' }
const system: Actor = { role: 'system' }
const presentation: Actor = { role: 'presentation' }
const player = (id: string): Actor => ({ role: 'player', playerId: id })

type Mode = 'community' | 'official'
function run(state: VCState, actor: Actor, type: string, payload?: unknown, mode: Mode = 'community') {
  const fn = M.handlers[type]
  if (!fn) throw new Error(`sem handler ${type}`)
  return fn(ctx(mode), state, actor, payload)
}
/** Ação que tem de correr bem. */
function ok(state: VCState, actor: Actor, action: string, args: Record<string, unknown> = {}, mode: Mode = 'community') {
  const res = run(state, actor, `camp:${action}`, args, mode)
  const err = (res.reply as { error?: string } | undefined)?.error
  if (err) throw new Error(`${action}: ${err}`)
  return res
}
function fail(state: VCState, actor: Actor, action: string, args: Record<string, unknown> = {}, mode: Mode = 'community') {
  const res = run(state, actor, `camp:${action}`, args, mode)
  return (res.reply as { error?: string }).error ?? ''
}

function newRoom(setup: Record<string, unknown> = {}, mode: Mode = 'community') {
  return M.createRoom(ctx(mode), { chat_mode: 'presencial', mayor_mode: 'none', role_assignment_mode: 'auto', ...setup }) as VCState
}

function joinAll(state: VCState, names: string[]) {
  const ids: string[] = []
  for (const name of names) {
    const res = run(state, system, 'system:join', { name })
    const reply = res.reply as { ok: boolean; participantId: string; error?: string }
    if (!reply.ok) throw new Error(reply.error)
    state = res.state
    ids.push(reply.participantId)
  }
  return { state, ids }
}

/** Atribui papéis à mão no preview (para testes determinísticos). */
function setRoles(state: VCState, roles: Record<string, 'infiltrator' | 'seer' | 'guardian' | 'villager'>) {
  for (const [id, role] of Object.entries(roles)) state = ok(state, control, 'updatePlayerRole', { playerId: id, role }).state
  return state
}

describe('VanaCamp no servidor local', () => {
  test('entrar: nome obrigatório, sem repetidos, só no lobby', () => {
    let s = newRoom()
    expect((run(s, system, 'system:join', { name: 'A' }).reply as { error: string }).error).toContain('2 letras')
    s = joinAll(s, ['Ana']).state
    expect((run(s, system, 'system:join', { name: 'ana' }).reply as { error: string }).error).toContain('nome')
    s = joinAll(s, ['Bruno', 'Carla', 'Dinis']).state
    s = ok(s, control, 'advanceToRolePreview').state
    expect((run(s, system, 'system:join', { name: 'Eva' }).reply as { error: string }).error).toContain('começou')
    // Modo Comunidade: sem conta — o "user_id" é local:<id do jogador>
    expect(s.players.every((p) => p.user_id === `local:${p.id}`)).toBe(true)
  })

  test('mínimo 4 jogadores e só o Narrador avança', () => {
    let s = newRoom()
    const { state, ids } = joinAll(s, ['Ana', 'Bruno', 'Carla'])
    s = state
    expect(fail(s, control, 'advanceToRolePreview')).toContain('4 jogadores')
    s = joinAll(s, ['Dinis']).state
    expect(fail(s, player(ids[0]), 'advanceToRolePreview')).toContain('Narrador')
    expect(fail(s, presentation, 'advanceToRolePreview')).toContain('Narrador')
    s = ok(s, control, 'advanceToRolePreview').state
    expect(s.session.status).toBe('role_preview')
    expect(s.players.every((p) => p.role)).toBe(true)
  })

  test('jogo completo: noite, profeta, conselheiro salva, votação, vitória dos desbravadores e prémios', () => {
    let s = newRoom({ mayor_mode: 'manual' })
    const j = joinAll(s, ['Ana', 'Bruno', 'Carla', 'Dinis', 'Eva', 'Filipe'])
    s = j.state
    const [ana, bruno, carla, dinis, eva, filipe] = j.ids
    s = ok(s, control, 'advanceToRolePreview').state
    s = setRoles(s, { [ana]: 'infiltrator', [bruno]: 'seer', [carla]: 'guardian', [dinis]: 'villager', [eva]: 'villager', [filipe]: 'villager' })
    // Diretor manual obrigatório
    expect(fail(s, control, 'confirmRolesAndReveal')).toContain('Diretor')
    s = ok(s, control, 'setMayor', { playerId: dinis }).state
    s = ok(s, control, 'confirmRolesAndReveal').state
    expect(s.session.status).toBe('role_reveal')

    // Cada um vê o seu papel — e só o seu
    const anaRole = ok(s, player(ana), 'getMyRoleInSession').reply as { role: string }
    expect(anaRole.role).toBe('infiltrator')
    const vDinis = viewFor(s, { playerId: dinis }, 'community')
    expect(vDinis.tables.vanacamp_players.map((p) => p.id)).toEqual([dinis])
    expect(JSON.stringify(vDinis)).not.toContain('player_key')
    expect(vDinis.tables.vanacamp_players_public.some((p) => 'role' in p)).toBe(false)

    // Noite 1
    s = ok(s, control, 'startNight').state
    expect(s.session.status).toBe('night_infiltrators')
    expect(s.session.day_number).toBe(1)
    // Vibração só para os infiltrados
    const vib = s.events.filter((e) => e.event_type === 'vibrate').at(-1)!
    expect((vib.payload as { target_player_ids: string[] }).target_player_ids).toEqual([ana])
    expect(viewFor(s, { playerId: dinis }, 'community').tables.vanacamp_events.some((e) => e.event_type === 'vibrate')).toBe(false)
    expect(viewFor(s, { playerId: ana }, 'community').tables.vanacamp_events.some((e) => e.event_type === 'vibrate')).toBe(true)

    // Quem não é da fase não age
    expect(fail(s, player(bruno), 'submitNightAction', { targetPlayerId: ana })).toContain('fase')
    s = ok(s, player(ana), 'submitNightAction', { targetPlayerId: eva }).state
    // olhos fechados não chegam aos jogadores
    s = ok(s, player(ana), 'signalEyesState', { closed: true }).state
    expect(viewFor(s, { playerId: ana }, 'community').tables.vanacamp_events.some((e) => e.event_type === 'eyes_closed')).toBe(false)
    const prog = ok(s, control, 'getNightProgress').reply as { submitted: number; eyes_closed_names: string[] }
    expect(prog.submitted).toBe(1)
    expect(prog.eyes_closed_names).toEqual(['Ana'])

    s = ok(s, control, 'advanceNightPhase').state
    expect(s.session.status).toBe('night_seer')
    const seer = ok(s, player(bruno), 'submitNightAction', { targetPlayerId: ana })
    expect((seer.reply as { result: string }).result).toBe('infiltrado')
    s = seer.state
    expect(fail(s, player(bruno), 'submitNightAction', { targetPlayerId: carla })).toContain('profecia')
    s = ok(s, control, 'advanceNightPhase').state
    expect(s.session.status).toBe('night_guardian')
    s = ok(s, player(carla), 'submitNightAction', { targetPlayerId: eva }).state
    s = ok(s, control, 'advanceNightPhase').state
    // Eva foi salva
    expect(s.session.status).toBe('day_announce')
    expect(s.players.find((p) => p.id === eva)!.is_alive).toBe(true)
    expect(s.events.some((e) => e.event_type === 'save' && e.day_number === 1)).toBe(true)
    // Ações da noite: cada jogador só vê as suas
    expect(viewFor(s, { playerId: bruno }, 'community').tables.vanacamp_night_actions.every((a) => a.actor_player_id === bruno)).toBe(true)

    // Dia 1: votação — empate desfeito pelo Diretor (Dinis)
    s = ok(s, control, 'startDayDiscussion').state
    s = ok(s, control, 'startDayVote').state
    expect(fail(s, player(ana), 'submitDayVote', { targetPlayerId: ana })).toContain('ti')
    s = ok(s, player(ana), 'submitDayVote', { targetPlayerId: bruno }).state
    s = ok(s, player(bruno), 'submitDayVote', { targetPlayerId: ana }).state
    s = ok(s, player(dinis), 'submitDayVote', { targetPlayerId: ana }).state
    s = ok(s, player(eva), 'submitDayVote', { targetPlayerId: bruno }).state
    const progress = ok(s, presentation, 'getDayVoteProgress').reply as { submitted: number }
    expect(progress.submitted).toBe(4)
    s = ok(s, control, 'resolveDayVote').state
    // Ana (única infiltrada) expulsa → vitória dos desbravadores
    expect(s.session.status).toBe('finished')
    expect(s.session.winner_side).toBe('desbravadores')
    const tally = s.events.find((e) => e.event_type === 'vote_tally')!
    expect((tally.payload as { mayor_tiebreak_used: boolean }).mayor_tiebreak_used).toBe(true)

    // Prémios (como no site)
    const rewards = computeRewards(s)
    const by = (id: string) => rewards.find((r) => r.player_id === id)!
    expect(by(ana)).toMatchObject({ xp: 0, gold: 0 })
    expect(by(bruno)).toMatchObject({ xp: 30 + 20 + 10, gold: 15 + 10 + 5 })
    expect(by(carla)).toMatchObject({ xp: 30 + 20 + 15, gold: 15 + 10 + 5 })
    expect(by(dinis)).toMatchObject({ xp: 30 + 20 + 10, gold: 15 + 10 + 5 })

    // Modo Comunidade: nunca XP/Gold
    expect(fail(s, control, 'awardRewards')).toContain('Comunidade')
  })

  test('infiltrados veem-se uns aos outros e o chat respeita os canais', () => {
    let s = newRoom({ chat_mode: 'remote' })
    const j = joinAll(s, ['Ana', 'Bruno', 'Carla', 'Dinis', 'Eva', 'Filipe', 'Gil'])
    s = j.state
    const [ana, bruno, carla] = j.ids
    s = ok(s, control, 'advanceToRolePreview').state
    s = setRoles(s, { [ana]: 'infiltrator', [bruno]: 'infiltrator', [carla]: 'villager' })
    const others = j.ids.slice(3)
    s = setRoles(s, { [others[0]]: 'seer', [others[1]]: 'guardian', [others[2]]: 'villager', [others[3]]: 'villager' })
    s = ok(s, control, 'confirmRolesAndReveal').state
    expect(viewFor(s, { playerId: ana }, 'community').tables.vanacamp_players.map((p) => p.id).sort()).toEqual([ana, bruno].sort())
    expect((ok(s, player(ana), 'getMyRoleInSession').reply as { fellow_infiltrators: { id: string }[] }).fellow_infiltrators.map((f) => f.id)).toEqual([bruno])

    s = ok(s, player(ana), 'sendChatMessage', { channel: 'infiltrators', content: 'Vamos ao Gil' }).state
    expect(fail(s, player(carla), 'sendChatMessage', { channel: 'infiltrators', content: 'olá' })).toContain('infiltrados')
    expect(fail(s, player(carla), 'sendChatMessage', { channel: 'dead', content: 'olá' })).toContain('casa')
    expect(viewFor(s, { playerId: carla }, 'community').tables.vanacamp_messages).toHaveLength(0)
    expect(viewFor(s, { playerId: bruno }, 'community').tables.vanacamp_messages).toHaveLength(1)
    expect(viewFor(s, 'control', 'community').tables.vanacamp_messages).toHaveLength(1)
  })

  test('eleição do Diretor no dia 1 (empate = sem Diretor) e infiltrados a ganhar', () => {
    let s = newRoom({ mayor_mode: 'vote_day1' })
    const j = joinAll(s, ['Ana', 'Bruno', 'Carla', 'Dinis'])
    s = j.state
    const [ana, bruno, carla, dinis] = j.ids
    s = ok(s, control, 'advanceToRolePreview').state
    s = setRoles(s, { [ana]: 'infiltrator', [bruno]: 'villager', [carla]: 'villager', [dinis]: 'seer' })
    s = ok(s, control, 'confirmRolesAndReveal').state
    s = ok(s, control, 'startMayorElection').state
    s = ok(s, player(ana), 'submitMayorVote', { targetPlayerId: bruno }).state
    s = ok(s, player(bruno), 'submitMayorVote', { targetPlayerId: carla }).state
    s = ok(s, control, 'resolveMayorElection').state
    expect(s.players.some((p) => p.is_mayor)).toBe(false)
    expect(s.session.status).toBe('night_infiltrators')
    // Noite: Ana sabota Dinis (sem conselheiro → morre)
    s = ok(s, player(ana), 'submitNightAction', { targetPlayerId: dinis }).state
    s = ok(s, control, 'advanceNightPhase').state // → night_seer (Dinis ainda vivo)
    s = ok(s, control, 'advanceNightPhase').state // resolve
    expect(s.players.find((p) => p.id === dinis)!.is_alive).toBe(false)
    expect(s.session.status).toBe('day_announce')
    // Votação: expulsam Bruno → 1 infiltrado vs 1 desbravador → infiltrados ganham
    s = ok(s, control, 'startDayDiscussion').state
    s = ok(s, control, 'startDayVote').state
    s = ok(s, player(ana), 'submitDayVote', { targetPlayerId: bruno }).state
    s = ok(s, player(carla), 'submitDayVote', { targetPlayerId: bruno }).state
    s = ok(s, control, 'resolveDayVote').state
    expect(s.session.winner_side).toBe('infiltrators')
    expect(M.isFinished(s)).toBe(true)
  })

  test('bots sempre no modo Comunidade, e só o Narrador age por eles', () => {
    let s = newRoom()
    for (let i = 0; i < 4; i++) s = ok(s, control, 'addTestPlayer').state
    expect(s.players.map((p) => p.display_name)).toEqual(['Bot Aurora', 'Bot Bússola', 'Bot Cantil', 'Bot Dália'])
    const human = joinAll(s, ['Ana'])
    s = human.state
    s = ok(s, control, 'advanceToRolePreview').state
    const [b1, b2, b3, b4] = s.players.filter((p) => p.is_bot).map((p) => p.id)
    s = setRoles(s, { [b1]: 'infiltrator', [b2]: 'villager', [b3]: 'villager', [b4]: 'villager', [human.ids[0]]: 'seer' })
    s = ok(s, control, 'confirmRolesAndReveal').state
    s = ok(s, control, 'startNight').state
    expect(fail(s, player(human.ids[0]), 'submitNightAction', { targetPlayerId: b2, actAsPlayerId: b1 })).toContain('host')
    s = ok(s, control, 'submitNightAction', { targetPlayerId: b2, actAsPlayerId: b1 }).state
    expect(s.night_actions[0].actor_player_id).toBe(b1)
    // No modo Oficial não há bots (nem que o pedido diga que é teste)
    const off = newRoom({ is_test_session: true }, 'official')
    expect(off.session.is_test_session).toBe(false)
    expect(fail(off, control, 'addTestPlayer', {}, 'official')).toContain('Comunidade')
  })

  test('modo Oficial: só membros, libertar no lobby, guardar prémios e lote para o site', () => {
    const members = [
      { id: 'u-ana', nome: 'Ana Maria Silva', hasAvatar: true },
      { id: 'u-bruno', nome: 'Bruno Costa' },
      { id: 'u-carla', nome: 'Carla Dias' },
      { id: 'u-dinis', nome: 'Dinis Rocha' },
    ]
    let s = M.createRoom(ctx('official'), { chat_mode: 'presencial', mayor_mode: 'none', role_assignment_mode: 'auto', members }) as VCState
    const join = (body: unknown) => run(s, system, 'system:join', body, 'official')
    expect((join({ name: 'Convidado' }).reply as { error: string }).error).toContain('membros')
    const ids: Record<string, string> = {}
    for (const m of members) {
      const r = join({ userId: m.id })
      expect((r.reply as { ok: boolean }).ok).toBe(true)
      ids[m.id] = (r.reply as { participantId: string }).participantId
      s = r.state
    }
    expect(s.players.find((p) => p.user_id === 'u-ana')!.display_name).toBe('Ana Silva')
    expect(s.players.find((p) => p.user_id === 'u-ana')!.avatar_url).toBe('/api/play/avatar/u-ana')
    // Já na sala → recusado; libertado → volta a entrar com chave nova
    expect((join({ userId: 'u-ana' }).reply as { error: string }).error).toContain('libertar')
    const oldKey = M.playerKey(s, ids['u-ana'])
    s = run(s, control, 'host:releaseMember', { participantId: ids['u-ana'] }, 'official').state
    const again = join({ userId: 'u-ana' })
    expect((again.reply as { participantId: string }).participantId).toBe(ids['u-ana'])
    s = again.state
    expect(M.playerKey(s, ids['u-ana'])).not.toBe(oldKey)
    // Lista "Quem és tu?" para quem ainda não entrou
    const vNew = viewFor(s, { playerId: '' }, 'official')
    expect(vNew.members!.every((m) => m.taken)).toBe(true)

    s = ok(s, control, 'advanceToRolePreview', {}, 'official').state
    expect((run(s, control, 'host:releaseMember', { participantId: ids['u-ana'] }, 'official').reply as { error: string }).error).toContain('antes')
    s = setRoles(s, { [ids['u-ana']]: 'infiltrator', [ids['u-bruno']]: 'villager', [ids['u-carla']]: 'villager', [ids['u-dinis']]: 'guardian' })
    s = ok(s, control, 'confirmRolesAndReveal', {}, 'official').state
    s = ok(s, control, 'startNight', {}, 'official').state
    s = ok(s, player(ids['u-ana']), 'submitNightAction', { targetPlayerId: ids['u-bruno'] }, 'official').state
    s = ok(s, control, 'advanceNightPhase', {}, 'official').state
    s = ok(s, player(ids['u-dinis']), 'submitNightAction', { targetPlayerId: ids['u-carla'] }, 'official').state
    s = ok(s, control, 'advanceNightPhase', {}, 'official').state
    expect(s.players.find((p) => p.id === ids['u-bruno'])!.is_alive).toBe(false)
    s = ok(s, control, 'startDayDiscussion', {}, 'official').state
    s = ok(s, control, 'startDayVote', {}, 'official').state
    s = ok(s, player(ids['u-carla']), 'submitDayVote', { targetPlayerId: ids['u-ana'] }, 'official').state
    s = ok(s, player(ids['u-dinis']), 'submitDayVote', { targetPlayerId: ids['u-ana'] }, 'official').state
    s = ok(s, control, 'resolveDayVote', {}, 'official').state
    expect(s.session.winner_side).toBe('desbravadores')

    const award = ok(s, control, 'awardRewards', {}, 'official')
    expect(award.resultReady).toBe(true)
    expect(award.reply).toMatchObject({ ok: true, awarded: 3 })
    s = award.state
    expect(fail(s, control, 'awardRewards', {}, 'official')).toContain('já foram')

    const batch = M.buildResultBatch!(s, ctx('official'))
    expect(batch.game_id).toBe('vana-camp')
    expect(batch.participants.map((p) => p.user_id).sort()).toEqual(['u-ana', 'u-bruno', 'u-carla', 'u-dinis'])
    const a = batch.actions[0] as { players: { user_id: string; role: string }[]; events: { event_type: string }[]; night_actions: unknown[]; votes: unknown[] }
    expect(a.players).toHaveLength(4)
    expect(a.night_actions).toHaveLength(2)
    expect(a.votes).toHaveLength(2)
    expect(a.events.some((e) => e.event_type === 'vibrate' || e.event_type === 'eyes_closed')).toBe(false)
    expect(JSON.stringify(batch)).not.toContain('player_key')

    // Histórico de papéis para o próximo preview
    const hist = campRoleHistory([{ id: 'room-camp', state: s, updatedAt: '' }])
    expect(hist['u-ana']).toEqual([{ session_id: 'room-camp', role: 'infiltrator', was_mayor: false, ended_at: s.session.ended_at }])
  })

  test('modo Comunidade não dá XP/Gold', () => {
    let s = newRoom()
    s = { ...s, session: { ...s.session, status: 'finished', winner_side: 'desbravadores' } }
    expect(fail(s, control, 'awardRewards')).toContain('Comunidade')
  })

  test('pausa e prolongar mexem no fim da fase', () => {
    let s = newRoom()
    s = joinAll(s, ['Ana', 'Bruno', 'Carla', 'Dinis']).state
    s = ok(s, control, 'advanceToRolePreview').state
    s = ok(s, control, 'confirmRolesAndReveal').state
    s = ok(s, control, 'startNight').state
    const end = Date.parse(s.session.phase_ends_at!)
    s = ok(s, control, 'pausePhase').state
    expect(s.session.phase_paused_at).not.toBeNull()
    s = ok(s, control, 'resumePhase').state
    expect(Date.parse(s.session.phase_ends_at!)).toBeGreaterThan(end)
    const end2 = Date.parse(s.session.phase_ends_at!)
    s = ok(s, control, 'extendPhase', { seconds: 30 }).state
    expect(Date.parse(s.session.phase_ends_at!)).toBe(end2 + 30_000)
  })
})
