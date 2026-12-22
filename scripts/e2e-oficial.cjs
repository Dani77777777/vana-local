// Teste de ponta a ponta do modo Oficial contra a app a correr e o site falso.
// 1) node scripts/fake-club-site.cjs
// 2) arranca a app com VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890 e VANA_USER_DATA=<pasta de teste nova>
// 3) node scripts/e2e-oficial.cjs .
const path = require('path')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const { io } = createRequire(path.join(project, 'package.json'))('socket.io-client')
const BASE = 'http://127.0.0.1:47800'
const SITE = 'http://127.0.0.1:4799'
const H = { 'content-type': 'application/json', 'x-vana-host': process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const raw = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() } }
const api = async (m, p, b) => { const r = await raw(m, p, b); if (r.status !== 200) throw new Error(p + ': ' + r.body.error); return r.body }
const site = (p) => fetch(SITE + p, { method: 'POST' }).then((r) => r.json())
let fails = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++ }
const connect = (auth) => new Promise((res, rej) => { const s = io(BASE, { auth, transports: ['websocket'], reconnection: false }); s.last = null; s.removed = null; s.on('room:state', (m) => { s.last = m }); s.on('room:removed', (r) => { s.removed = r }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const emit = (s, ev, p) => new Promise((res) => s.timeout(4000).emit(ev, p, (e, r) => res(e ? { ok: false, error: String(e) } : r)))
const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100) } throw new Error('timeout') }
const waitState = (s, pred, ms) => waitFor(() => s.last && pred(s.last.view) ? s.last : null, ms)

;(async () => {
  let st = await api('GET', '/official')
  check(st.status === 'none', 'começa sem ativação')
  check((await raw('POST', '/rooms', { gameId: 'vana-quest', mode: 'official', contentId: 'oquest-1' })).status === 400, 'sem ativação não há salas oficiais')

  st = await api('POST', '/official/activate', { site: SITE, deviceName: 'PC de teste' })
  check(st.status === 'pending' && /^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(st.pending.codigo), `código de ativação ${st.pending.codigo}`)
  await site(`/test/approve?codigo=${st.pending.codigo}`)
  st = await waitFor(async () => { const s = await api('GET', '/official'); return s.status === 'needs-pin' ? s : null })
  check(st.clube.nome === 'Clube de Teste' && !!st.expiraEm, 'o coordenador confirma e a app descarrega o pacote assinado')
  check((await raw('POST', '/official/pin', { pin: '12' })).status === 400, 'PIN curto é recusado')
  st = await api('POST', '/official/pin', { pin: '4821' })
  check(st.status === 'active' && st.unlocked, 'PIN escolhido: modo Oficial pronto')

  await api('POST', '/official/lock')
  check((await raw('GET', '/official/quests')).status === 400, 'sem PIN não se veem as quests oficiais (têm as respostas)')
  check((await raw('POST', '/rooms', { gameId: 'vana-quest', mode: 'official', contentId: 'oquest-1' })).status === 400, 'sem PIN não se começa um jogo oficial')
  check((await api('POST', '/official/unlock', { pin: '0000' })).ok === false, 'PIN errado não desbloqueia')
  check((await api('POST', '/official/unlock', { pin: '4821' })).ok === true, 'PIN certo desbloqueia')
  const quests = await api('GET', '/official/quests')
  check(quests.length === 1 && quests[0].questions.length === 2, 'quests oficiais visíveis com o PIN')

  const room = await api('POST', '/rooms', { gameId: 'vana-quest', mode: 'official', contentId: 'oquest-1' })
  check(room.mode === 'official', `sala oficial aberta (PIN ${room.pin})`)
  const img = await fetch(`${BASE}/api/play/avatar/m1`)
  check(img.status === 200 && img.headers.get('content-type').startsWith('image/'), 'foto do membro servida pelo servidor local')
  check((await fetch(`${BASE}/api/play/club-logo`)).status === 200, 'logo do clube servido')

  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const phone1 = await connect({ role: 'player', pin: room.pin })
  const v1 = (await waitState(phone1, (v) => !!v.members)).view
  check(v1.members.length === 4 && !JSON.stringify(v1).includes('data:image'), '"Quem és tu?": 4 membros, fotos por URL (não dentro do estado)')
  let r = await emit(phone1, 'play:join', { userId: 'm1' })
  check(r.ok, 'a Ana escolhe o nome dela')
  const anaId = r.reply.participantId
  const phone2 = await connect({ role: 'player', pin: room.pin })
  await waitState(phone2, (v) => !!v.members)
  check(phone2.last.view.members.find((m) => m.id === 'm1').taken, 'a Ana aparece a cinzento noutro telemóvel')
  r = await emit(phone2, 'play:join', { userId: 'm1' })
  check(!r.ok, 'outro telemóvel não pode ser a Ana')
  r = await emit(ctrl, 'room:action', { type: 'host:releaseMember', payload: { participantId: anaId } })
  await sleep(300)
  check(r.ok && phone1.removed, 'o anfitrião liberta a Ana; o telemóvel antigo é avisado')
  const phone2b = await connect({ role: 'player', pin: room.pin })
  r = await emit(phone2b, 'play:join', { userId: 'm1' })
  check(r.ok && r.reply.participantId === anaId, 'a Ana entra no telemóvel novo, no mesmo lugar')
  const guest = await connect({ role: 'player', pin: room.pin })
  r = await emit(guest, 'play:join', { name: 'Visita' })
  check(r.ok, 'convidado entra com o nome')
  await waitState(ctrl, (v) => v.participants.length === 2)

  // jogo rápido: a Ana acerta, a visita erra
  await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'waiting', index: -1 } })
  for (let q = 0; q < 2; q++) {
    const a = await waitState(ctrl, (v) => v.session.status === 'question_active' && v.session.current_question_index === q, 20000)
    const qq = a.view.questions[q]
    await emit(phone2b, 'room:action', { type: 'player:answer', payload: { questionId: qq.id, option: qq.correct_option } })
    await emit(guest, 'room:action', { type: 'player:answer', payload: { questionId: qq.id, option: qq.correct_option === 'A' ? 'B' : 'A' } })
    await waitState(ctrl, (v) => v.session.status === 'question_results')
    await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'question_results', index: q } })
    if (q === 0) { await waitState(ctrl, (v) => v.session.status === 'question_leaderboard'); await emit(ctrl, 'room:action', { type: 'host:next', payload: { status: 'question_leaderboard', index: 0 } }) }
  }
  await waitState(ctrl, (v) => v.session.status === 'finished')
  await waitState(guest, (v) => v.session.status === 'finished' && !!v.members)
  check(true, 'no fim, o convidado recebe a lista para doar')
  r = await emit(guest, 'room:action', { type: 'player:setRecipient', payload: { recipientId: 'm2' } })
  check(r.ok, 'o convidado doa os pontos ao Rui')
  r = await emit(ctrl, 'room:action', { type: 'host:saveRewards' })
  check(r.ok, '"Guardar prémios" no modo Oficial')
  const fin = ctrl.last.view
  check(fin.participants.find((p) => p.user_id === 'm1').total_points > 0 && !!fin.rewards_saved_at, 'pontos da Ana guardados')
  check((await raw('POST', '/official/terminate')).status === 400, 'não se termina a ativação com uma sala oficial aberta')
  await api('POST', `/rooms/${room.roomId}/close`)

  // pacote alterado no caminho: não é usado
  await site('/test/tamper?on=1')
  st = await api('POST', '/official/sync')
  check(st.status === 'active' && /assinatura/.test(st.lastError || ''), 'pacote alterado é recusado (fica o anterior)')
  await site('/test/tamper?on=0')

  // revogação no site
  await site('/test/revoke')
  st = await api('POST', '/official/sync')
  check(st.status === 'revoked', 'PC revogado no site: modo Oficial bloqueado')
  check((await raw('GET', '/official/quests')).status === 400, 'revogado: o conteúdo oficial foi apagado')
  st = await api('POST', '/official/terminate')
  check(st.status === 'none', 'terminar ativação limpa tudo')

  console.log(fails ? `\nFALHOU: ${fails}` : '\nTUDO OK')
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
