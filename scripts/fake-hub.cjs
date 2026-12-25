// "Hub nacional" falso para testar o modo Evento sem internet nem Supabase, no estilo de fake-club-site.cjs.
// Segue o contrato de desbravadores-portugal/app/api/app-local/*: assina o pacote do evento com
// Ed25519, verifica os pedidos do PC e aceita os resultados comprimidos.
//
//   node scripts/fake-hub.cjs [porta] [inscritos]      (por omissão 4798 e 600)
// Também faz de hub do VanaDuelo (/api/app-local/vana-duelo/*): liga contas, diz quem ganha e recebe os jogos.
// Não volta a jogar o registo: isso testa-se no repositório do hub.
// Extras só de teste: POST /test/approve?codigo=, /test/results-mode?mode=ok|down|lose|old
// (lose = regista o jogo mas a resposta perde-se), /test/end-event, GET /test/results
// VanaDuelo: POST /test/duel-approve?codigo=&membro=0..3, /test/duel-reject?codigo=, /test/duel-unlink?membro=,
// /test/duel-config?ligado=0|1, /test/duel-block, GET /test/duel-jogos
const http = require('http')
const crypto = require('crypto')
const zlib = require('zlib')
const port = Number(process.argv[2] || 4798)
const total = Number(process.argv[3] || 600)
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64')
const codes = new Map() // código → { pub, status, deviceId }
const devices = new Map() // id → chave pública
const received = new Map() // local_session_id → { lote, count, zipped }
let mode = 'ok'
let ended = false
// VanaDuelo: dois investidos de clubes diferentes, um por investir e um coordenador sem nome no hub.
const duelMembers = [
  { nome: 'Lara G.', classe: 'exploradores', nucleo: 'Braga', motivo: null },
  { nome: 'Afonso R.', classe: 'companheiros', nucleo: 'Évora', motivo: null },
  { nome: 'Lara G.', classe: 'exploradores', nucleo: 'Leiria', motivo: 'nao_investido', motivoTexto: 'Só os investidos ganham XP e Gold.' },
  { nome: null, classe: null, nucleo: 'Braga', motivo: 'coordenador', motivoTexto: 'Os coordenadores jogam sem ganhar pontos.' },
]
const duelConfig = { ligado: true, vitoria_xp: 30, vitoria_gold: 15, participacao_xp: 10, participacao_gold: 5, max_por_dia: 3 }
const duelCodes = new Map() // código → { chave, estado, conta }
const duelLinks = new Map() // `${chave} ${membro}` → id da ligação
const duelGames = new Map() // id do jogo → { jogo, contas, count, resposta }
let duelBlocked = false

const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const nucleos = ['Braga', 'Évora', 'Leiria'].map((n, i) => ({ id: uuid('a', i + 1), nome: `Desbravadores de ${n}` }))
const nomes = ['Lara G.', 'Afonso R.', 'Tomás S.', 'Inês P.', 'Rita M.', 'Duarte N.']
const inscritos = Array.from({ length: total }, (_, i) => ({ id: uuid('b', i + 1), nome: nomes[i] ?? `Inscrito ${i + 1}`, avatarDataUrl: null, classe: 'exploradores', nucleoId: nucleos[i % 3].id }))
const questions = (n, seconds) => Array.from({ length: n }, (_, i) => ({ id: uuid('c', n * 1000 + i), question_text: `Pergunta ${i + 1} do evento?`, option_a: 'Um', option_b: 'Dois', option_c: 'Três', option_d: 'Quatro', correct_option: 'ABCD'[i % 4], explanation: null, time_seconds: seconds, points_multiplier: 1, question_order: i }))

const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v
const envelope = (obj) => { const dados = JSON.stringify(sortKeys(obj)); return { dados, assinatura: crypto.sign(null, Buffer.from(dados), privateKey).toString('base64') } }
const verifyDev = (key, e) => { try { return crypto.verify(null, Buffer.from(e.dados), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(key, 'base64').toString('base64url') }, format: 'jwk' }), Buffer.from(e.assinatura, 'base64')) } catch { return false } }
const norm = (c) => String(c || '').toUpperCase().replace(/[\s-]/g, '')
/** Como no hub: só versões com o modo Evento (1.1.0 ou mais nova). */
const oldApp = (v) => { const [a, b] = String(v).split('.').map(Number); return !(a > 1 || (a === 1 && b >= 1)) }

const duelAccount = (membro, id) => {
  const m = duelMembers[membro]
  return { id, nome: m.nome, classe: m.classe, nucleo: { id: m.nucleo, nome: `Desbravadores de ${m.nucleo}` }, ganhaPontos: !m.motivo, motivo: m.motivo, motivoTexto: m.motivoTexto ?? null }
}

/** Os pedidos do VanaDuelo vêm assinados com a chave do aparelho, que vai no próprio pedido. */
function duel(rota, b, req, json) {
  if (mode === 'down') return req.socket.destroy()
  let d
  try { d = JSON.parse(b.dados) } catch { return json(400, { erro: 'Pedido inválido.' }) }
  const tipos = { ligar: 'vana-duelo-ligar', codigo: 'vana-duelo-codigo', estado: 'vana-duelo-estado', remover: 'vana-duelo-remover', jogo: 'vana-duelo-jogo' }
  if (d.tipo !== tipos[rota] || !verifyDev(d.chavePublica, b)) return json(400, { erro: 'Pedido inválido.' })
  if (mode === 'old' || oldApp(d.appVersion)) return json(426, { erro: 'Atualiza a app (versão mínima 1.1.0).' })
  if (duelBlocked) return json(403, { erro: 'Este aparelho foi bloqueado no hub.' })
  const mine = [...duelLinks].filter(([k]) => k.startsWith(`${d.chavePublica} `)).map(([k, id]) => duelAccount(Number(k.split(' ')[1]), id))
  if (rota === 'ligar') {
    if (!d.nomeDispositivo) return json(400, { erro: 'Falta o nome do aparelho.' })
    const code = crypto.randomBytes(3).toString('hex').toUpperCase().replace(/[01]/g, 'X')
    duelCodes.set(code, { chave: d.chavePublica, estado: 'pending' })
    const shown = `${code.slice(0, 3)}-${code.slice(3)}`
    return json(200, { codigo: shown, expiraEm: new Date(Date.now() + 600000).toISOString(), url: `http://127.0.0.1:${port}/app-local/jogar?codigo=${shown}` })
  }
  if (rota === 'codigo') {
    const c = duelCodes.get(norm(d.codigo))
    if (!c || c.chave !== d.chavePublica) return json(200, { estado: 'unknown' })
    return json(200, c.estado === 'approved' ? { estado: 'approved', conta: c.conta } : c.estado === 'pending' ? { estado: 'pending', expiraEm: new Date(Date.now() + 600000).toISOString() } : { estado: c.estado })
  }
  if (rota === 'estado') return json(200, { agora: new Date().toISOString(), config: duelConfig, contas: mine })
  if (rota === 'remover') {
    for (const [k, id] of duelLinks) if (id === d.conta) duelLinks.delete(k)
    return json(200, { ok: true })
  }
  const antes = duelGames.get(d.jogo.id)
  const { vencedor } = d.jogo.resultado
  const contas = Object.entries(d.contas).map(([jogador, conta]) => {
    const m = mine.find((x) => x.id === conta)
    const ganha = m?.ganhaPontos && d.jogo.resultado.motivo !== 'anulado'
    return { conta, lugar: 1, resultado: jogador === vencedor ? 'vitoria' : 'derrota', xp: !ganha ? 0 : jogador === vencedor ? 30 : 10, gold: !ganha ? 0 : jogador === vencedor ? 15 : 5, motivo: m?.motivo ?? null, motivoTexto: m?.motivoTexto ?? null }
  })
  const g = antes ?? { jogo: d.jogo, contas: d.contas, count: 0, resposta: contas }
  g.count++
  duelGames.set(d.jogo.id, g)
  if (mode === 'lose') return req.socket.destroy()
  return json(200, { estado: antes ? 'ja-aplicado' : 'aplicado', jogo: d.jogo.id, contas: g.resposta })
}

function pack(deviceId) {
  const now = Date.now()
  return {
    versao: 1, apiVersion: 1, clube: { id: 'nacional', nome: 'Desbravadores de Portugal', logoDataUrl: null },
    membros: inscritos, jogosAtivos: ['vana-quest'], definicoes: {},
    conteudo: { 'vana-quest': [
      { id: uuid('d', 1), title: 'Êxodo', description: null, theme: 'normal', questions: questions(2, 8) },
      { id: uuid('d', 2), title: 'Teste de carga', description: null, theme: 'normal', questions: questions(5, 20) },
    ], 'vana-espada': [], 'vana-sketch': [], 'vana-words': [] },
    epoca: { inicio: null, proximoReset: null },
    evento: { id: uuid('e', 1), nome: 'Camporee de teste', inicio: '2027-07-10', fim: '2027-07-12' }, nucleos,
    ativacao: { dispositivoId: deviceId, coordenadorId: null, coordenadorNome: null, emitidoEm: new Date(now).toISOString(), expiraEm: new Date(now + (ended ? -1000 : 3 * 86400000)).toISOString() },
    geradoEm: new Date(now).toISOString(),
  }
}

http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const raw = Buffer.concat(chunks)
    const zipped = raw[0] === 0x1f && raw[1] === 0x8b
    let b = null
    try { b = JSON.parse((zipped ? zlib.gunzipSync(raw) : raw).toString()) } catch { /* sem corpo */ }
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
    const signed = (tipo) => {
      let d
      try { d = JSON.parse(b.dados) } catch { return json(400, { erro: 'Pedido inválido.' }) }
      if (d.tipo !== tipo) return json(400, { erro: 'Pedido inválido.' })
      const key = devices.get(d.dispositivoId)
      if (!key || !verifyDev(key, b)) return json(401, { erro: 'PC desconhecido.' })
      if (mode === 'old' || oldApp(d.appVersion)) return json(426, { erro: 'Atualiza a app (versão mínima 1.1.0).' })
      return d
    }
    const rota = /^\/api\/app-local\/vana-duelo\/(ligar|codigo|estado|remover|jogo)$/.exec(url.pathname)
    if (rota) return duel(rota[1], b, req, json)
    switch (url.pathname) {
      case '/api/app-local/info': return json(200, { app: 'vana-local', tipo: 'evento', apiVersion: 1, versaoMinimaApp: '1.1.0', clube: { id: 'nacional', nome: 'Desbravadores de Portugal' }, chavePublica: pub })
      case '/api/app-local/ativacao/pedir': {
        if (oldApp(b?.appVersion)) return json(426, { erro: 'Atualiza a app (versão mínima 1.1.0).' })
        const code = crypto.randomBytes(3).toString('hex').toUpperCase().replace(/[01]/g, 'X')
        codes.set(code, { pub: b.chavePublica, status: 'pending' })
        const shown = `${code.slice(0, 3)}-${code.slice(3)}`
        return json(200, { codigo: shown, expiraEm: new Date(Date.now() + 600000).toISOString(), urlAtivacao: `http://127.0.0.1:${port}/app-local/ativar?codigo=${shown}` })
      }
      case '/api/app-local/ativacao/estado': {
        const c = codes.get(norm(url.searchParams.get('codigo')))
        return json(200, !c ? { estado: 'unknown' } : c.status === 'approved' ? { estado: 'approved', dispositivoId: c.deviceId } : { estado: 'pending', expiraEm: new Date(Date.now() + 600000).toISOString() })
      }
      case '/api/app-local/pacote': { const d = signed('pacote'); if (d?.dispositivoId) json(200, envelope(pack(d.dispositivoId))); return }
      case '/api/app-local/resultados': {
        if (mode === 'down') return req.socket.destroy()
        const d = signed('resultados')
        if (!d?.lote) return
        const prev = received.get(d.lote.local_session_id)
        received.set(d.lote.local_session_id, { lote: d.lote, count: (prev?.count ?? 0) + 1, zipped, bytes: raw.length })
        if (mode === 'lose') return req.socket.destroy()
        return json(200, { estado: prev ? 'ja-aplicado' : 'aplicado' })
      }
      case '/test/approve': {
        const c = codes.get(norm(url.searchParams.get('codigo')))
        if (!c) return json(404, { erro: 'sem código' })
        const id = crypto.randomUUID()
        devices.set(id, c.pub)
        Object.assign(c, { status: 'approved', deviceId: id })
        return json(200, { ok: true })
      }
      case '/test/results-mode': mode = url.searchParams.get('mode') || 'ok'; return json(200, { ok: true })
      case '/test/duel-approve': case '/test/duel-reject': {
        const c = duelCodes.get(norm(url.searchParams.get('codigo')))
        if (!c) return json(404, { erro: 'sem código' })
        if (url.pathname.endsWith('reject')) { c.estado = 'rejected'; return json(200, { ok: true }) }
        const membro = Number(url.searchParams.get('membro') || 0)
        const k = `${c.chave} ${membro}`
        if (!duelLinks.has(k)) duelLinks.set(k, crypto.randomUUID())
        Object.assign(c, { estado: 'approved', conta: duelAccount(membro, duelLinks.get(k)) })
        return json(200, { ok: true })
      }
      case '/test/duel-unlink': for (const k of [...duelLinks.keys()]) if (k.endsWith(` ${url.searchParams.get('membro')}`)) duelLinks.delete(k); return json(200, { ok: true })
      case '/test/duel-config': duelConfig.ligado = url.searchParams.get('ligado') !== '0'; return json(200, { ok: true })
      case '/test/duel-block': duelBlocked = url.searchParams.get('off') !== '1'; return json(200, { ok: true })
      case '/test/duel-jogos': return json(200, [...duelGames.values()])
      case '/test/end-event': ended = true; return json(200, { ok: true })
      case '/test/results': return json(200, [...received.values()])
      default: return json(404, { erro: 'não existe' })
    }
  })
}).listen(port, '127.0.0.1', () => console.log(`hub falso em http://127.0.0.1:${port} com ${total} inscritos`))
