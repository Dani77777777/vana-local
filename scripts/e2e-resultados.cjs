// Teste de ponta a ponta da fila de resultados (fase 3), contra a app e o site falso.
//   fase A: ativa, joga um jogo oficial com o site "em baixo" → fica na fila
//   (o teste fecha a app à força e volta a abri-la entre A e B)
//   fase B: o site volta → a app envia sozinha ao arrancar; reenviar não duplica;
//           app antiga (426) e lote rejeitado
// Uso: node scripts/e2e-resultados.cjs . A   |   node scripts/e2e-resultados.cjs . B
const path = require('path')
const fs = require('fs')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const phase = process.argv[3]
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
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(150) } throw new Error('timeout') }
const waitState = (s, pred, ms) => waitFor(() => (s.last && pred(s.last.view) ? s.last : null), ms)

/** Joga um VanaQuest oficial de 2 perguntas (Ana membro, Visita convidada sem decidir) e guarda os prémios. */
async function playOfficialGame() {
  await api('POST', '/official/unlock', { pin: '4821' })
  const room = await api('POST', '/rooms', { gameId: 'vana-quest', mode: 'official', contentId: 'oquest-1' })
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const ana = await connect({ role: 'player', pin: room.pin })
  const visita = await connect({ role: 'player', pin: room.pin })
  await emit(ana, 'play:join', { userId: 'm1' })
  await emit(visita, 'play:join', { name: 'Visita' })
  await waitState(ctrl, (v) => v.participants.length === 2)
  await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'waiting', index: -1 } })
  for (let q = 0; q < 2; q++) {
    const a = await waitState(ctrl, (v) => v.session.status === 'question_active' && v.session.current_question_index === q, 25000)
    const qq = a.view.questions[q]
    await emit(ana, 'room:action', { type: 'player:answer', payload: { questionId: qq.id, option: qq.correct_option } })
    await emit(visita, 'room:action', { type: 'player:answer', payload: { questionId: qq.id, option: qq.correct_option } })
    await waitState(ctrl, (v) => v.session.status === 'question_results')
    await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'question_results', index: q } })
    if (q === 0) { await waitState(ctrl, (v) => v.session.status === 'question_leaderboard'); await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'question_leaderboard', index: 0 } }) }
  }
  await waitState(ctrl, (v) => v.session.status === 'finished')
  const r = await emit(ctrl, 'room:action', { type: 'host:saveRewards' })
  await sleep(500)
  await api('POST', `/rooms/${room.roomId}/close`)
  for (const s of [ctrl, ana, visita]) s.close()
  return { ok: r.ok, roomId: room.roomId }
}

;(async () => {
  if (phase === 'A') {
    const st0 = await api('GET', '/official')
    if (st0.status !== 'none') await api('POST', '/official/terminate')
    let st = await api('POST', '/official/activate', { site: SITE, deviceName: 'PC resultados' })
    await site(`/test/approve?codigo=${st.pending.codigo}`)
    await waitFor(async () => (await api('GET', '/official')).status === 'needs-pin')
    await api('POST', '/official/pin', { pin: '4821' })

    await site('/test/results-mode?mode=down')
    const g = await playOfficialGame()
    check(g.ok, '"Guardar prémios" no jogo oficial')
    st = await waitFor(async () => { const s = await api('GET', '/official'); return s.results.pending === 1 && !s.results.sending ? s : null })
    check(st.results.pending === 1 && !!st.results.lastError, 'sem ligação ao site: o jogo fica na fila ("1 jogo por enviar")')
    fs.writeFileSync(path.join(__dirname, '..', 'node_modules', '.e2e-resultados.json'), JSON.stringify({ roomId: g.roomId }))
    console.log(fails ? `\nFALHOU: ${fails}` : '\nFASE A OK')
    process.exit(fails ? 1 : 0)
  }

  // Fase B: a app foi fechada à força e reaberta com o site já a funcionar.
  const { roomId } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node_modules', '.e2e-resultados.json'), 'utf8'))
  const st = await waitFor(async () => { const s = await api('GET', '/official'); return s.results.pending === 0 ? s : null }, 30000)
  check(st.results.pending === 0, 'depois de fechar e reabrir a app, o jogo continuava na fila e foi enviado sozinho')
  let got = await site('/test/results', 'GET')
  const lote = got.find((x) => x.lote.local_session_id === roomId)
  check(!!lote && lote.count === 1, 'o site recebeu o lote uma vez')
  fs.writeFileSync(path.join(__dirname, '..', 'node_modules', '.e2e-lote.json'), JSON.stringify(lote.lote))
  check(lote.lote.participants.some((p) => p.user_id === 'm1') && lote.lote.participants.some((p) => p.guest_name === 'Visita' && !p.rewards_recipient_id),
    'o lote traz o membro e o convidado sem decisão')
  check(lote.lote.actions.length === 4 && lote.lote.actions.every((a) => typeof a.elapsed_ms === 'number'), 'o lote traz todas as respostas com o tempo')
  check(!JSON.stringify(lote.lote).includes('total_points'), 'o lote não manda totais (o site recalcula)')
  await api('POST', '/official/send-results')
  got = await site('/test/results', 'GET')
  check(got.find((x) => x.lote.local_session_id === roomId).count === 1, '"Enviar agora" com a fila vazia não reenvia nada')

  await site('/test/results-mode?mode=old')
  await playOfficialGame()
  let s2 = await waitFor(async () => { const s = await api('GET', '/official'); return s.results.needsUpdate ? s : null })
  check(s2.results.pending === 1 && s2.results.needsUpdate, 'site pede versão mais nova: não envia, avisa e mantém a fila')

  await site('/test/results-mode?mode=reject')
  s2 = await api('POST', '/official/send-results')
  check(s2.results.pending === 0 && s2.results.rejected.length === 1 && /não é membro/.test(s2.results.rejected[0].reason), 'lote rejeitado fica visível com o motivo')
  s2 = await api('POST', `/official/results/${s2.results.rejected[0].id}/dismiss`)
  check(s2.results.rejected.length === 0, 'ocultar o rejeitado')
  await site('/test/results-mode?mode=ok')

  console.log(fails ? `\nFALHOU: ${fails}` : '\nFASE B OK')
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
