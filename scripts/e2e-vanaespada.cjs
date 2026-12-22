// Teste de ponta a ponta do VanaEspada (fase 5), contra a app e o site falso.
// Uso: 1) node scripts/fake-club-site.cjs   2) arranca a app com VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890
//      e VANA_USER_DATA=<pasta de teste>   3) node scripts/e2e-vanaespada.cjs .
//  - Comunidade: versículos da app, 6 telemóveis, o que cada ecrã vê, jogo completo, sem XP/Gold
//  - Oficial: versículos do pacote, membro + convidado que doa, "Guardar prémios" → o lote chega ao site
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
const act = (s, type, payload = {}) => emit(s, 'room:action', { type, payload })
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100) } throw new Error('timeout') }
const waitState = (s, pred, ms) => waitFor(() => (s.last && pred(s.last.view) ? s.last : null), ms)
const sess = (v) => v.tables.vanaespada_sessions[0]

;(async () => {
  // ── Comunidade ──
  console.log('Comunidade')
  for (const r of (await api('GET', '/status')).rooms) await api('POST', `/rooms/${r.roomId}/close`)
  const verses = await api('GET', '/verses')
  if (verses.filter((v) => v.active && v.excerpt).length < 2) {
    await api('POST', '/verses', { bookId: 43, chapter: 3, verseStart: 16, verseEnd: 16, excerpt: 'Porque Deus amou o mundo…', translation: 'Almeida', difficulty: 'easy', tags: [] })
    await api('POST', '/verses', { bookId: 1, chapter: 1, verseStart: 1, verseEnd: 1, excerpt: 'No princípio criou Deus…', translation: 'Almeida', difficulty: 'easy', tags: [] })
  }
  const room = await api('POST', '/rooms', { gameId: 'vana-espada', mode: 'community', options: { rounds: 2, difficulty: 'any', timeSeconds: 20 } })
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const pres = await connect({ role: 'presentation', hostSecret: SECRET, roomId: room.roomId })
  const phones = []
  for (let i = 0; i < 6; i++) {
    const s = await connect({ role: 'player', pin: room.pin })
    await waitState(s, (v) => v.me === null && sess(v).status === 'lobby', 3000)
    const r = await emit(s, 'play:join', { name: `Jogador ${i + 1}` })
    if (!r.ok) throw new Error(r.error)
    phones.push({ s, id: r.reply.participantId })
  }
  await waitState(ctrl, (v) => v.tables.vanaespada_players.length === 6)
  check(true, '6 telemóveis na sala')
  await act(ctrl, 'espada:startGame')
  await waitState(ctrl, (v) => sess(v).status === 'round_active', 5000)
  check(true, 'o aviso "Ronda 1/2" passa sozinho para a ronda')
  const answer = ctrl.last.view.rounds[0]
  const pv = phones[0].s.last.view
  check(pv.rpc.get_vanaespada_round_public.reference === null && !pv.rpc.get_vanaespada_host_answers && pv.rounds === null && !JSON.stringify(pv).includes('player_key'),
    'durante a ronda os telemóveis não recebem a resposta nem os palpites dos outros')
  check(pres.last.view.rounds === null && pres.last.view.rpc.get_vanaespada_round_public.reference === null, 'o projetor também não recebe a resposta antes da revelação')
  for (const [i, p] of phones.entries()) {
    const guess = i % 2 === 0 ? { bookId: answer.book_id, chapter: answer.chapter, verse: answer.verse_start } : { bookId: answer.book_id === 1 ? 2 : 1, chapter: null, verse: null }
    const r = await act(p.s, 'espada:submitLocate', { roundIndex: 0, guess })
    if (!r.ok) throw new Error(JSON.stringify(r))
  }
  await waitState(ctrl, (v) => sess(v).status === 'round_reveal')
  check(true, 'todos responderam → revelação')
  const reveal = pres.last.view.rpc.get_vanaespada_reveal
  check(reveal.length === 6 && pres.last.view.rpc.get_vanaespada_round_public.reference.book_id === answer.book_id, 'na revelação o projetor recebe a referência e os 6 palpites')
  const totals = ctrl.last.view.tables.vanaespada_players.map((p) => p.total_points)
  check(totals.filter((t) => t > 900).length === 3, 'quem acertou na referência fez mais de 900 pontos')
  await act(ctrl, 'espada:advanceAfterReveal')
  await act(ctrl, 'espada:nextRound')
  await waitState(ctrl, (v) => sess(v).status === 'round_active', 5000)
  await waitState(ctrl, (v) => sess(v).status === 'round_reveal', 25000)
  check(true, 'ronda sem respostas: o tempo fecha-a (o servidor é o relógio)')
  await act(ctrl, 'espada:advanceAfterReveal')
  await waitState(ctrl, (v) => sess(v).status === 'finished')
  check(phones.every((p) => sess(p.s.last.view).status === 'finished'), 'na última ronda vai direto ao pódio, em todos os ecrãs')
  const aw = await act(ctrl, 'host:saveRewards')
  check(/Comunidade/.test(aw.error || ''), 'modo Comunidade: "Guardar prémios" é recusado')
  await api('POST', `/rooms/${room.roomId}/close`)
  ;[ctrl, pres, ...phones.map((p) => p.s)].forEach((s) => s.close())

  // ── Oficial ──
  console.log('Oficial')
  // O site falso guarda os PCs em memória: ativa sempre de novo (com o pacote atual).
  let st = await api('GET', '/official')
  if (st.status !== 'none') await api('POST', '/official/terminate')
  st = await api('POST', '/official/activate', { site: SITE, deviceName: 'PC VanaEspada' })
  await site(`/test/approve?codigo=${st.pending.codigo}`)
  await waitFor(async () => (await api('GET', '/official')).status === 'needs-pin')
  await api('POST', '/official/pin', { pin: '4821' })
  await site('/test/results-mode?mode=ok')
  await api('POST', '/official/unlock', { pin: '4821' })
  const counts = await api('GET', '/official/verse-counts')
  check(counts.any === 3 && counts.easy === 2, 'o pacote do clube traz os versículos do VanaEspada')
  const oroom = await api('POST', '/rooms', { gameId: 'vana-espada', mode: 'official', options: { rounds: 2, difficulty: 'easy', timeSeconds: 20 } })
  const octrl = await connect({ role: 'control', roomId: oroom.roomId, token: oroom.controlToken })
  const ana = await connect({ role: 'player', pin: oroom.pin })
  const visita = await connect({ role: 'player', pin: oroom.pin })
  await waitState(ana, (v) => Array.isArray(v.members))
  const ja = await emit(ana, 'play:join', { userId: 'm1' })
  const jv = await emit(visita, 'play:join', { name: 'Visita' })
  check(ja.ok && jv.ok, 'membro escolhe o nome; convidado escreve o nome')
  await waitState(octrl, (v) => v.tables.vanaespada_players.length === 2)
  check(octrl.last.view.rounds.map((r) => r.book_id).sort().join() === '1,43', 'as rondas vêm dos versículos fáceis do pacote')
  await act(octrl, 'espada:startGame')
  for (let round = 0; round < 2; round++) {
    await waitState(octrl, (v) => sess(v).status === 'round_active' && sess(v).current_round === round, 6000)
    const r = octrl.last.view.rounds[round]
    await act(ana, 'espada:submitLocate', { roundIndex: round, guess: { bookId: r.book_id, chapter: r.chapter, verse: r.verse_start } })
    await act(visita, 'espada:submitLocate', { roundIndex: round, guess: { bookId: r.book_id, chapter: null, verse: null } })
    await waitState(octrl, (v) => sess(v).status === 'round_reveal')
    await act(octrl, 'espada:advanceAfterReveal')
    if (round === 0) await act(octrl, 'espada:nextRound')
  }
  await waitState(octrl, (v) => sess(v).status === 'finished')
  const rec = await act(visita, 'player:setRecipient', { recipientId: 'm2' })
  check(rec.ok, 'o convidado doa os prémios a um membro da lista')
  const saved = await act(octrl, 'host:saveRewards')
  check(saved.ok, '"Guardar prémios" no jogo oficial')
  const sent = await waitFor(async () => { const got = await site('/test/results', 'GET'); return got.find((x) => x.lote.local_session_id === oroom.roomId) })
  check(sent.count === 1 && sent.lote.game_id === 'vana-espada', 'o lote do VanaEspada chegou ao site uma vez')
  const l = sent.lote
  check(l.participants.some((p) => p.user_id === 'm1') && l.participants.some((p) => p.guest_name === 'Visita' && p.rewards_recipient_id === 'm2'), 'o lote traz o membro e o convidado com o destinatário')
  check(l.actions[0].rounds.length === 2 && l.actions[0].answers.length === 4 && l.actions[0].answers.every((a) => typeof a.elapsed_ms === 'number'), 'o lote traz as rondas e os 4 palpites com o tempo')
  check(!/"points"|player_key/.test(JSON.stringify(l)), 'o lote não manda pontos (o site recalcula) nem chaves')
  fs.writeFileSync(path.join(project, 'node_modules', '.e2e-lote-espada.json'), JSON.stringify(l))
  await api('POST', `/rooms/${oroom.roomId}/close`)
  ;[octrl, ana, visita].forEach((s) => s.close())

  console.log(fails ? `\nFALHOU: ${fails}` : '\nTUDO OK')
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
