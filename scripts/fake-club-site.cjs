// "Site do clube" falso para testar o modo Oficial sem internet nem Supabase.
// Segue o contrato de desbravadores-abrantes/app/api/app-local/* (types/app-local.ts):
// assina o pacote com Ed25519 sobre o texto JSON e verifica os pedidos assinados do PC.
//
//   node scripts/fake-club-site.cjs [porta]      (por omissão 4799)
// Extras só de teste: POST /test/approve?codigo=, /test/revoke, /test/tamper?on=1,
// /test/results-mode?mode=ok|down|reject|old, GET /test/results (lotes recebidos),
// /test/approve-link?codigo=, /test/revoke-links, GET /test/links (contas e sugestões)
const http = require('http')
const crypto = require('crypto')
const port = Number(process.argv[2] || 4799)
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
const sitePub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64')
const codes = new Map() // código → { pub, name, status, deviceId, expiresAt }
const devices = new Map() // id → { pub, name, revoked, expiresAt }
const linkCodes = new Map() // código → { pub, name, status, linkId }
const links = new Map() // id → { pub, name, revoked, unlinked, appVersion }
const suggestions = []
let tamper = false
let resultsMode = 'ok'
const received = new Map() // local_session_id → { lote, count }
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v
const envelope = (obj) => { const dados = JSON.stringify(sortKeys(obj)); return { dados, assinatura: crypto.sign(null, Buffer.from(dados), privateKey).toString('base64') } }
const verifyDev = (pub, text, sig) => { try { return crypto.verify(null, Buffer.from(text), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pub, 'base64').toString('base64url') }, format: 'jwk' }), Buffer.from(sig, 'base64')) } catch { return false } }
// Como no site verdadeiro: só números e pontos ("1.0.1-teste" é recusada nos resultados).
const goodVersion = (v) => typeof v === 'string' && /^\d+(\.\d+){0,3}$/.test(v)
const fmt = (c) => `${c.slice(0, 3)}-${c.slice(3)}`
const norm = (c) => String(c || '').toUpperCase().replace(/[\s-]/g, '')

function pack(id, d) {
  const q = (n, k) => ({ id: `oq-${n}`, question_text: `Pergunta oficial ${n}?`, option_a: 'A', option_b: 'B', option_c: 'C', option_d: 'D', correct_option: k, explanation: null, time_seconds: 8, points_multiplier: 1, question_order: n })
  return {
    versao: 1, apiVersion: 1,
    clube: { id: 'teste', nome: 'Clube de Teste', logoDataUrl: png },
    membros: [
      { id: 'm1', nome: 'Ana Maria Costa', avatarDataUrl: png },
      { id: 'm2', nome: 'Rui Sá', avatarDataUrl: null },
      { id: 'm3', nome: 'Daniel Coordenador', avatarDataUrl: null },
      { id: 'm4', nome: 'Inês Martins', avatarDataUrl: null },
    ],
    jogosAtivos: ['vana-quest', 'vana-camp', 'vana-espada', 'vana-words'], definicoes: { 'vana-quest': { enabled: true }, 'vana-camp': { enabled: true }, 'vana-espada': { enabled: true }, 'vana-words': { enabled: true } },
    conteudo: { 'vana-quest': [{ id: 'oquest-1', title: 'Quest oficial', description: null, theme: 'normal', questions: [q(0, 'A'), q(1, 'B')] }], 'vana-espada': [
      { id: '0e5a0000-0000-4000-8000-000000000001', book_id: 43, chapter: 3, verse_start: 16, verse_end: 16, excerpt: 'Porque Deus amou o mundo de tal maneira…', translation: 'Almeida', difficulty: 'easy' },
      { id: '0e5a0000-0000-4000-8000-000000000002', book_id: 1, chapter: 1, verse_start: 1, verse_end: 1, excerpt: 'No princípio criou Deus os céus e a terra.', translation: 'Almeida', difficulty: 'easy' },
      { id: '0e5a0000-0000-4000-8000-000000000003', book_id: 19, chapter: 23, verse_start: 1, verse_end: 2, excerpt: 'O Senhor é o meu pastor…', translation: 'Almeida', difficulty: 'medium' },
    ], 'vana-sketch': [], 'vana-words': Array.from({ length: 30 }, (_, i) => `Clube${i + 1}`) },
    epoca: { inicio: '2026-01-01T00:00:00Z', proximoReset: '2027-01-01T00:00:00Z' },
    ativacao: { dispositivoId: id, coordenadorId: 'm3', coordenadorNome: 'Daniel Coordenador', emitidoEm: new Date().toISOString(), expiraEm: d.expiresAt },
    geradoEm: new Date().toISOString(),
  }
}

http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
    let b = null
    try { b = body ? JSON.parse(body) : null } catch {}
    if (url.pathname === '/api/app-local/info') return json(200, { app: 'vana-local', apiVersion: 1, versaoMinimaApp: '0.2.0', clube: { id: 'teste', nome: 'Clube de Teste' }, chavePublica: sitePub })
    if (url.pathname === '/api/app-local/conta/pedir') {
      if (!b || typeof b.chavePublica !== 'string' || !b.nomeDispositivo) return json(400, { erro: 'Pedido inválido.' })
      const code = crypto.randomBytes(3).toString('hex').toUpperCase().replace(/[01IO]/g, 'X')
      linkCodes.set(code, { pub: b.chavePublica, name: b.nomeDispositivo, status: 'pending' })
      return json(200, { codigo: fmt(code), expiraEm: new Date(Date.now() + 600000).toISOString(), urlLigacao: `http://127.0.0.1:${port}/app-local/ligar?codigo=${fmt(code)}` })
    }
    if (url.pathname === '/api/app-local/conta/estado') {
      const c = linkCodes.get(norm(url.searchParams.get('codigo')))
      if (!c) return json(200, { estado: 'unknown' })
      return json(200, c.status === 'approved' ? { estado: 'approved', ligacaoId: c.linkId } : { estado: c.status, expiraEm: new Date(Date.now() + 600000).toISOString() })
    }
    const contaTipo = { quem: 'conta', 'quests-do-clube': 'quests-clube', sugerir: 'sugestao', desligar: 'conta-desligar' }[url.pathname.replace('/api/app-local/conta/', '')]
    if (contaTipo) {
      let d
      try { d = JSON.parse(b.dados) } catch { return json(400, { erro: 'Pedido inválido.' }) }
      if (d.tipo !== contaTipo || Math.abs(Date.now() - Date.parse(d.emitidoEm)) > 300000) return json(400, { erro: 'Pedido inválido.' })
      const link = links.get(d.dispositivoId)
      if (!link || link.unlinked || !verifyDev(link.pub, b.dados, b.assinatura)) return json(401, { erro: 'Ligação desconhecida.' })
      if (link.revoked) return json(403, { erro: 'Esta conta foi desligada no site.' })
      link.appVersion = d.appVersion
      if (contaTipo === 'conta') return json(200, { nome: 'Inês Martins', cargo: 'dirigente' })
      if (contaTipo === 'conta-desligar') { link.unlinked = true; return json(200, { ok: true }) }
      if (contaTipo === 'sugestao') { suggestions.push(d.quest); return json(200, { titulo: d.quest.title }) }
      return json(200, { clube: { id: 'teste', nome: 'Clube de Teste' }, quests: [{ id: 'clube-1', title: 'Quest do clube', description: null, theme: 'normal', questions: pack('x', {}).conteudo['vana-quest'][0].questions }, { id: 'clube-2', title: 'José — Do Sonho ao Propósito e o Regresso ao Egito com os Irmãos', description: null, theme: 'normal', questions: pack('x', {}).conteudo['vana-quest'][0].questions }] })
    }
    if (url.pathname === '/app-local/ligar' || url.pathname === '/app-local/ativar') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<h1>Site de testes</h1><p>${norm(url.searchParams.get('codigo'))}</p>`) }
    if (url.pathname === '/test/approve-link') {
      const c = linkCodes.get(norm(url.searchParams.get('codigo')))
      if (!c) return json(404, { erro: 'sem código' })
      const id = crypto.randomUUID()
      links.set(id, { pub: c.pub, name: c.name, revoked: false, unlinked: false })
      Object.assign(c, { status: 'approved', linkId: id })
      return json(200, { ok: true, id })
    }
    if (url.pathname === '/test/revoke-links') { for (const l of links.values()) l.revoked = true; return json(200, { ok: true }) }
    if (url.pathname === '/test/links') return json(200, { links: [...links.values()], suggestions })
    if (url.pathname === '/api/app-local/ativacao/pedir') {
      if (!b || typeof b.chavePublica !== 'string' || !b.nomeDispositivo) return json(400, { erro: 'Pedido inválido.' })
      const code = crypto.randomBytes(3).toString('hex').toUpperCase().replace(/[01IO]/g, 'X')
      codes.set(code, { pub: b.chavePublica, name: b.nomeDispositivo, status: 'pending' })
      return json(200, { codigo: fmt(code), expiraEm: new Date(Date.now() + 600000).toISOString(), urlAtivacao: `http://127.0.0.1:${port}/app-local/ativar?codigo=${fmt(code)}` })
    }
    if (url.pathname === '/api/app-local/ativacao/estado') {
      const c = codes.get(norm(url.searchParams.get('codigo')))
      if (!c) return json(200, { estado: 'unknown' })
      return json(200, c.status === 'approved' ? { estado: 'approved', dispositivoId: c.deviceId } : { estado: c.status, expiraEm: new Date(Date.now() + 600000).toISOString() })
    }
    if (url.pathname === '/api/app-local/pacote') {
      let d
      try { d = JSON.parse(b.dados) } catch { return json(400, { erro: 'Pedido inválido.' }) }
      if (Math.abs(Date.now() - Date.parse(d.emitidoEm)) > 300000) return json(400, { erro: 'Hora errada.' })
      const dev = devices.get(d.dispositivoId)
      if (!dev || !verifyDev(dev.pub, b.dados, b.assinatura)) return json(401, { erro: 'PC desconhecido.' })
      if (dev.revoked) return json(403, { erro: 'Este PC foi revogado pela coordenação.' })
      dev.expiresAt = new Date(Date.now() + 30 * 86400000).toISOString()
      const env = envelope(pack(d.dispositivoId, dev))
      if (tamper) env.dados = env.dados.replace('Quest oficial', 'Quest alterada')
      return json(200, env)
    }
    if (url.pathname === '/api/app-local/resultados') {
      if (resultsMode === 'down') { req.socket.destroy(); return }
      if (resultsMode === 'old') return json(426, { erro: 'Atualiza a app (versão mínima 9.0.0).' })
      let d
      try { d = JSON.parse(b.dados) } catch { return json(400, { erro: 'Pedido inválido.' }) }
      const dev = devices.get(d.dispositivoId)
      if (!dev || !verifyDev(dev.pub, b.dados, b.assinatura)) return json(401, { erro: 'PC desconhecido.' })
      if (dev.revoked) return json(403, { erro: 'Este PC foi revogado pela coordenação.' })
      if (!goodVersion(d.appVersion)) return json(426, { erro: 'Atualiza a app (versão mínima 0.2.0).' })
      if (resultsMode === 'reject') return json(422, { estado: 'rejeitado', erro: 'Há um jogador que não é membro do clube.' })
      const id = d.lote.local_session_id
      const prev = received.get(id)
      received.set(id, { lote: d.lote, count: (prev?.count ?? 0) + 1 })
      return json(200, { estado: prev ? 'ja-aplicado' : 'aplicado' })
    }
    if (url.pathname === '/test/results-mode') { resultsMode = url.searchParams.get('mode') || 'ok'; return json(200, { ok: true }) }
    if (url.pathname === '/test/results') return json(200, [...received.values()])
    if (url.pathname === '/test/approve') {
      const code = norm(url.searchParams.get('codigo'))
      const c = codes.get(code)
      if (!c) return json(404, { erro: 'sem código' })
      const id = crypto.randomUUID()
      devices.set(id, { pub: c.pub, name: c.name, revoked: false, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() })
      Object.assign(c, { status: 'approved', deviceId: id })
      return json(200, { ok: true, id })
    }
    if (url.pathname === '/test/revoke') { for (const d of devices.values()) d.revoked = true; return json(200, { ok: true }) }
    if (url.pathname === '/test/tamper') { tamper = url.searchParams.get('on') === '1'; return json(200, { ok: true }) }
    json(404, { erro: 'não existe' })
  })
}).listen(port, '127.0.0.1', () => console.log(`site falso em http://127.0.0.1:${port}`))
