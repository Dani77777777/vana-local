// Teste de ponta a ponta do VanaCamp (fase 4), contra a app e o site falso.
// Uso: 1) node scripts/fake-club-site.cjs   2) arranca a app com VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890
//      e VANA_USER_DATA=<pasta de teste>   3) node scripts/e2e-vanacamp.cjs .
//  - Comunidade: 6 telemóveis, cada um só vê o que o site deixa ver; jogo completo; sem XP/Gold
//  - Oficial: só membros; jogo completo; "Guardar prémios" → o lote chega ao site
const path = require('path')
const fs = require('fs')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const { io } = createRequire(path.join(project, 'package.json'))('socket.io-client')
const BASE = 'http://127.0.0.1:47800'
const SITE = 'http://127.0.0.1:4799'
const H = { 'content-type': 'application/json', 'x-vana-host': process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); if (r.status !== 200) throw new Error(p + ': ' + j.error); return j }
const site = (p, m = 'POST') => fetch(SITE + p, { method: m }).then((r) => r.json())
let fails = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++ }
const connect = (auth) => new Promise((res, rej) => { const s = io(BASE, { auth, transports: ['websocket'], reconnection: false }); s.last = null; s.on('room:state', (m) => { s.last = m }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const emit = (s, ev, p) => new Promise((res) => s.timeout(4000).emit(ev, p, (e, r) => res(e ? { ok: false, error: String(e) } : r)))
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100) } throw new Error('timeout') }
const waitState = (s, pred, ms) => waitFor(() => (s.last && pred(s.last.view) ? s.last : null), ms)
const status = (v) => v.tables.vanacamp_sessions[0].status
const act = async (s, type, payload = {}) => { const r = await emit(s, 'room:action', { type: 'camp:' + type, payload }); if (!r.ok || (r.reply && r.reply.error)) throw new Error(type + ': ' + (r.error || r.reply.error)); return r.reply }

/** Joga até ao fim: os infiltrados sabotam um desbravador, a assembleia expulsa os infiltrados. */
async function playToEnd(ctrl, phones) {
  const players = () => ctrl.last.view.tables.vanacamp_players
  const phoneOf = (id) => phones.find((p) => p.id === id).s
  for (let round = 0; round < 6; round++) {
    await act(ctrl, 'startNight')
    while (status(ctrl.last.view).startsWith('night')) {
      const st = status(ctrl.last.view)
      const role = st === 'night_infiltrators' ? 'infiltrator' : st === 'night_seer' ? 'seer' : 'guardian'
      const victim = players().find((p) => p.is_alive && p.role === 'villager') || players().find((p) => p.is_alive && p.role !== 'infiltrator')
      for (const p of players().filter((x) => x.is_alive && x.role === role)) {
        const others = players().filter((x) => x.is_alive && x.id !== p.id)
        const target = role === 'infiltrator' ? victim.id : others[round % others.length].id
        await act(phoneOf(p.id), 'submitNightAction', { targetPlayerId: target })
      }
      const before = status(ctrl.last.view)
      await act(ctrl, 'advanceNightPhase')
      await waitState(ctrl, (v) => status(v) !== before)
    }
    if (status(ctrl.last.view) === 'finished') return
    await act(ctrl, 'startDayDiscussion')
    await act(ctrl, 'startDayVote')
    await waitState(ctrl, (v) => status(v) === 'day_vote')
    const inf = players().find((p) => p.is_alive && p.role === 'infiltrator')
    for (const p of players().filter((x) => x.is_alive)) {
      const target = p.id === inf.id ? players().find((x) => x.is_alive && x.id !== p.id).id : inf.id
      await act(phoneOf(p.id), 'submitDayVote', { targetPlayerId: target })
    }
    await act(ctrl, 'resolveDayVote')
    await waitState(ctrl, (v) => status(v) === 'finished' || status(v) === 'day_result')
    if (status(ctrl.last.view) === 'finished') return
  }
  throw new Error('o jogo não acabou')
}

;(async () => {
  // ── Comunidade ──
  console.log('Comunidade')
  const room = await api('POST', '/rooms', { gameId: 'vana-camp', mode: 'community', options: { chat_mode: 'remote', mayor_mode: 'auto', role_assignment_mode: 'auto' } })
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const phones = []
  for (const name of ['Ana', 'Bruno', 'Carla', 'Dinis', 'Eva', 'Filipe', 'Gil']) {
    const s = await connect({ role: 'player', pin: room.pin })
    await waitState(s, (v) => v.me === null && status(v) === 'lobby', 3000)
    const r = await emit(s, 'play:join', { name })
    if (!r.ok) throw new Error(r.error)
    phones.push({ s, id: r.reply.participantId, key: r.reply.playerKey, name })
  }
  await waitState(ctrl, (v) => v.tables.vanacamp_players.length === 7)
  check(true, '7 telemóveis na sala')
  // recarregar no lobby: volta ao mesmo lugar
  phones[0].s.disconnect(); await sleep(800)
  phones[0].s = await connect({ role: 'player', pin: room.pin, participantId: phones[0].id, playerKey: phones[0].key })
  await waitState(phones[0].s, (v) => v.me && v.me.id === phones[0].id)
  check(true, 'telemóvel que recarrega volta ao mesmo jogador')

  await act(ctrl, 'advanceToRolePreview')
  await act(ctrl, 'confirmRolesAndReveal')
  await waitState(phones[1].s, (v) => status(v) === 'role_reveal')
  const roles = Object.fromEntries(ctrl.last.view.tables.vanacamp_players.map((p) => [p.id, p.role]))
  const infIds = Object.keys(roles).filter((id) => roles[id] === 'infiltrator')
  check(infIds.length === 2, '7 jogadores → 2 infiltrados')
  let leaks = 0
  for (const p of phones) {
    const v = p.s.last.view
    const seen = v.tables.vanacamp_players.map((x) => x.id).sort()
    const expected = roles[p.id] === 'infiltrator' ? [...infIds].sort() : [p.id]
    if (JSON.stringify(seen) !== JSON.stringify(expected)) leaks++
    if (v.tables.vanacamp_players_public.some((x) => 'role' in x)) leaks++
    if (JSON.stringify(v).includes('player_key')) leaks++
  }
  check(leaks === 0, 'cada telemóvel só vê o seu papel (e os infiltrados veem-se uns aos outros)')
  const outsider = await connect({ role: 'player', pin: room.pin })
  await waitState(outsider, (v) => v.me === null)
  check(outsider.last.view.tables.vanacamp_players.length === 0 && outsider.last.view.tables.vanacamp_events.length === 0, 'quem não entrou não vê papéis nem eventos')
  check(!(await emit(outsider, 'play:join', { name: 'Atrasado' })).ok, 'depois de começar já não se entra')
  outsider.close()

  // chat dos infiltrados
  const infPhone = phones.find((p) => p.id === infIds[0])
  await act(infPhone.s, 'sendChatMessage', { channel: 'infiltrators', content: 'segredo' })
  await sleep(300)
  const villagerPhone = phones.find((p) => !infIds.includes(p.id))
  check(!JSON.stringify(villagerPhone.s.last.view).includes('segredo') && JSON.stringify(phones.find((p) => p.id === infIds[1]).s.last.view).includes('segredo'),
    'o chat dos infiltrados só chega aos infiltrados')

  await playToEnd(ctrl, phones)
  check(ctrl.last.view.tables.vanacamp_sessions[0].winner_side === 'desbravadores', 'jogo completo até à vitória dos desbravadores')
  check(phones.every((p) => status(p.s.last.view) === 'finished'), 'todos os telemóveis veem o fim')
  const aw = await emit(ctrl, 'room:action', { type: 'camp:awardRewards', payload: {} })
  check(/Comunidade/.test(aw.reply && aw.reply.error), 'modo Comunidade: "Guardar prémios" é recusado')
  await api('POST', `/rooms/${room.roomId}/close`)
  ctrl.close(); phones.forEach((p) => p.s.close())

  // ── Oficial ──
  console.log('Oficial')
  let st = await api('GET', '/official')
  if (st.status !== 'active') {
    if (st.status !== 'none') await api('POST', '/official/terminate')
    st = await api('POST', '/official/activate', { site: SITE, deviceName: 'PC VanaCamp' })
    await site(`/test/approve?codigo=${st.pending.codigo}`)
    await waitFor(async () => (await api('GET', '/official')).status === 'needs-pin')
    await api('POST', '/official/pin', { pin: '4821' })
  }
  await site('/test/results-mode?mode=ok')
  await api('POST', '/official/unlock', { pin: '4821' })
  st = await api('GET', '/official')
  check(st.jogosAtivos.includes('vana-camp'), 'o pacote do clube traz o VanaCamp ligado')
  const oroom = await api('POST', '/rooms', { gameId: 'vana-camp', mode: 'official', options: { chat_mode: 'presencial', mayor_mode: 'none', role_assignment_mode: 'auto' } })
  const octrl = await connect({ role: 'control', roomId: oroom.roomId, token: oroom.controlToken })
  const ophones = []
  for (const m of ['m1', 'm2', 'm3', 'm4']) {
    const s = await connect({ role: 'player', pin: oroom.pin })
    await waitState(s, (v) => Array.isArray(v.members))
    if (m === 'm1') {
      const g = await emit(s, 'play:join', { name: 'Convidado' })
      check(!g.ok, 'VanaCamp oficial: sem convidados (só membros)')
    }
    const r = await emit(s, 'play:join', { userId: m })
    if (!r.ok) throw new Error(r.error)
    ophones.push({ s, id: r.reply.participantId, m })
  }
  await waitState(octrl, (v) => v.tables.vanacamp_players.length === 4)
  check(octrl.last.view.tables.vanacamp_players.find((p) => p.user_id === 'm1').display_name === 'Ana Costa', 'nome curto do membro (Ana Costa)')
  await act(octrl, 'advanceToRolePreview')
  const prev = await act(octrl, 'getRolePreviewData')
  check(prev.data.players.length === 4, 'preview dos papéis com os 4 membros')
  await act(octrl, 'confirmRolesAndReveal')
  await playToEnd(octrl, ophones)
  check(status(octrl.last.view) === 'finished', 'jogo oficial até ao fim')
  const award = await act(octrl, 'awardRewards')
  check(award.ok && award.awarded >= 1, `"Guardar prémios": ${award.awarded} jogador(es) com prémio`)
  const sent = await waitFor(async () => { const got = await site('/test/results', 'GET'); return got.find((x) => x.lote.local_session_id === oroom.roomId) })
  check(sent.count === 1 && sent.lote.game_id === 'vana-camp', 'o lote do VanaCamp chegou ao site uma vez')
  const a = sent.lote.actions[0]
  check(a.players.length === 4 && a.players.every((p) => ['m1', 'm2', 'm3', 'm4'].includes(p.user_id) && p.role), 'o lote traz os 4 membros com o papel')
  check(a.events.some((e) => e.event_type === 'win') && a.night_actions.length > 0 && a.votes.length > 0, 'o lote traz noites, votos e o fim (o site recalcula os pontos)')
  check(!JSON.stringify(sent.lote).includes('"xp"') && !JSON.stringify(sent.lote).includes('player_key'), 'o lote não manda XP calculado nem chaves')
  fs.writeFileSync(path.join(project, 'node_modules', '.e2e-lote-camp.json'), JSON.stringify(sent.lote))
  await api('POST', `/rooms/${oroom.roomId}/close`)
  octrl.close(); ophones.forEach((p) => p.s.close())

  // histórico de papéis: o próximo jogo oficial mostra-o no preview
  const r2 = await api('POST', '/rooms', { gameId: 'vana-camp', mode: 'official', options: { chat_mode: 'presencial', mayor_mode: 'none', role_assignment_mode: 'auto' } })
  const c2 = await connect({ role: 'control', roomId: r2.roomId, token: r2.controlToken })
  for (const m of ['m1', 'm2', 'm3', 'm4']) { const s = await connect({ role: 'player', pin: r2.pin }); await waitState(s, (v) => Array.isArray(v.members)); await emit(s, 'play:join', { userId: m }) }
  await waitState(c2, (v) => v.tables.vanacamp_players.length === 4)
  await act(c2, 'advanceToRolePreview')
  const p2 = await act(c2, 'getRolePreviewData')
  check(p2.data.players.every((p) => p.recent_history.length === 1), 'o preview mostra o papel de cada membro no jogo anterior')
  await api('POST', `/rooms/${r2.roomId}/close`)
  c2.close()

  console.log(fails ? `\nFALHOU: ${fails}` : '\nTUDO OK')
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
