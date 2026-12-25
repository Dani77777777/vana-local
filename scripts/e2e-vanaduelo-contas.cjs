// Teste de ponta a ponta das contas e dos pontos do VanaDuelo, contra a app e o hub falso (4798).
//   fase A: liga duas contas de clubes diferentes (e mais duas), PIN errado, joga sem net → fica na fila;
//           a meio da desforra o próprio teste fecha a app à força
//   (volta a abrir a app entre A e B)
//   fase B: nada se perdeu; acaba a desforra; o hub regista os jogos mas a resposta perde-se → repete → não duplica;
//           conta desligada no hub, remover sem net e aparelho bloqueado
// Uso: node scripts/fake-hub.cjs, e a app numa pasta de dados nova (ver o README)
//      node scripts/e2e-vanaduelo-contas.cjs . A   |   node scripts/e2e-vanaduelo-contas.cjs . B
const path = require('path')
const fs = require('fs')
const { execSync } = require('child_process')
const { createRequire } = require('module')
const project = path.resolve(process.argv[2] || '.')
const phase = process.argv[3]
const { io } = createRequire(path.join(project, 'package.json'))('socket.io-client')
const BASE = process.env.VANA_TEST_BASE || 'http://127.0.0.1:47800'
const HUB = process.env.VANA_TEST_HUB || 'http://127.0.0.1:4798'
const H = { 'content-type': 'application/json', 'x-vana-host': process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890' }
const SAVED = path.join(project, 'node_modules', '.e2e-vanaduelo-contas.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); if (r.status !== 200) throw new Error(p + ': ' + j.error); return j }
const hub = (p, m = 'POST') => fetch(HUB + p, { method: m }).then((r) => r.json())
let bad = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) bad++ }
const connect = (auth) => new Promise((res, rej) => { const s = io(BASE, { auth, transports: ['websocket'], reconnection: false, forceNew: true }); s.last = null; s.todas = ''; s.on('room:state', (m) => { s.last = m; s.todas += JSON.stringify(m); const p = m.view.prova; if (p && p.tipo === 'pegadas' && p.pergunta.caminho) s.caminho = p.pergunta.caminho }); s.once('connect', () => res(s)); s.once('connect_error', rej) })
const emit = (s, ev, p) => new Promise((res) => s.timeout(15000).emit(ev, p, (e, r) => res(e ? { ok: false, error: String(e) } : r)))
const conta = async (s, op, extra) => emit(s, 'duel:account', { op, ...extra })
const waitFor = async (fn, what, ms = 40000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(30) } throw new Error('tempo esgotado: ' + what) }
const state = (s, pred, what, ms) => waitFor(() => (s.last && pred(s.last.view) ? s.last.view : null), what, ms)
const duel = async () => (await api('GET', '/status')).duel

// O que uma pessoa sabe (igual ao e2e-vanaduelo.cjs).
const src = (f) => fs.readFileSync(path.join(project, 'src', f), 'utf8')
const MORSE = Object.fromEntries([...src('games/vana-duelo/perguntas.ts').matchAll(/([A-Z]): '([·−]+)'/g)].map((m) => [m[2], m[1]]))
const SIGLAS = [...src('games/vana-duelo/perguntas.ts').matchAll(/sigla: '([A-Z]+)'/g)].map((m) => m[1])
const PASSOS = [...src('games/vana-duelo/nos.ts').matchAll(/^ {6}'(.+)',$/gm)].map((m) => m[1])
const LIVROS = [...src('shared/utils/bible-books.ts').matchAll(/\bid: \d+,\s*name: '([^']+)'/g)].map((m) => m[1])
const porOrdem = (itens, lista) => itens.map((_, i) => i).sort((a, b) => lista.indexOf(itens[a]) - lista.indexOf(itens[b]))
const resolver = (s) => {
  const { tipo, pergunta: q } = s.last.view.prova
  if (tipo === 'bussola') return SIGLAS.indexOf(q.sigla) * 22.5
  if (tipo === 'morse') return q.opcoes.indexOf(q.letras.map((l) => MORSE[l]).join(''))
  if (tipo === 'nos') return porOrdem(q.passos, PASSOS)
  if (tipo === 'livros') return porOrdem(q.livros, LIVROS)
  return s.caminho
}
const aberta = (v) => v.fase && v.fase.tipo === 'prova' && !v.fase.aVista && v.prova && !v.prova.acabou
/** Uma prova: `perde` toca primeiro, `ganha` acerta. Devolve o número dela; false = o jogo acabou. */
async function prova(ganha, perde, n) {
  const v = await state(ganha, (x) => x.session.status === 'finished' || (aberta(x) && x.prova.n >= n), `prova ${n}`)
  if (v.session.status === 'finished') return false
  await state(perde, (x) => aberta(x) && x.prova.n === v.prova.n, 'a mesma prova')
  await emit(perde, 'room:action', { type: 'player:touch', payload: { prova: v.prova.n } })
  const r = await emit(ganha, 'room:action', { type: 'player:answer', payload: { prova: v.prova.n, valor: resolver(ganha) } })
  if (!r.ok || !r.reply.certa) throw new Error(`resposta certa recusada: ${v.prova.tipo} ${v.prova.n} ${r.error || JSON.stringify(r.reply)}`)
  return v.prova.n
}
// O número pode saltar: a prova interrompida por um fecho à força fica anulada no registo.
async function jogar(ganha, perde, n = 1) { for (let feita; (feita = await prova(ganha, perde, n)); n = feita + 1); await state(perde, (v) => v.session.status === 'finished', 'fim') }

/** Como no telemóvel: pede o código, o hub confirma, escolhe o PIN. */
async function ligar(s, membro, pin, nome) {
  const l = await conta(s, 'link')
  if (!l.ok) throw new Error(l.error)
  const st = await conta(s, 'link-status', { pedido: l.reply.pedido })
  if (st.reply.estado !== 'espera') throw new Error('devia estar à espera')
  await hub(`/test/duel-approve?codigo=${st.reply.codigo}&membro=${membro}`)
  const feito = await waitFor(async () => { const r = await conta(s, 'link-status', { pedido: l.reply.pedido }); return r.reply && r.reply.estado === 'ligada' ? r.reply : (await sleep(400), null) }, 'conta ligada', 15000)
  const p = await conta(s, 'pin', { pedido: l.reply.pedido, pin, nome })
  if (!p.ok) throw new Error(p.error)
  return { ...feito.conta, precisaNome: feito.precisaNome }
}
const entrar = async (s, quem) => { const r = await emit(s, 'play:join', quem); if (r.ok) { s.me = { participantId: r.reply.participantId, playerKey: r.reply.playerKey }; await state(s, (v) => v.me, 'lugar') } return r }

async function A() {
  for (const r of (await api('GET', '/status')).rooms) await api('POST', `/rooms/${r.roomId}/close`)
  await hub('/test/results-mode?mode=ok')
  await api('POST', '/duel/name', { name: 'PC da sala', site: HUB })
  const room = await api('POST', '/rooms', { gameId: 'vana-duelo', mode: 'duel' })
  await waitFor(async () => (await duel()).config, 'valores do hub')
  const [lara, afonso, outra, rui, ze] = await Promise.all([0, 1, 2, 3, 4].map(() => connect({ role: 'player', pin: room.pin })))

  console.log('Ligar contas')
  const recusado = await conta(ze, 'link')
  await hub(`/test/duel-reject?codigo=${(await conta(ze, 'link-status', { pedido: recusado.reply.pedido })).reply.codigo}`)
  await sleep(2600)
  check(/recusado/.test((await conta(ze, 'link-status', { pedido: recusado.reply.pedido })).reply.erro), 'um pedido recusado no hub diz porquê')
  const [cl, ca, co, cr] = await Promise.all([ligar(lara, 0, '1357'), ligar(afonso, 1, '2468'), ligar(outra, 2, '1111'), ligar(rui, 3, '2222', 'Rui P.')])
  check(cl.nucleo !== ca.nucleo && cr.precisaNome, 'quatro telemóveis ao mesmo tempo; o hub não sabia o nome de um deles')
  const lista = (await conta(ze, 'list')).reply
  check(lista.aparelho === 'PC da sala' && lista.contas.length === 4 && lista.contas.every((c) => c.temPin && c.nucleo) && !/scrypt|motivo|private/.test(JSON.stringify(lista)), 'a lista mostra nome, classe e núcleo, e mais nada')

  console.log('Entrar na sala')
  check(/PIN errado/.test((await entrar(lara, { conta: cl.id, codigoPin: '0000' })).error), 'PIN errado não entra')
  check((await entrar(lara, { conta: cl.id, codigoPin: '1357' })).ok, 'com o PIN certo entra')
  check(/já está nesta sala/.test((await entrar(ze, { conta: cl.id, codigoPin: '1357' })).error), 'cada conta só está uma vez na sala')
  check(!lara.last.view.vale && /mais uma conta/.test(lara.last.view.proximo.texto), 'com uma conta é a brincar, e a sala diz porquê')
  check((await entrar(ze, { name: 'Zé' })).ok && !ze.last.view.vale && ze.last.view.convite, 'quem não tem conta entra na mesma e vê o convite')
  await entrar(afonso, { conta: ca.id, codigoPin: '2468' })
  await state(lara, (v) => v.vale && /30 XP e 15 Gold/.test(v.proximo.texto), 'a valer')
  check(true, 'com duas contas vale pontos, com os valores do hub')
  await entrar(outra, { conta: co.id, codigoPin: '1111' })
  check(outra.last.view.me.nome === 'Lara G. (Leiria)', 'dois nomes iguais: o segundo mostra o núcleo')
  await hub('/test/duel-config?ligado=0')
  await api('POST', '/duel/check')
  await state(lara, (v) => !v.vale && /ainda não dá pontos/.test(v.proximo.texto), 'desligado no hub')
  await hub('/test/duel-config?ligado=1')
  await api('POST', '/duel/check')
  await state(lara, (v) => v.vale, 'ligado outra vez')
  check(true, 'ligar e desligar o VanaDuelo no hub muda a sala')
  await api('POST', `/rooms/${room.roomId}/action`, { type: 'host:kick', payload: { participantId: outra.last.view.me.id } })
  // Fica de propósito a meio dos erros, para ver se a espera sobrevive ao fecho da app.
  for (let i = 0; i < 5; i++) await entrar(rui, { conta: cr.id, codigoPin: '9999' })
  check(/Demasiados erros/.test((await entrar(rui, { conta: cr.id, codigoPin: '2222' })).error), 'ao 5.º erro tem de esperar, mesmo com o PIN certo')

  console.log('Jogar sem net')
  await hub('/test/results-mode?mode=down')
  check(/Sem internet/.test((await conta(rui, 'link')).error), 'ligar uma conta sem net no anfitrião diz que é ele que não tem')
  await api('POST', `/rooms/${room.roomId}/action`, { type: 'host:start' })
  await jogar(lara, afonso)
  check(lara.last.view.premio.texto === 'Até 30 XP e 15 Gold. O hub confirma quando houver internet.', 'quem ganha vê o que pode receber')
  check(/^Até 10 XP e 5 Gold por teres participado/.test(afonso.last.view.premio.texto) && /valia até/.test(ze.last.view.premio.texto), 'quem perdeu e quem não tem conta também')
  await waitFor(async () => (await duel()).results.pending === 1, 'jogo na fila')
  check(true, 'o jogo entrou na fila sozinho')
  await api('POST', `/rooms/${room.roomId}/action`, { type: 'host:rematch' })
  await prova(afonso, lara, 1)
  await state(lara, (v) => aberta(v) && v.prova.n === 2, 'prova 2')
  check(![lara, afonso, ze, outra].some((s) => /private|scrypt|"config"/.test(s.todas) || [cl, ca, co, cr].some((c) => s.todas.includes(c.id))), 'nenhum ecrã recebeu ids de contas nem segredos')
  fs.writeFileSync(SAVED, JSON.stringify({ roomId: room.roomId, pin: room.pin, me: [lara.me, afonso.me, ze.me], contas: [cl, ca, co, cr].map((c) => c.id), dir: process.env.VANA_USER_DATA }))
  if (process.env.VANA_TEST_KILL) execSync(process.env.VANA_TEST_KILL)
  else {
    const linha = execSync('netstat -ano -p tcp').toString().split('\n').find((l) => /:47800\s.*LISTENING/.test(l))
    execSync(`taskkill /F /T /PID ${linha.trim().split(/\s+/).pop()}`)
  }
  console.log('  → app fechada à força a meio da desforra: volta a abri-la e corre a fase B')
}

async function B() {
  const saved = JSON.parse(fs.readFileSync(SAVED, 'utf8'))
  console.log('Depois de a app fechar à força, ainda sem net')
  let d = await duel()
  check(d.contas.length === 4 && d.contas.every((c) => c.temPin) && d.config.vitoria_xp === 30 && d.results.pending === 1, 'as contas, os PIN, os valores e a fila ficaram')
  await api('POST', `/rooms/${saved.roomId}/resume`)
  const [lara, afonso] = await Promise.all(saved.me.map((me) => connect({ role: 'player', pin: saved.pin, ...me })))
  await jogar(afonso, lara, 2)
  await waitFor(async () => (await duel()).results.pending === 2, 'desforra na fila')
  check(/^Até 30 XP/.test(afonso.last.view.premio.texto), 'a desforra retomada acabou e entrou na fila')
  await api('POST', '/duel/check')
  check(/Sem ligação/.test((await duel()).lastError) && (await duel()).contas.length === 4, 'sem net fica o último estado')

  console.log('Enviar')
  await hub('/test/results-mode?mode=lose')
  d = await api('POST', '/duel/send-results')
  check(d.results.pending === 2 && (await hub('/test/duel-jogos', 'GET')).length === 2, 'o hub registou, mas a resposta perdeu-se: continuam na fila')
  await hub('/test/results-mode?mode=ok')
  d = await api('POST', '/duel/send-results')
  const jogos = await hub('/test/duel-jogos', 'GET')
  check(d.results.pending === 0 && jogos.length === 2 && jogos.every((j) => j.count === 2), 'repetidos sem duplicar')
  check(jogos.every((j) => Object.values(j.contas).length === 2 && j.jogo.jogadores.length === 3 && !/Zé|Lara|Afonso/.test(JSON.stringify(j.jogo))), 'o registo leva as duas contas, e o convidado vai sem nome')
  await state(afonso, (v) => /confirmou: 30 XP e 15 Gold/.test(v.premio.texto), 'confirmação')
  check(/confirmou: 10 XP e 5 Gold/.test(lara.last.view.premio.texto), 'quem ainda está na sala vê o que recebeu')
  fs.writeFileSync(path.join(project, 'node_modules', '.vanaduelo-jogos.json'), JSON.stringify(jogos))

  console.log('Contas que saem')
  await hub('/test/duel-unlink?membro=1')
  await api('POST', '/duel/check')
  await state(lara, (v) => !v.proximo.vale, 'sala sem a conta')
  check((await duel()).contas.length === 3, 'desligada no hub: desaparece da lista, e a desforra já não vale')
  await hub('/test/results-mode?mode=down')
  await api('POST', `/duel/accounts/${saved.contas[2]}/remove`)
  check((await duel()).contas.length === 2, 'remover sem net tira-a logo')
  await hub('/test/results-mode?mode=ok')
  await api('POST', '/duel/check')
  check((await duel()).contas.length === 2, 'e não volta quando há net')
  const s = await connect({ role: 'player', pin: saved.pin })
  check(/PIN errado/.test((await conta(s, 'remove', { conta: saved.contas[0], pin: '0000' })).error) && (await duel()).contas.length === 2, 'no telemóvel só se remove com o PIN')
  check((await conta(s, 'remove', { conta: saved.contas[0], pin: '1357' })).ok && (await duel()).contas.length === 1, 'com o PIN, sai')
  await hub('/test/duel-block')
  await api('POST', '/duel/check')
  check((await duel()).bloqueado && (await conta(s, 'list')).reply.bloqueado && /bloqueado/.test((await conta(s, 'link')).error), 'aparelho bloqueado no hub: a app diz')
  await hub('/test/duel-block?off=1')
  await api('POST', `/rooms/${saved.roomId}/close`)
  d = await api('POST', '/duel/reset')
  check(!d.bloqueado && d.contas.length === 0, '«Começar de novo» limpa tudo')
}

;(phase === 'B' ? B : A)().then(() => { console.log(bad ? `\nFALHOU: ${bad}` : '\nTUDO OK'); process.exit(bad ? 1 : 0) }, (e) => { console.error('ERRO', e); process.exit(2) })
