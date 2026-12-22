// Teste de ponta a ponta do VanaQuest contra a app a correr.
// Uso: arranca a app com VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890 e VANA_USER_DATA=<pasta de teste>,
// depois: node scripts/e2e-vanaquest.cjs .
const path = require('path')
const { createRequire } = require('module')
const project = require('path').resolve(process.argv[2] || '.')
const req = createRequire(path.join(project, 'package.json'))
const { io } = req('socket.io-client')
const BASE = 'http://127.0.0.1:47800'
// Android: os jogadores entram pela rede do telemóvel (ver android/README.md).
const LAN = process.env.VANA_TEST_LAN || BASE
const SECRET = process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890'
const H = { 'content-type': 'application/json', 'x-vana-host': SECRET }
const api = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(p + ': ' + j.error); return j }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Diferença para o relógio do servidor (no Android é outro aparelho), como em src/renderer/lib/room.tsx.
let clock = -Infinity
const fails = []
const check = (cond, msg) => { if (!cond) { fails.push(msg); console.log('  ✗', msg) } else console.log('  ✓', msg) }
function calcPoints(t, e, m, streak) { const max = 10 * m; const sp = Math.round(Math.max(0, max * (1 - e / (t * 1000))) * 1000) / 1000; const mult = streak >= 10 ? 5 : streak >= 7 ? 4 : streak >= 5 ? 3 : streak >= 3 ? 2 : 1; const sb = Math.round(sp * (mult - 1) * 1000) / 1000; return Math.round((sp + sb) * 1000) / 1000 }
function connect(auth) { return new Promise((res, rej) => { const s = io(auth.role === 'player' ? LAN : BASE, { auth, transports: ['websocket'], reconnection: false }); s.last = null; s.all = []; s.on('room:state', (m) => { clock = Math.max(clock, m.serverNow - Date.now()); s.last = m; s.all.push(JSON.stringify(m)) }); s.once('connect', () => res(s)); s.once('connect_error', (e) => rej(e)) }) }
const emit = (s, ev, p) => new Promise((res) => s.timeout(4000).emit(ev, p, (err, r) => res(err ? { ok: false, error: String(err) } : r)))
const waitFor = async (s, pred, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (s.last && pred(s.last.view, s.last)) return s.last; await sleep(25) } throw new Error('timeout à espera de estado; último: ' + (s.last && s.last.view.session.status)) }

;(async () => {
  const N = 15, Q = 10, TIME = 6
  const quest = await api('POST', '/quests', { title: 'Teste E2E', description: '', theme: 'normal' })
  for (let i = 0; i < Q; i++) await api('POST', `/quests/${quest.id}/questions`, { question_text: `Pergunta ${i + 1}: quanto é ${i}+1?`, option_a: 'x', option_b: 'y', option_c: 'z', option_d: 'w', correct_option: 'ABCD'[i % 4], time_seconds: String(TIME), points_multiplier: String(i === 4 ? 2 : i === 8 ? 3 : 1) })
  const room = await api('POST', '/rooms', { gameId: 'vana-quest', mode: 'community', contentId: quest.id })
  console.log('sala', room.pin)
  const pres = await connect({ role: 'presentation', hostSecret: SECRET, roomId: room.roomId })
  let ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  // token errado
  try { await connect({ role: 'control', roomId: room.roomId, token: 'errado' }); check(false, 'comando com token errado é recusado') } catch { check(true, 'comando com token errado é recusado') }
  try { await connect({ role: 'presentation', hostSecret: 'x', roomId: room.roomId }); check(false, 'apresentação sem chave é recusada') } catch { check(true, 'apresentação sem chave é recusada') }

  const players = []
  for (let i = 0; i < N; i++) {
    const s = await connect({ role: 'player', pin: room.pin })
    // um telemóvel que ainda não entrou já recebe a sala (para mostrar o formulário do nome)
    await waitFor(s, (v) => v.me === null && v.session.status === 'waiting', 3000)
    const r = await emit(s, 'play:join', { name: `Jogador ${i + 1}` })
    if (!r.ok) throw new Error('join ' + r.error)
    players.push({ s, id: r.reply.participantId, key: r.reply.playerKey, i })
  }
  await waitFor(ctrl, (v) => v.participants.length === N)
  check(true, `${N} jogadores na sala de espera`)

  // refresh na sala de espera: sai e volta em < 15 s → continua na sala
  players[0].s.disconnect()
  await sleep(1500)
  players[0].s = await connect({ role: 'player', pin: room.pin, participantId: players[0].id, playerKey: players[0].key })
  await waitFor(players[0].s, (v) => !!v.me)
  check(true, 'jogador que recarrega na sala de espera volta ao mesmo lugar')

  // reações: só a apresentação recebe
  let presTaps = 0, playerTaps = 0
  pres.on('reaction:taps', () => presTaps++)
  players[2].s.on('reaction:taps', () => playerTaps++)
  players[1].s.emit('reaction:taps', { e: [0, 1, 2] })
  await sleep(300)
  check(presTaps === 1 && playerTaps === 0, 'reações vão só para a apresentação')

  // começar
  const statuses = []
  ctrl.on('room:state', (m) => { const st = `${m.view.session.status}:${m.view.session.current_question_index}`; if (statuses[statuses.length - 1] !== st) statuses.push(st) })
  let r = await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'waiting', index: -1 } })
  check(r.ok, 'anfitrião inicia o jogo')

  const expected = new Map(players.map((p) => [p.id, { total: 0, streak: 0 }]))
  for (let q = 0; q < Q; q++) {
    const act = await waitFor(ctrl, (v) => v.session.status === 'question_active' && v.session.current_question_index === q)
    const v = act.view
    const qq = v.questions[q]
    const startedAt = Date.parse(v.session.question_started_at)
    if (q === 3) {
      // pergunta 4: o comando desliga-se e ninguém responde → o servidor fecha a pergunta pelo tempo
      ctrl.disconnect()
      await waitFor(players[5].s, (pv) => pv.session.status === 'question_results' && pv.session.current_question_index === 3, (TIME + 3) * 1000)
      const lag = Date.now() + clock - startedAt
      check(lag >= TIME * 1000 && lag < TIME * 1000 + 1500, `sem comando, a pergunta fecha sozinha pelo tempo (${lag} ms)`)
      for (const p of players) expected.get(p.id).streak = 0
      ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
      ctrl.on('room:state', (m) => { const st = `${m.view.session.status}:${m.view.session.current_question_index}`; if (statuses[statuses.length - 1] !== st) statuses.push(st) })
      await waitFor(ctrl, (cv) => cv.session.status === 'question_results')
    } else {
      // jogador i responde depois de 200*i ms; pares acertam
      if (q === 6) { players[3].s.disconnect() }
      await Promise.all(players.map(async (p) => {
        await sleep(200 * p.i + 50)
        if (q === 6 && p.i === 3) {
          p.s = await connect({ role: 'player', pin: room.pin, participantId: p.id, playerKey: p.key })
          await waitFor(p.s, (pv) => !!pv.me && pv.session.status === 'question_active')
        }
        const correct = p.i % 2 === 0
        const opt = correct ? qq.id && v.questions[q] && 'ABCD'[q % 4] : 'ABCD'[(q + 1) % 4]
        const sentAt = Date.now()
        const res = await emit(p.s, 'room:action', { type: 'player:answer', payload: { questionId: qq.id, option: opt } })
        const e = expected.get(p.id)
        if (res.ok) {
          if (correct) { e.streak++; e.total += calcPoints(TIME, sentAt + clock - startedAt, qq.points_multiplier, e.streak) } else e.streak = 0
        }
      }))
      await waitFor(ctrl, (cv) => cv.session.status === 'question_results' && cv.session.current_question_index === q, 5000)
    }
    // privacidade: um telemóvel nunca recebeu a resposta certa
    // avançar: resultados → classificação → próxima
    let c = ctrl.last.view.session
    r = await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: c.status, index: c.current_question_index } })
    if (q < Q - 1) {
      await waitFor(ctrl, (cv) => cv.session.status === 'question_leaderboard')
      // pedido repetido (toque duplo) não salta fases
      await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'question_results', index: q } })
      c = ctrl.last.view.session
      check(c.status === 'question_leaderboard', `pergunta ${q + 1}: toque duplo não salta a classificação`)
      r = await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'question_leaderboard', index: q } })
    }
  }
  const fin = await waitFor(ctrl, (v) => v.session.status === 'finished')
  // pontuação: tolerância pela latência local (a app mede na receção)
  let worst = 0
  for (const p of fin.view.participants) {
    const e = expected.get(p.id)
    worst = Math.max(worst, Math.abs(e.total - p.total_points))
  }
  check(worst < 1.0, `pontuação igual à do site (diferença máx. ${worst.toFixed(3)} pts em ${Q} perguntas, só latência)`)
  const sorted = [...fin.view.participants].sort((a, b) => b.total_points - a.total_points)
  console.log('  pódio:', sorted.slice(0, 3).map((p) => `${p.display_name} ${p.total_points.toFixed(1)} (máx streak ${p.max_streak})`).join(' | '))
  check(statuses.includes('quest_intro:-1') && statuses.includes('question_intro:0') && statuses.at(-1) === 'finished:9', 'fases pela ordem até ao fim')

  // privacidade
  const leaked = players.some((p) => p.s.all.some((m) => m.includes('correct_option') || m.includes('player_key') || m.includes('Pergunta 1:')))
  check(!leaked, 'nenhum telemóvel recebeu a resposta certa, o texto das perguntas ou chaves de outros')

  // jogador que se reconectou a meio está no estado certo
  const p3 = players[3].s.last.view
  check(p3.me && p3.session.status === 'finished' && p3.rank && p3.rank.total === N, 'jogador que perdeu a ligação a meio volta ao estado certo')

  // passar o comando para outro telemóvel
  const ctrl2 = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  await sleep(300)
  check(ctrl2.last.controlActive === true && ctrl.last.controlActive === false, 'ler o QR noutro telemóvel passa-lhe o comando')
  r = await emit(ctrl, 'room:action', { type: 'host:display', payload: { musicEnabled: false } })
  check(!r.ok, 'o comando antigo fica só a ver')

  // comunidade: nada de prémios
  r = await emit(ctrl2, 'room:action', { type: 'host:saveRewards' })
  check(!r.ok, 'modo Comunidade não guarda prémios')

  await api('POST', `/rooms/${room.roomId}/close`)
  await sleep(300)
  check(!players[0].s.connected || players[0].s.disconnected, 'fechar a sala desliga os telemóveis')
  const st = await api('GET', '/status')
  check(st.rooms.length === 0 && st.recoverable.length === 0, 'sala fechada não fica para retomar')
  await api('DELETE', `/quests/${quest.id}`)
  console.log(fails.length ? `\nFALHOU: ${fails.length}` : '\nTUDO OK')
  process.exit(fails.length ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
