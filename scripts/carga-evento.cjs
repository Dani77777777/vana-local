// Teste de carga: muitos telemóveis na mesma sala de um evento (app + hub falso com 600 inscritos).
// Mede o que cada telemóvel sente: entrar, resposta aceite pelo PC e mudança de fase no ecrã.
//   node scripts/carga-evento.cjs . 200 [ms em que todos respondem, por omissão 3000]
// Os telemóveis correm todos neste processo e no mesmo PC: os tempos incluem o custo de os simular
// e não incluem o Wi-Fi, que costuma ser o primeiro limite num sítio cheio.
const path = require('path')
const { createRequire } = require('module')
const { io } = createRequire(path.join(path.resolve(process.argv[2] || '.'), 'package.json'))('socket.io-client')
const N = Number(process.argv[3] || 200)
const SPREAD = Number(process.argv[4] || 3000)
const BASE = 'http://127.0.0.1:47800'
const HUB = 'http://127.0.0.1:4798'
const H = { 'content-type': 'application/json', 'x-vana-host': process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); if (r.status !== 200) throw new Error(j.error); return j }
const connect = (auth, on) => new Promise((res, rej) => { const s = io(BASE, { auth, transports: ['websocket'], reconnection: false, forceNew: true }); s.on('room:state', on); s.on('disconnect', (why) => { if (!ending) cuts.push(why) }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const cuts = []
let ending = false
const emit = (s, ev, p) => new Promise((res) => s.timeout(20000).emit(ev, p, (e, r) => res(e ? { ok: false, error: 'sem resposta em 20 s' } : r)))
const waitFor = async (fn, what) => { const t = Date.now(); while (Date.now() - t < 40000) { const v = await fn(); if (v) return v; await sleep(20) } throw new Error('tempo esgotado: ' + what) }
const stats = (name, ms) => { const s = [...ms].sort((a, b) => a - b), q = (f) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * f))]); console.log(`${name.padEnd(34)} mediana ${q(0.5)} ms · p95 ${q(0.95)} ms · pior ${q(1)} ms`) }

;(async () => {
  let st = await api('GET', '/event')
  if (st.status === 'none') {
    st = await api('POST', '/event/activate', { site: HUB, deviceName: 'PC da carga' })
    await fetch(`${HUB}/test/approve?codigo=${st.pending.codigo}`, { method: 'POST' })
    await waitFor(async () => (await api('GET', '/event')).status === 'needs-pin', 'ativação')
    await api('POST', '/event/pin', { pin: '9137' })
  }
  await api('POST', '/event/unlock', { pin: '9137' })
  const quest = (await api('GET', '/event/quests')).find((q) => q.title === 'Teste de carga')
  const room = await api('POST', '/rooms', { gameId: 'vana-quest', mode: 'event', contentId: quest.id })
  let ctrlView = null
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken }, (m) => { ctrlView = m.view })
  let bytes = 0
  const phones = Array.from({ length: N }, () => ({ s: null, at: {}, view: null }))
  let ids = null // pedido uma vez, por quem chega primeiro
  const joinMs = [], connectMs = []
  await Promise.all(phones.map(async (p, i) => {
    await sleep((i / N) * SPREAD)
    let t = performance.now()
    p.s = await connect({ role: 'player', pin: room.pin }, (m) => {
      p.view = m.view
      if (i === 0) bytes += JSON.stringify(m).length
      const k = `${m.view.session.status}:${m.view.session.current_question_index}`
      p.at[k] ??= performance.now()
    })
    connectMs.push(performance.now() - t)
    await waitFor(() => p.view, 'primeiro estado')
    ids ??= Promise.all(p.view.nucleos.map((n) => fetch(`${BASE}/api/play/roster?pin=${room.pin}&nucleo=${n.id}`).then((r) => r.json()))).then((l) => l.flat().map((m) => m.id))
    const userId = (await ids)[i]
    t = performance.now()
    const r = await emit(p.s, 'play:join', { userId })
    if (!r.ok) throw new Error(`o telemóvel ${i} não entrou: ${r.error}`)
    joinMs.push(performance.now() - t)
  }))
  await waitFor(() => ctrlView?.participants.length === N, 'todos na sala')
  console.log(`\n${N} telemóveis na sala · ${quest.questions.length} perguntas · respostas em ${SPREAD} ms`)
  stats('Ligar', connectMs)
  stats('Entrar com o nome', joinMs)

  const next = () => emit(ctrl, 'room:action', { type: 'host:next', payload: { status: ctrlView.session.status, index: ctrlView.session.current_question_index } })
  const ackMs = [], spreadMs = [], lost = []
  /** Do primeiro ao último telemóvel a ver a fase. */
  const seen = async (k) => { await waitFor(() => phones.every((p) => p.at[k]), k); const t = phones.map((p) => p.at[k]); const first = Math.min(...t); spreadMs.push(...t.map((x) => x - first)) }
  await next()
  for (let q = 0; q < quest.questions.length; q++) {
    await seen(`question_active:${q}`)
    const lastSent = []
    await Promise.all(phones.map(async (p) => {
      await sleep(Math.random() * SPREAD)
      const t = performance.now()
      lastSent.push(t)
      const r = await emit(p.s, 'room:action', { type: 'player:answer', payload: { questionId: quest.questions[q].id, option: 'ABCD'[Math.floor(Math.random() * 4)] } })
      if (!r.ok) lost.push(r.error)
      ackMs.push(performance.now() - t)
    }))
    await seen(`question_results:${q}`)
    await next()
    if (q < quest.questions.length - 1) { await seen(`question_leaderboard:${q}`); await next() }
  }
  await seen(`finished:${quest.questions.length - 1}`)
  stats('Resposta aceite pelo PC', ackMs)
  stats('Atraso entre ecrãs numa mudança', spreadMs)
  console.log(`${'Respostas perdidas'.padEnd(34)} ${lost.length} de ${ackMs.length}${lost.length ? ` (${lost[0]})` : ''}`)
  console.log(`${'Dados recebidos por telemóvel'.padEnd(34)} ${Math.round(bytes / 1024)} KB`)
  if (cuts.length) console.log(`${'Ligações cortadas'.padEnd(34)} ${cuts.length} (${cuts[0]})`)
  const saved = await emit(ctrl, 'room:action', { type: 'host:saveRewards' })
  const got = await waitFor(async () => (await fetch(`${HUB}/test/results`).then((r) => r.json())).find((x) => x.lote.local_session_id === room.roomId), 'envio ao hub')
  console.log(`${'Lote enviado ao hub'.padEnd(34)} ${got.lote.actions.length} respostas, ${Math.round(got.bytes / 1024)} KB comprimido`)
  ending = true
  await api('POST', `/rooms/${room.roomId}/close`)
  process.exit(saved.ok && !lost.length && got.lote.actions.length === N * quest.questions.length ? 0 : 1)
})().catch((e) => { console.error('ERRO', e.message, `· ligações cortadas: ${cuts.length} ${cuts[0] ?? ''}`); process.exit(1) })
