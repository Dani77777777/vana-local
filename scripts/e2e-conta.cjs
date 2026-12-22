// Teste de ponta a ponta da conta ligada, contra a app a correr e o site falso (como o e2e-oficial).
//   node scripts/e2e-conta.cjs
const BASE = process.env.VANA_TEST_BASE || 'http://127.0.0.1:47800'
const SITE = 'http://127.0.0.1:4799'
const H = { 'content-type': 'application/json', 'x-vana-host': process.env.VANA_TEST_HOST_SECRET || 'teste-anfitriao-1234567890' }
const raw = async (m, p, b) => { const r = await fetch(BASE + '/api/host' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() } }
const api = async (m, p, b) => { const r = await raw(m, p, b); if (r.status !== 200) throw new Error(p + ': ' + r.body.error); return r.body }
const site = (p, m = 'POST') => fetch(SITE + p, { method: m }).then((r) => r.json())
const account = async () => (await api('GET', '/status')).account
let fails = 0
const check = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++ }
const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)) } throw new Error('timeout') }
const link = async () => {
  const a = await api('POST', '/account/link', { site: SITE, deviceName: 'Aparelho de teste' })
  await site(`/test/approve-link?codigo=${a.pending.codigo}`)
  return waitFor(async () => { const s = await account(); return s.status === 'linked' && s.nome ? s : null })
}

;(async () => {
  if ((await account()).status !== 'none') await api('POST', '/account/unlink')
  check((await raw('POST', '/account/link', { site: 'http://exemplo.pt', deviceName: 'X' })).status === 400, 'site sem https é recusado')
  let a = await link()
  check(a.nome === 'Inês Martins' && a.cargo === 'dirigente', 'conta ligada: nome e cargo vêm do site')
  const { links } = await site('/test/links', 'GET')
  check(/^\d+(\.\d+)*$/.test(links.at(-1).appVersion), `a versão enviada só tem números (${links.at(-1).appVersion})`)
  const club = await api('GET', '/club-quests')
  check(club?.quests.length === 2 && club.quests[0].questions.length === 2, 'quests do clube descarregadas')
  const { titles } = await api('POST', '/club-quests/clube-1/copy')
  const quest = (await api('GET', '/quests')).find((q) => q.title === titles[0])
  await api('POST', `/quests/${quest.id}/suggest`)
  const { suggestions } = await site('/test/links', 'GET')
  check(suggestions.at(-1)?.title === quest.title, '"Enviar ao clube" chega ao site')
  await api('DELETE', `/quests/${quest.id}`)
  await site('/test/revoke-links')
  await api('POST', '/account/check')
  a = await account()
  check(a.status === 'revoked' && /desligada/.test(a.lastError), 'desligada no site: a app mostra-o')
  check((await api('GET', '/club-quests')) === null, 'as quests do clube desaparecem')
  await api('POST', '/account/unlink')
  await link()
  if (process.argv.includes('--deixar-ligada')) check(true, 'fica ligada (para testar o reinício)')
  else {
    await api('POST', '/account/unlink')
    check((await account()).status === 'none' && (await site('/test/links', 'GET')).links.at(-1).unlinked, 'desligar na app desliga também no site')
  }
  console.log(fails ? `\nFALHOU: ${fails}` : '\nTUDO OK')
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERRO', e); process.exit(2) })
