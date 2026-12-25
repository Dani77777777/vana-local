// Teste de ponta a ponta do VanaDuelo, contra a app.
//   fase A: 2 telemóveis (um é o do anfitrião): o que cada um recebe, queda e regresso, jogo até ao fim, desforra;
//           depois 8 telemóveis e, a meio de uma prova, o próprio teste fecha a app à força (só no Windows)
//   (volta a abrir a app entre A e B; no emulador, VANA_TEST_KILL diz como a fechar — ver android/README.md)
//   fase B: retoma os 8, um não volta (sai ao fim de 60 s) e o jogo acaba
// Uso: arranca a app com VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890 e VANA_USER_DATA=<pasta de teste>
//      node scripts/e2e-vanaduelo.cjs . A   |   node scripts/e2e-vanaduelo.cjs . B
const path = require('path')
const fs = require('fs')
const { execSync } = require('child_process')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const phase = process.argv[3]
const { io } = createRequire(path.join(project, 'package.json'))('socket.io-client')
const BASE = process.env.VANA_TEST_BASE || 'http://127.0.0.1:47800'
const SECRET = process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890'
const H = { 'content-type': 'application/json', 'x-vana-host': SECRET }
const SAVED = path.join(project, 'node_modules', '.e2e-vanaduelo.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const post = async (m, p, b, headers = H) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
const api = async (m, p, b) => { const r = await post(m, p, b); if (r.status !== 200) throw new Error(p + ': ' + r.body.error); return r.body }
let bad = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) bad++ }
const connect = (auth) => new Promise((res, rej) => { const s = io(BASE, { auth, transports: ['websocket'], reconnection: false, forceNew: true }); s.last = null; s.on('room:state', (m) => { s.last = m; const p = m.view.prova; if (p && p.tipo === 'pegadas' && p.pergunta.caminho) s.caminho = p.pergunta.caminho }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const emit = (s, ev, p) => new Promise((res) => s.timeout(4000).emit(ev, p, (e, r) => res(e ? { ok: false, error: String(e) } : r)))
const waitFor = async (fn, what, ms = 40000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(20) } throw new Error('tempo esgotado: ' + what) }
const state = (s, pred, what, ms) => waitFor(() => (s.last && pred(s.last.view) ? s.last.view : null), what, ms)

// O que uma pessoa sabe: o morse, a ordem dos nós, a ordem da Bíblia e as direções.
const src = (f) => fs.readFileSync(path.join(project, 'src', f), 'utf8')
const MORSE = Object.fromEntries([...src('games/vana-duelo/perguntas.ts').matchAll(/([A-Z]): '([·−]+)'/g)].map((m) => [m[2], m[1]]))
const SIGLAS = [...src('games/vana-duelo/perguntas.ts').matchAll(/sigla: '([A-Z]+)'/g)].map((m) => m[1])
const PASSOS = [...src('games/vana-duelo/nos.ts').matchAll(/^ {6}'(.+)',$/gm)].map((m) => m[1])
const LIVROS = [...src('shared/utils/bible-books.ts').matchAll(/\bid: \d+,\s*name: '([^']+)'/g)].map((m) => m[1])
if (SIGLAS.length !== 16 || PASSOS.length !== 20 || LIVROS.length !== 66) throw new Error('não li o conteúdo das provas')
const porOrdem = (itens, lista) => itens.map((_, i) => i).sort((a, b) => lista.indexOf(itens[a]) - lista.indexOf(itens[b]))
const resolver = (s) => {
  const { tipo, pergunta: q } = s.last.view.prova
  if (tipo === 'bussola') return SIGLAS.indexOf(q.sigla) * 22.5
  if (tipo === 'morse') return q.opcoes.indexOf(q.letras.map((l) => MORSE[l]).join(''))
  if (tipo === 'nos') return porOrdem(q.passos, PASSOS)
  if (tipo === 'livros') return porOrdem(q.livros, LIVROS)
  return s.caminho
}
const errada = (s) => { const v = resolver(s); return s.last.view.prova.tipo === 'bussola' ? (v + 90) % 360 : s.last.view.prova.tipo === 'morse' ? (v + 1) % 4 : [...v].reverse() }
const answer = async (s, valor) => { const r = await emit(s, 'room:action', { type: 'player:answer', payload: { prova: s.last.view.prova.n, valor } }); return r.ok ? r.reply.certa : r.error }
const aberta = (v) => v.fase && v.fase.tipo === 'prova' && !v.fase.aVista && v.prova && !v.prova.acabou
/** Espera pela próxima prova (ou pelo fim do jogo). */
const proxima = async (s, n) => { const v = await state(s, (x) => x.session.status === 'finished' || (aberta(x) && x.prova.n >= n), `prova ${n}`); return v.session.status !== 'finished' }
const enter = async (pin, name) => { const s = await connect({ role: 'player', pin }); const r = await emit(s, 'play:join', { name }); if (!r.ok) throw new Error(r.error); s.me = { participantId: r.reply.participantId, playerKey: r.reply.playerKey }; await state(s, (v) => v.me, 'lugar na sala'); return s }

async function A() {
  for (const r of (await api('GET', '/status')).rooms) await api('POST', `/rooms/${r.roomId}/close`)
  // Sem isto a app perguntaria ao hub verdadeiro se o VanaDuelo dá pontos (só conta numa pasta de dados nova).
  await api('POST', '/duel/name', { name: 'Teste', site: process.env.VANA_TEST_HUB || 'http://127.0.0.1:4798' })
  console.log('2 telemóveis, sem projetor')
  check((await post('POST', '/rooms', { gameId: 'vana-duelo', mode: 'official' })).status !== 200 && (await post('POST', '/rooms', { gameId: 'vana-duelo', mode: 'event' })).status !== 200 && (await post('POST', '/rooms', { gameId: 'vana-duelo', mode: 'community' })).status !== 200, 'só existe no modo dele: nem Oficial, nem Evento, nem Comunidade')
  check((await post('POST', '/rooms', { gameId: 'vana-camp', mode: 'duel' })).status !== 200 && (await post('POST', '/rooms', { gameId: 'vana-words', mode: 'duel' })).status !== 200, 'e os outros jogos não o podem usar')
  let room = await api('POST', '/rooms', { gameId: 'vana-duelo', mode: 'duel' })
  const host = (type, payload) => post('POST', `/rooms/${room.roomId}/action`, { type, payload })
  const ana = await enter(room.pin, 'Ana')
  check((await host('host:start')).status !== 200, 'com um jogador não começa')
  let bruno = await enter(room.pin, 'Bruno')
  check((await post('POST', `/rooms/${room.roomId}/action`, { type: 'host:start' }, { 'content-type': 'application/json' })).status !== 200, 'a rota do anfitrião exige a chave da app')
  check((await host('player:answer')).status !== 200 && (await host('system:leave')).status !== 200, 'a rota do anfitrião só aceita ordens de anfitrião')
  check(!(await emit(bruno, 'room:action', { type: 'host:start' })).ok, 'um jogador não consegue começar o jogo')
  await host('host:start')

  const tipos = []
  let leaks = 0
  let fora = null
  let bloqueio = null
  for (let n = 1; await proxima(ana, n); n++) {
    await state(bruno, (v) => aberta(v) && v.prova.n === n, 'a mesma prova nos dois')
    const p = ana.last.view.prova
    tipos.push(p.tipo)
    if (JSON.stringify(p.pergunta) !== JSON.stringify(bruno.last.view.prova.pergunta)) leaks++
    if (p.solucao !== null || /"semente"|"certa"|player_key|playerKey/.test(JSON.stringify(ana.last)) || (p.tipo === 'pegadas' && p.pergunta.caminho)) leaks++
    if (p.tipo === 'morse' || bloqueio === null) {
      const r = await answer(bruno, errada(bruno))
      const outra = await answer(bruno, resolver(bruno))
      if (p.tipo === 'morse') fora = r === false && /fora/.test(outra)
      else bloqueio = r === false && /Espera/.test(outra)
    }
    if (n === 1) {
      // O primeiro toque: aceita-se em silêncio e não muda o que os outros veem.
      const antes = JSON.stringify(ana.last.view.prova)
      const r = await emit(ana, 'room:action', { type: 'player:touch', payload: { prova: n } })
      check(r.ok && (await emit(ana, 'room:action', { type: 'player:touch', payload: { prova: 99 } })).ok && JSON.stringify(ana.last.view.prova) === antes && !/mexeram/.test(JSON.stringify(bruno.last)), 'o primeiro toque fica só com o servidor')
    }
    if (n === 2) {
      // O Bruno perde a rede no fim da prova e volta.
      await answer(ana, resolver(ana))
      bruno.close()
      await state(ana, (v) => v.fase && v.fase.tipo === 'espera', 'espera por quem caiu')
      check(!ana.last.view.jogadores.find((j) => j.nome === 'Bruno').ligado, 'sem adversário ligado, a prova seguinte espera')
      bruno = Object.assign(await connect({ role: 'player', pin: room.pin, ...bruno.me }), { me: bruno.me })
      await state(ana, (v) => v.fase && v.fase.tipo === 'contagem', 'continua')
      check((await state(bruno, (v) => v.me, 'o estado de quem voltou')).me.nome === 'Bruno', 'quem volta fica no mesmo lugar e o jogo continua')
    } else if ((await answer(ana, resolver(ana))) !== true) throw new Error('resposta certa recusada em ' + p.tipo)
  }
  const fim = ana.last.view
  check(fim.resultado.motivo === 'pontos' && fim.resultado.vencedor === fim.me.id && fim.jogadores[0].pontos === 5, 'jogo até ao fim: a Ana chega aos 5 pontos')
  check(leaks === 0, 'a mesma prova nos dois telemóveis, sem a resposta')
  check(new Set(tipos).size === 5 && !tipos.some((t, i) => t === tipos[i - 1]), `as 5 provas saíram, sem repetir seguidas (${tipos.join(', ')})`)
  check(fora === true, 'no morse, quem erra fica fora')
  check(bloqueio === true, 'nas outras provas, um erro bloqueia 2 segundos')
  await emit(ana, 'room:action', { type: 'player:rematch' })
  check(ana.last.view.session.status === 'finished', 'a desforra espera pelos dois')
  await emit(bruno, 'room:action', { type: 'player:rematch' })
  await state(ana, (v) => v.session.status === 'playing' && v.jogoN === 2 && v.jogadores.every((j) => j.pontos === 0), 'desforra')
  check(true, 'desforra com os mesmos jogadores, a partir do zero')
  await host('host:end')
  await state(ana, (v) => v.session.status === 'finished' && v.resultado.motivo === 'anulado' && v.terminado, 'terminar')
  check(true, 'terminar a meio anula o jogo')
  await api('POST', `/rooms/${room.roomId}/close`)
  ;[ana, bruno].forEach((s) => s.close())

  console.log('8 telemóveis, comando e projetor')
  room = await api('POST', '/rooms', { gameId: 'vana-duelo', mode: 'duel' })
  const pres = await connect({ role: 'presentation', hostSecret: SECRET, roomId: room.roomId })
  const ctrl = await connect({ role: 'control', roomId: room.roomId, token: room.controlToken })
  const phones = []
  for (let i = 1; i <= 8; i++) phones.push(await enter(room.pin, `Jogador ${i}`))
  const extra = await connect({ role: 'player', pin: room.pin })
  check(/cheia/.test((await emit(extra, 'play:join', { name: 'Nono' })).error || ''), 'o 9.º não entra')
  extra.close()
  await emit(ctrl, 'room:action', { type: 'host:start' })
  await proxima(phones[0], 1)
  await Promise.all(phones.map((s) => state(s, (v) => aberta(v), 'prova nos 8')))
  await answer(phones[4], resolver(phones[4]))
  await state(pres, (v) => v.prova && v.prova.acertaram.length === 1, 'o 1.º no projetor')
  check(pres.last.view.prova.solucao === null && !/"semente"|"certa"/.test(JSON.stringify(pres.last) + JSON.stringify(ctrl.last)), 'o projetor mostra quem acertou, sem a resposta')
  await answer(phones[6], resolver(phones[6]))
  const v = await state(pres, (x) => x.fase && x.fase.tipo === 'resultado', 'resultado')
  check(v.jogadores[4].pontos === 2 && v.jogadores[6].pontos === 1 && v.prova.solucao !== null, 'com 8: 2 pontos para o 1.º, 1 para o 2.º, e a resposta aparece no fim')
  // Fica a meio da 2.ª prova, já com uma resposta dada.
  await proxima(phones[0], 2)
  await state(phones[1], (x) => aberta(x) && x.prova.n === 2, 'prova 2')
  await answer(phones[1], resolver(phones[1]))
  fs.writeFileSync(SAVED, JSON.stringify({ roomId: room.roomId, pin: room.pin, me: phones.map((s) => s.me) }))
  // Tem de ser já: ao fim de uns segundos a prova acabava sozinha.
  if (process.env.VANA_TEST_KILL) execSync(process.env.VANA_TEST_KILL)
  else {
    const linha = execSync('netstat -ano -p tcp').toString().split('\n').find((l) => /:47800\s.*LISTENING/.test(l))
    execSync(`taskkill /F /T /PID ${linha.trim().split(/\s+/).pop()}`)
  }
  console.log('  → app fechada à força a meio da prova 2: volta a abri-la e corre a fase B')
}

async function B() {
  console.log('Retomar depois de a app fechar à força')
  const saved = JSON.parse(fs.readFileSync(SAVED, 'utf8'))
  const st = await api('GET', '/status')
  check(st.recoverable.some((r) => r.roomId === saved.roomId && !r.finished), 'a sala aparece para retomar')
  await api('POST', `/rooms/${saved.roomId}/resume`)
  const phones = []
  for (const me of saved.me.slice(0, 7)) phones.push(await connect({ role: 'player', pin: saved.pin, ...me }))
  await state(phones[0], (v) => v.jogadores.filter((j) => j.ligado).length === 7, '7 de volta')
  const v = phones[0].last.view
  check(v.fase.tipo === 'espera' && v.jogadores[4].pontos === 2 && v.jogadores[6].pontos === 1, 'os pontos ficaram, e espera por quem falta')
  check(v.jogadores[1].pontos === 0, 'a prova interrompida não conta')
  await state(phones[0], (x) => x.jogadores[7].saiu && x.fase.tipo === 'contagem', 'saída aos 60 s', 70000)
  check(true, 'quem não volta em 60 segundos sai, e o jogo continua')
  for (let n = 3; await proxima(phones[4], n); n++) {
    await state(phones[0], (x) => aberta(x) && x.prova.n === n, 'prova')
    await answer(phones[4], resolver(phones[4]))
    await answer(phones[0], resolver(phones[0]))
  }
  const fim = phones[4].last.view
  check(fim.resultado.motivo === 'pontos' && fim.resultado.vencedor === fim.me.id, 'o jogo acaba com vencedor')
  await api('POST', `/rooms/${saved.roomId}/close`)
}

;(phase === 'B' ? B : A)().then(() => { console.log(bad ? `\nFALHOU: ${bad}` : '\nTUDO OK'); process.exit(bad ? 1 : 0) }, (e) => { console.error('ERRO', e); process.exit(2) })
