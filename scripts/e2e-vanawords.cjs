// Teste de ponta a ponta do VanaWords (fase 5), contra a app e o site falso.
// Uso: 1) node scripts/fake-club-site.cjs   2) arranca a app com VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890
//      e VANA_USER_DATA=<pasta de teste>   3) node scripts/e2e-vanawords.cjs .
//  - Comunidade: 4 telemóveis, o que cada um vê (cores só para os Arautos), jogo completo, sem XP/Gold
//  - Oficial: palavras do pacote, só membros, "Guardar prémios" → o lote chega ao site
const path = require('path')
const fs = require('fs')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const { io } = createRequire(path.join(project, 'package.json'))('socket.io-client')
const BASE = 'http://127.0.0.1:47800'
const SITE = 'http://127.0.0.1:4799'
const SECRET = process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890'
const H = { 'content-type': 'application/json', 'x-vana-host': SECRET }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); if (r.status !== 200) throw new Error(p + ': ' + j.error); return j }
const site = (p, m = 'POST') => fetch(SITE + p, { method: m }).then((r) => r.json())
let fails = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++ }
const connect = (auth) => new Promise((res, rej) => { const s = io(BASE, { auth, transports: ['websocket'], reconnection: false }); s.last = null; s.on('room:state', (m) => { s.last = m }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const emit = (s, ev, p) => new Promise((res) => s.timeout(4000).emit(ev, p, (e, r) => res(e ? { ok: false, error: String(e) } : r)))
const act = async (s, type, payload = {}) => { const r = await emit(s, 'room:action', { type: 'words:' + type, payload }); const e = r.error || (r.reply && r.reply.error); if (e) throw new Error(type + ': ' + e); return r.reply }
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100) } throw new Error('timeout') }
const waitState = (s, pred, ms) => waitFor(() => (s.last && pred(s.last.view) ? s.last : null), ms)
const sess = (v) => v.tables.vanawords_sessions[0]

/** Equipas fixas (2+2), Arautos = o 1.º de cada equipa, jogo até a equipa A revelar as 5 palavras. */
async function play(ctrl, phones) {
  await act(ctrl, 'proposeTeams')
  await waitState(ctrl, (v) => sess(v).status === 'team_preview')
  for (const [i, t] of ['a', 'a', 'b', 'b'].entries()) await act(ctrl, 'movePlayer', { playerId: phones[i].id, toTeam: t })
  await act(ctrl, 'confirmTeams')
  await act(ctrl, 'rerollArauto', { team: 'a', opts: { playerId: phones[0].id, instant: true } }).catch(() => {})
  await act(ctrl, 'rerollArauto', { team: 'b', opts: { playerId: phones[2].id, instant: true } }).catch(() => {})
  await waitState(ctrl, (v) => v.tables.vanawords_players.filter((p) => p.is_arauto).map((p) => p.id).sort().join() === [phones[0].id, phones[2].id].sort().join())
  await act(ctrl, 'confirmArautos')
  await act(ctrl, 'startGame')
  await waitState(phones[0].s, (v) => sess(v).status === 'playing' && !!v.rpc.get_vanawords_with_teams)
  // o Arauto vê as cores; o outro jogador e o projetor não
  const arautoSees = phones[0].s.last.view.rpc.get_vanawords_with_teams.filter((w) => w.team).length
  const guesserView = phones[1].s.last.view
  const leaks = !!guesserView.rpc.get_vanawords_with_teams || guesserView.tables.vanawords_words.length > 0 || guesserView.rpc.get_vanawords_public.some((w) => w.team)
  await act(phones[0].s, 'submitHint', { hintWord: 'Xyzzy', hintNumber: 5 })
  await waitState(ctrl, (v) => sess(v).current_phase === 'guessing')
  const mine = ctrl.last.view.tables.vanawords_words.filter((w) => w.team === 'a')
  await act(phones[1].s, 'toggleGuess', { wordId: mine[0].id })
  await waitState(ctrl, (v) => v.tables.vanawords_guesses.length === 1)
  for (const w of mine) await act(ctrl, 'confirmWord', { wordId: w.id })
  await waitState(ctrl, (v) => sess(v).status === 'finished')
  return { arautoSees, leaks }
}

;(async () => {
  console.log('Comunidade')
  for (const r of (await api('GET', '/status')).rooms) await api('POST', `/rooms/${r.roomId}/close`)
  const room = await api('POST', '/rooms', { gameId: 'vana-words', mode: 'community', options: {} })
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const pres = await connect({ role: 'presentation', hostSecret: SECRET, roomId: room.roomId })
  const phones = []
  for (const name of ['Ana', 'Bruno', 'Carla', 'Dinis']) {
    const s = await connect({ role: 'player', pin: room.pin })
    await waitState(s, (v) => v.me === null, 3000)
    const r = await emit(s, 'play:join', { name })
    if (!r.ok) throw new Error(r.error)
    phones.push({ s, id: r.reply.participantId })
  }
  await waitState(ctrl, (v) => v.tables.vanawords_players.length === 4)
  check(true, '4 telemóveis na sala')
  const { arautoSees, leaks } = await play(ctrl, phones)
  check(arautoSees === 25, 'o Arauto vê as cores das 25 palavras')
  check(!leaks, 'quem adivinha não recebe as cores (nem a tabela das palavras)')
  check(!pres.last.view.rpc.get_vanawords_with_teams && pres.last.view.tables.vanawords_words.length === 0, 'o projetor também não recebe as cores')
  check(sess(ctrl.last.view).winner_team === 'a' && sess(ctrl.last.view).win_reason === 'all_found', 'jogo completo: o Leão encontra as 5 palavras e ganha')
  check(phones.every((p) => sess(p.s.last.view).status === 'finished') && phones[3].s.last.view.rpc.get_vanawords_public.every((w) => w.team), 'no fim todos veem todas as cores')
  const aw = await emit(ctrl, 'room:action', { type: 'words:awardPoints', payload: {} })
  check(/Comunidade/.test((aw.reply && aw.reply.error) || aw.error || ''), 'modo Comunidade: "Guardar prémios" é recusado')
  await api('POST', `/rooms/${room.roomId}/close`)
  ;[ctrl, pres, ...phones.map((p) => p.s)].forEach((s) => s.close())

  console.log('Oficial')
  let st = await api('GET', '/official')
  if (st.status !== 'none') await api('POST', '/official/terminate')
  st = await api('POST', '/official/activate', { site: SITE, deviceName: 'PC VanaWords' })
  await site(`/test/approve?codigo=${st.pending.codigo}`)
  await waitFor(async () => (await api('GET', '/official')).status === 'needs-pin')
  await api('POST', '/official/pin', { pin: '4821' })
  await site('/test/results-mode?mode=ok')
  await api('POST', '/official/unlock', { pin: '4821' })
  const oroom = await api('POST', '/rooms', { gameId: 'vana-words', mode: 'official', options: {} })
  const octrl = await connect({ role: 'control', roomId: oroom.roomId, token: oroom.controlToken })
  const ophones = []
  for (const m of ['m1', 'm2', 'm3', 'm4']) {
    const s = await connect({ role: 'player', pin: oroom.pin })
    await waitState(s, (v) => Array.isArray(v.members))
    if (m === 'm1') check(!(await emit(s, 'play:join', { name: 'Convidado' })).ok, 'VanaWords oficial: só membros (como no site)')
    const r = await emit(s, 'play:join', { userId: m })
    if (!r.ok) throw new Error(r.error)
    ophones.push({ s, id: r.reply.participantId })
  }
  await waitState(octrl, (v) => v.tables.vanawords_players.length === 4)
  await play(octrl, ophones)
  check(octrl.last.view.tables.vanawords_words.every((w) => /^Clube\d+$/.test(w.word)), 'a grelha usa as palavras do banco do clube (pacote)')
  const saved = await act(octrl, 'awardPoints')
  check(!!saved, '"Guardar prémios" no jogo oficial')
  const sent = await waitFor(async () => { const got = await site('/test/results', 'GET'); return got.find((x) => x.lote.local_session_id === oroom.roomId) })
  check(sent.count === 1 && sent.lote.game_id === 'vana-words', 'o lote do VanaWords chegou ao site uma vez')
  const a = sent.lote.actions[0]
  check(a.players.length === 4 && a.players.every((p) => p.user_id && p.team) && a.words.length === 25 && a.turns[0].revealed.length === 5, 'o lote traz as equipas, a grelha e os turnos (o site volta a jogar)')
  check(!/player_key|"xp"/.test(JSON.stringify(sent.lote)), 'o lote não manda prémios calculados nem chaves')
  fs.writeFileSync(path.join(project, 'node_modules', '.e2e-lote-words.json'), JSON.stringify(sent.lote))
  await api('POST', `/rooms/${oroom.roomId}/close`)
  ;[octrl, ...ophones.map((p) => p.s)].forEach((s) => s.close())
  console.log(fails ? `\nFALHOU: ${fails}` : '\nTUDO OK')
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
