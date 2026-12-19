import { describe, expect, test } from 'bun:test'
import { createPublicKey, verify } from 'node:crypto'
import { AccountLink } from './account'
import type { DB } from './db'

/** SQLite falso: só a tabela settings (o better-sqlite3 da app é compilado para o Electron). */
function fakeDb(): DB {
  const m = new Map<string, string>()
  return {
    prepare: () => ({
      get: (k: string) => (m.has(k) ? { value: m.get(k) } : undefined),
      run: (k: string, v: string) => { m.set(k, v) },
    }),
  } as unknown as DB
}

const SITE = 'https://clube.exemplo.pt'
const LINK_ID = '11111111-2222-4333-8444-555555555555'

/** Site falso: guarda a chave pública do pedido e verifica as assinaturas como o site real. */
function fakeSite() {
  const s = { publicKey: '', estado: 'pending' as string, revoked: false, unlinked: false, opened: [] as string[], calls: [] as string[], suggested: null as unknown }
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const verified = (raw: string, tipo: string) => {
    const env = JSON.parse(raw) as { dados: string; assinatura: string }
    const dados = JSON.parse(env.dados) as { tipo: string; dispositivoId: string }
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(s.publicKey, 'base64').toString('base64url') }, format: 'jwk' })
    return dados.tipo === tipo && dados.dispositivoId === LINK_ID && verify(null, Buffer.from(env.dados), key, Buffer.from(env.assinatura, 'base64'))
  }
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    s.calls.push(url.replace(SITE, ''))
    if (url.endsWith('/api/app-local/info')) return ok({ app: 'vana-local', apiVersion: 1, versaoMinimaApp: '0.1.0', clube: { id: 'abrantes', nome: 'Desbravadores de Abrantes' }, chavePublica: Buffer.alloc(32).toString('base64') })
    if (url.endsWith('/api/app-local/conta/pedir')) {
      s.publicKey = (JSON.parse(String(init?.body)) as { chavePublica: string }).chavePublica
      return ok({ codigo: 'QX7-M4P', expiraEm: new Date(Date.now() + 600_000).toISOString(), urlLigacao: `${SITE}/app-local/ligar?codigo=QX7-M4P` })
    }
    if (url.includes('/api/app-local/conta/estado')) return ok(s.estado === 'approved' ? { estado: 'approved', ligacaoId: LINK_ID } : { estado: s.estado })
    if (url.endsWith('/api/app-local/conta/quem')) {
      if (!verified(String(init?.body), 'conta')) return ok({ erro: 'Esta ligação não existe.' }, 401)
      if (s.revoked) return ok({ erro: 'Esta conta foi desligada deste PC.' }, 403)
      return ok({ nome: 'Tiago Investido', cargo: 'desbravador' })
    }
    if (url.endsWith('/api/app-local/conta/quests-do-clube')) {
      if (!verified(String(init?.body), 'quests-clube')) return ok({ erro: 'x' }, 401)
      if (s.revoked) return ok({ erro: 'Esta conta foi desligada deste PC.' }, 403)
      const pq = { id: 'p1', question_text: 'Quem?', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'C', explanation: null, time_seconds: 20, points_multiplier: 1, question_order: 0 }
      return ok({ clube: { id: 'abrantes', nome: 'Desbravadores de Abrantes' }, quests: [
        { id: 'q-natal', title: 'Natal', description: null, theme: 'natal', questions: [pq] },
        { id: 'q-ma', title: 'Má', description: null, theme: 'normal', questions: [{ ...pq, option_d: '' }] },
      ] })
    }
    if (url.endsWith('/api/app-local/conta/sugerir')) {
      const env = JSON.parse(String(init?.body)) as { dados: string }
      if (!verified(String(init?.body), 'sugestao')) return ok({ erro: 'x' }, 401)
      s.suggested = (JSON.parse(env.dados) as { quest: unknown }).quest
      return ok({ ok: true, titulo: 'A Arca' })
    }
    if (url.endsWith('/api/app-local/conta/desligar')) {
      s.unlinked = verified(String(init?.body), 'conta-desligar')
      return ok({ ok: true })
    }
    return ok({ erro: 'não existe' }, 404)
  }) as typeof globalThis.fetch
  return { s, fetch }
}

function make() {
  const site = fakeSite()
  const acc = new AccountLink({
    db: fakeDb(),
    appVersion: '0.5.0',
    secrets: { encrypt: async (t) => Buffer.from(t), decrypt: async (d) => d.toString() },
    allowLocalHttp: false,
    openExternal: (u) => { site.s.opened.push(u) },
    fetch: site.fetch,
  })
  return { acc, site: site.s }
}

describe('conta ligada a este PC', () => {
  test('pedir código → o membro confirma no site → a app mostra o nome', async () => {
    const { acc, site } = make()
    await expect(acc.start('http://inseguro.pt', 'PC')).rejects.toThrow('https')
    await expect(acc.start(SITE, '   ')).rejects.toThrow('nome')

    const st = await acc.start(SITE, 'PC da sala')
    expect(st.status).toBe('pending')
    expect(st.pending?.codigo).toBe('QX7-M4P')
    expect(site.opened).toEqual([`${SITE}/app-local/ligar?codigo=QX7-M4P`])

    await acc.poll()
    expect(acc.status()).toBe('pending')
    site.estado = 'approved'
    await acc.poll()
    acc.stop()
    const linked = acc.publicStatus()
    expect(linked).toMatchObject({ status: 'linked', nome: 'Tiago Investido', cargo: 'desbravador', deviceName: 'PC da sala', pending: null })
    expect(linked.clube?.nome).toBe('Desbravadores de Abrantes')
    // Nada de chaves para a interface.
    expect(JSON.stringify(linked)).not.toContain('privateKey')
    await expect(acc.start(SITE, 'Outro')).rejects.toThrow('Desliga-a primeiro')
  })

  test('recusado no site: a app diz porquê e pode pedir outro código', async () => {
    const { acc, site } = make()
    await acc.start(SITE, 'PC')
    site.estado = 'rejected'
    await acc.poll()
    acc.stop()
    expect(acc.publicStatus().pending?.failed).toContain('recusado')
    acc.cancel()
    expect(acc.publicStatus()).toMatchObject({ status: 'none', clube: null })
  })

  test('desligada no perfil do site → a app mostra "desligada"; desligar na app avisa o site', async () => {
    const { acc, site } = make()
    await acc.start(SITE, 'PC')
    site.estado = 'approved'
    await acc.poll()
    acc.stop()
    site.revoked = true
    await acc.check()
    expect(acc.publicStatus()).toMatchObject({ status: 'revoked', lastError: 'Esta conta foi desligada deste PC.' })
    // Desligada: já não se assina nada para o site, só se esquece a ligação.
    expect(await acc.unlink()).toMatchObject({ status: 'none' })
    expect(site.unlinked).toBe(false)

    site.revoked = false
    site.estado = 'approved'
    await acc.start(SITE, 'PC')
    await acc.poll()
    acc.stop()
    expect(acc.status()).toBe('linked')
    await acc.unlink()
    expect(site.unlinked).toBe(true)
    expect(acc.status()).toBe('none')
  })
})

describe('VanaQuests do clube e "Enviar ao clube" (Fase 6)', () => {
  test('sem conta ligada não há nada; ligada: descarrega as partilhadas (as inválidas ficam de fora)', async () => {
    const { acc, site } = make()
    expect(acc.clubQuests()).toBeNull()
    await acc.start(SITE, 'PC')
    site.estado = 'approved'
    await acc.poll() // confirma a ligação e descarrega logo as quests do clube
    acc.stop()
    const c = acc.clubQuests()
    expect(c?.clube.nome).toBe('Desbravadores de Abrantes')
    expect(c?.quests.map((q) => q.id)).toEqual(['q-natal'])
    expect(acc.getClubQuest('q-natal')?.questions[0]).toMatchObject({ id: 'p1', correct_option: 'C' })

    // Desligada no site → a app esquece as quests do clube.
    site.revoked = true
    await expect(acc.refreshClubQuests()).rejects.toThrow('desligada')
    expect(acc.status()).toBe('revoked')
    expect(acc.clubQuests()).toBeNull()
  })

  test('"Enviar ao clube" manda a quest assinada, sem ids nem ordem', async () => {
    const { acc, site } = make()
    const quest = {
      id: 'local-1', title: 'A Arca', description: null, theme: 'normal', created_at: '', updated_at: '',
      questions: [{ id: 'x', question_order: 0, question_text: 'Quem?', option_a: 'Noé', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A' as const, explanation: null, time_seconds: 20, points_multiplier: 1 }],
    }
    await expect(acc.suggest(quest)).rejects.toThrow('Liga primeiro')
    await acc.start(SITE, 'PC')
    site.estado = 'approved'
    await acc.poll()
    acc.stop()
    expect(await acc.suggest(quest)).toBe('A Arca')
    expect(site.suggested).toEqual({ title: 'A Arca', description: null, theme: 'normal', questions: [{ question_text: 'Quem?', option_a: 'Noé', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A', explanation: null, time_seconds: 20, points_multiplier: 1 }] })
    await expect(acc.suggest({ ...quest, questions: [] })).rejects.toThrow('perguntas')
  })
})
