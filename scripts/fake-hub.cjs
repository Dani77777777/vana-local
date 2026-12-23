// "Hub nacional" falso para testar o modo Evento sem internet nem Supabase, no estilo de fake-club-site.cjs.
// Segue o contrato de desbravadores-portugal/app/api/app-local/*: assina o pacote do evento com
// Ed25519, verifica os pedidos do PC e aceita os resultados comprimidos.
//
//   node scripts/fake-hub.cjs [porta] [inscritos]      (por omissão 4798 e 600)
// Extras só de teste: POST /test/approve?codigo=, /test/results-mode?mode=ok|down|lose|old
// (lose = regista o jogo mas a resposta perde-se), /test/end-event, GET /test/results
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
      case '/test/end-event': ended = true; return json(200, { ok: true })
      case '/test/results': return json(200, [...received.values()])
      default: return json(404, { erro: 'não existe' })
    }
  })
}).listen(port, '127.0.0.1', () => console.log(`hub falso em http://127.0.0.1:${port} com ${total} inscritos`))
