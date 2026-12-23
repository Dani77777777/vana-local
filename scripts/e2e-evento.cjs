// Teste de ponta a ponta do modo Evento, contra a app, o site falso (4799) e o hub falso (4798).
//   fase A: ativa o clube E um evento, joga com 3 núcleos e um convidado, com o hub em baixo → fica na fila
//   (o teste fecha a app à força e volta a abri-la entre A e B)
//   fase B: o hub regista o jogo mas a resposta perde-se → repete → não duplica;
//           o evento acaba → o pacote sai do PC, o jogo por enviar não; o clube continua ativado
// Uso: node scripts/e2e-evento.cjs . A   |   node scripts/e2e-evento.cjs . B
const path = require('path')
const fs = require('fs')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const phase = process.argv[3]
const { io } = createRequire(path.join(project, 'package.json'))('socket.io-client')
const BASE = 'http://127.0.0.1:47800'
const SITE = 'http://127.0.0.1:4799'
const HUB = 'http://127.0.0.1:4798'
const H = { 'content-type': 'application/json', 'x-vana-host': process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890' }
const SAVED = path.join(__dirname, '..', 'node_modules', '.e2e-evento.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); if (r.status !== 200) throw new Error(j.error); return j }
const fails = (fn) => fn().then(() => null, (e) => e.message)
const hub = (p, m = 'POST') => fetch(HUB + p, { method: m }).then((r) => r.json())
let bad = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) bad++ }
// Volta a ligar sozinho, com a chave do jogador, como os ecrãs verdadeiros.
const connect = (auth) => new Promise((res, rej) => { const s = io(BASE, { auth: (cb) => cb({ ...auth, ...s.me }), transports: ['websocket'], reconnectionDelay: 300, forceNew: true }); s.last = null; s.on('room:state', (m) => { s.last = m }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const emit = (s, ev, p) => new Promise((res) => s.timeout(4000).emit(ev, p, (e, r) => res(e ? { ok: false, error: String(e) } : r)))
const waitFor = async (fn, what, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(120) } throw new Error('tempo esgotado: ' + what) }
const join = async (s, p) => { const r = await emit(s, 'play:join', p); if (r.ok) s.me = { participantId: r.reply.participantId, playerKey: r.reply.playerKey }; return r }
const state = (s, pred, what) => waitFor(() => (s.last && pred(s.last.view) ? s.last.view : null), what, 25000)
const roster = (pin, nucleo) => fetch(`${BASE}/api/play/roster?pin=${pin}&nucleo=${nucleo}`).then((r) => r.json())

async function play(details) {
  await api('POST', '/event/unlock', { pin: '9137' })
  const quest = (await api('GET', '/event/quests'))[0]
  const room = await api('POST', '/rooms', { gameId: 'vana-quest', mode: 'event', contentId: quest.id })
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const phones = await Promise.all([0, 1, 2, 3].map(() => connect({ role: 'player', pin: room.pin })))
  const { nucleos, members } = await state(phones[0], (v) => v.nucleos, 'núcleos')
  const lists = await Promise.all(nucleos.map((n) => roster(room.pin, n.id)))
  for (let i = 0; i < 3; i++) await join(phones[i], { userId: lists[i][0].id })
  const guest = phones[3]
  if (details) {
    check(nucleos.length === 3 && members === null, 'o telemóvel recebe os 3 núcleos, sem a lista de inscritos no estado')
    check((await join(guest, { userId: lists[0][0].id })).ok === false, 'um inscrito só está uma vez na sala')
    check((await roster(room.pin, nucleos[0].id))[0].taken === true, 'na lista do núcleo aparece como já estando na sala')
    check((await roster('000000', nucleos[0].id)).length === 0, 'sem o PIN da sala não há nomes')
  }
  await join(guest, { name: 'Visita', nucleoId: nucleos[1].id })
  await state(ctrl, (v) => v.participants.length === 4, '4 jogadores')
  const next = (status, index) => emit(ctrl, 'room:action', { type: 'host:next', payload: { status, index } })
  await next('waiting', -1)
  for (let q = 0; q < quest.questions.length; q++) {
    await state(ctrl, (v) => v.session.status === 'question_active' && v.session.current_question_index === q, `pergunta ${q + 1}`)
    const right = quest.questions[q].correct_option
    // O 1.º acerta sempre, o 2.º só a primeira, o 3.º nunca, o convidado acerta sempre.
    const choice = [right, q === 0 ? right : 'ABCD'.replace(right, '')[0], 'ABCD'.replace(right, '')[0], right]
    for (let i = 0; i < 4; i++) await emit(phones[i], 'room:action', { type: 'player:answer', payload: { questionId: quest.questions[q].id, option: choice[i] } })
    await state(ctrl, (v) => v.session.status === 'question_results', 'resultados')
    await next('question_results', q)
    if (q < quest.questions.length - 1) { await state(ctrl, (v) => v.session.status === 'question_leaderboard', 'classificação'); await next('question_leaderboard', q) }
  }
  await state(ctrl, (v) => v.session.status === 'finished', 'fim')
  if (details) check((await emit(guest, 'room:action', { type: 'player:setRecipient', payload: { recipientId: lists[0][0].id } })).ok === false, 'o convidado não pode doar os pontos')
  const saved = await emit(ctrl, 'room:action', { type: 'host:saveRewards' })
  await sleep(400)
  await api('POST', `/rooms/${room.roomId}/close`)
  for (const s of [ctrl, ...phones]) s.close()
  if (!saved.ok) throw new Error('não guardou: ' + saved.error)
  return { roomId: room.roomId, ids: lists.map((l) => l[0].id), nucleos: nucleos.map((n) => n.id) }
}

async function activate(base, site, pin, approve) {
  const st = await api('POST', `${base}/activate`, { site, deviceName: 'PC do evento' })
  await fetch(`${approve}/test/approve?codigo=${st.pending.codigo}`, { method: 'POST' })
  await waitFor(async () => (await api('GET', base)).status === 'needs-pin', 'ativação')
  await api('POST', `${base}/pin`, { pin })
}

async function phaseA() {
  await hub('/test/results-mode?mode=down')
  check(/hub nacional/.test(await fails(() => api('POST', '/official/activate', { site: HUB, deviceName: 'PC' }))), 'o modo Oficial não se ativa com o endereço do hub')
  check(/não é o hub/.test(await fails(() => api('POST', '/event/activate', { site: SITE, deviceName: 'PC' }))), 'o modo Evento não se ativa com o site de um clube')
  await activate('/official', SITE, '4821', SITE)
  const club = await api('GET', '/official')
  await activate('/event', HUB, '9137', HUB)
  const ev = await api('GET', '/event')
  check(ev.status === 'active' && ev.evento.nome === 'Camporee de teste', 'o PC ficou ativado para o evento')
  const after = await api('GET', '/official')
  check(after.status === 'active' && after.lastSyncAt === club.lastSyncAt && (await api('POST', '/official/unlock', { pin: '4821' })).ok, 'a ativação e o PIN do clube não mudaram')
  check((await api('POST', '/event/unlock', { pin: '4821' })).ok === false, 'o PIN do clube não abre o evento')
  const game = await play(true)
  const st = await waitFor(async () => { const s = await api('GET', '/event'); return s.results.pending === 1 && !s.results.sending ? s : null }, 'fila')
  check(!!st.results.lastError && (await api('GET', '/official')).results.pending === 0, 'sem internet, o jogo fica na fila do evento (e não na do clube)')
  fs.writeFileSync(SAVED, JSON.stringify(game))
}

async function phaseB() {
  const game = JSON.parse(fs.readFileSync(SAVED, 'utf8'))
  const sent = async () => (await hub('/test/results', 'GET')).find((x) => x.lote.local_session_id === game.roomId)
  // Ao reabrir, a app enviou logo: o hub registou (modo «lose»), mas a resposta perdeu-se.
  const first = await waitFor(sent, 'envio ao reabrir a app')
  check(first.count >= 1 && first.zipped, 'depois de fechar à força e reabrir, a app enviou o jogo sozinha (comprimido)')
  check((await api('GET', '/event')).results.pending === 1, 'sem resposta do hub, o jogo continua na fila')
  await hub('/test/results-mode?mode=ok')
  await api('POST', '/event/send-results')
  check((await api('GET', '/event')).results.pending === 0 && (await sent()).count > first.count, 'repetiu o envio e o jogo saiu da fila')
  check((await hub('/test/results', 'GET')).length === 1, 'o hub tem o jogo uma só vez')
  const p = first.lote.participants
  check(JSON.stringify(p.slice(0, 3).map((x) => [x.user_id, x.nucleo_id])) === JSON.stringify(game.ids.map((id, i) => [id, game.nucleos[i]])), 'o lote leva a inscrição e o núcleo de cada um')
  check(p[3].guest_name === 'Visita' && p[3].nucleo_id === game.nucleos[1] && p.every((x) => x.rewards_recipient_id === null), 'o convidado leva o núcleo e não doa a ninguém')
  check(first.lote.actions.length === 8, 'vão todas as respostas (4 jogadores × 2 perguntas)')

  // Acaba o evento com um jogo ainda por enviar.
  await hub('/test/results-mode?mode=down')
  await play(false)
  await waitFor(async () => { const r = (await api('GET', '/event')).results; return r.pending === 1 && !r.sending }, 'segundo jogo na fila')
  await hub('/test/end-event')
  await api('POST', '/event/sync')
  const st = await api('GET', '/event')
  check(st.status === 'expired' && st.results.pending === 1, 'acabou o evento: o pacote saiu e o jogo por enviar ficou')
  check(!process.env.VANA_USER_DATA || !fs.existsSync(path.join(process.env.VANA_USER_DATA, 'pacote-evento.bin')), 'o ficheiro do pacote foi apagado')
  check(!!(await fails(() => api('GET', '/event/quests'))), 'já não se podem ver as perguntas do evento')
  await api('POST', '/event/terminate')
  await hub('/test/results-mode?mode=ok')
  await api('POST', '/event/send-results')
  check((await api('GET', '/event')).results.pending === 0 && (await hub('/test/results', 'GET')).length === 2, 'mesmo com a ativação terminada, o jogo que faltava foi enviado')
  check((await api('GET', '/official')).status === 'active', 'o clube continua ativado')
}

;(phase === 'A' ? phaseA() : phaseB()).then(() => {
  console.log(bad ? `\nFALHOU: ${bad}` : `\nFASE ${phase} OK`)
  process.exit(bad ? 1 : 0)
}).catch((e) => { console.error('ERRO', e); process.exit(1) })
