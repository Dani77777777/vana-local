import { describe, expect, test } from 'bun:test'
import { vanaDueloServer as M, viewFor, CONTAGEM_MS, RESULTADO_MS, SAIDA_MS, type VDState } from './server'
import { PROVAS, gerarProva, participacao, regra, rejogar, type RegistoProva } from './regras'
import { premio, textoPremio, valePontos } from './pontos'
import type { Actor, RoomContext } from '../../shared/types'

/** Uma sala com relógio próprio: anda de 200 em 200 ms, como na app. */
class Sala {
  now = Date.parse('2026-12-25T15:00:00Z')
  s: VDState
  ids: string[] = []
  private n = 0
  constructor(nomes = ['Ana', 'Bruno'], private mode: RoomContext['mode'] = 'duel') {
    this.s = M.createRoom(this.ctx(), {})
    for (const name of nomes) this.ids.push(this.faz({ role: 'system' }, 'system:join', { name })!.participantId!)
  }
  ctx(): RoomContext { return { roomId: 'sala', pin: '445566', mode: this.mode, nowMs: this.now, newId: () => `id-${++this.n}` } }
  faz(actor: Actor, tipo: string, payload?: unknown) {
    const r = M.handlers[tipo](this.ctx(), this.s, actor, payload)
    this.s = r.state
    return r.reply as { ok: boolean; error?: string; certa?: boolean; participantId?: string } | undefined
  }
  host(tipo: string, payload?: unknown) { return this.faz({ role: 'control' }, `host:${tipo}`, payload) }
  cai(i: number) { this.faz({ role: 'system' }, 'system:offline', { participantId: this.ids[i] }) }
  volta(i: number) { this.faz({ role: 'system' }, 'system:online', { participantId: this.ids[i] }) }
  anda(ms: number) { for (let t = 0; t < ms; t += 200) { this.now += 200; this.s = M.onTick!(this.ctx(), this.s) } }
  ate(pred: () => boolean, max = 200_000) { for (let t = 0; !pred(); t += 200) { if (t > max) throw new Error(`parado em ${JSON.stringify(this.s.fase)}`); this.anda(200) } }
  get prova(): RegistoProva { return this.s.jogo!.provas[this.s.jogo!.provas.length - 1] }
  /** Espera por uma prova em que já se possa responder. */
  prontos() { this.ate(() => this.s.fase?.tipo === 'prova' && !this.s.fase.aVista) }
  responde(i: number, certo = true, n = this.s.jogo!.provas.length) {
    const p = this.prova
    const d = gerarProva(p.tipo, p.semente, p.nivel)
    const v = regra(p.tipo).solucao(d)
    const valor = certo ? v : p.tipo === 'bussola' ? ((v as number) + 90) % 360 : p.tipo === 'morse' ? ((v as number) + 1) % 4 : [...(v as number[])].reverse()
    return this.faz({ role: 'player', playerId: this.ids[i] }, 'player:answer', { prova: n, valor })
  }
  ganha(...quem: number[]) { this.prontos(); for (const i of quem) expect(this.responde(i)).toMatchObject({ ok: true, certa: true }) }
  ve(i: number) { return viewFor(this.s, { playerId: this.ids[i] }) }
}

describe('sala de espera', () => {
  test('nomes, máximo de 8 e mínimo de 2', () => {
    const x = new Sala(['Ana'])
    expect(x.host('start')?.error).toMatch(/2 jogadores/)
    expect(x.faz({ role: 'system' }, 'system:join', { name: 'ana' })?.error).toMatch(/esse nome/)
    expect(x.faz({ role: 'system' }, 'system:join', { name: ' a ' })?.error).toMatch(/nome/)
    for (let i = 2; i <= 8; i++) expect(x.faz({ role: 'system' }, 'system:join', { name: `J${i}` })?.ok).toBe(true)
    expect(x.faz({ role: 'system' }, 'system:join', { name: 'Nono' })?.error).toMatch(/cheia/)
    expect(x.host('start')?.ok).toBe(true)
    expect(x.faz({ role: 'system' }, 'system:join', { name: 'Tarde' })?.error).toMatch(/começou/)
  })
  test('só o anfitrião manda; ninguém de fora faz de sistema', () => {
    const x = new Sala()
    for (const t of ['start', 'pause', 'resume', 'kick', 'end', 'rematch']) expect(x.faz({ role: 'player', playerId: x.ids[0] }, `host:${t}`)?.ok).toBe(false)
    expect(x.faz({ role: 'player', playerId: x.ids[0] }, 'system:join', { name: 'Zé' })?.ok).toBe(false)
    expect(x.faz({ role: 'control' }, 'player:answer', {})?.ok).toBe(false)
    expect(x.s.session.status).toBe('lobby')
  })
})

describe('jogo', () => {
  test('avança sozinho: contagem, prova, resultado; com 2 ganha quem chega a 5', () => {
    const x = new Sala()
    x.host('start')
    expect(x.s.fase?.tipo).toBe('contagem')
    x.anda(CONTAGEM_MS)
    expect(x.s.fase?.tipo).toBe('prova')
    x.ganha(0)
    expect(x.s.fase?.tipo).toBe('resultado')
    x.anda(RESULTADO_MS)
    expect(x.s.fase?.tipo).toBe('contagem')
    for (let i = 0; i < 4; i++) x.ganha(0)
    x.ate(() => M.isFinished(x.s))
    expect(x.s.jogo!.resultado).toEqual({ vencedor: x.ids[0], motivo: 'pontos' })
    expect(rejogar(x.s.jogo!)).toMatchObject({ ok: true, pontos: { [x.ids[0]]: 5, [x.ids[1]]: 0 } })
    expect(x.ve(1).jogadores[0]).toMatchObject({ pontos: 5, vitorias: 1 })
  })

  test('o primeiro toque fica registado uma vez, só nesta prova e só depois de se poder responder', () => {
    const x = new Sala()
    x.host('start')
    const toca = (i: number, n = x.s.jogo!.provas.length) => x.faz({ role: 'player', playerId: x.ids[i] }, 'player:touch', { prova: n })
    expect(toca(1)?.ok).toBe(true) // na contagem ainda não há prova
    const vistos = new Set<string>()
    while (vistos.size < 5 && !M.isFinished(x.s)) {
      x.ate(() => x.s.fase?.tipo === 'prova')
      if (x.s.fase?.tipo === 'prova' && x.s.fase.aVista) { toca(1); expect(x.prova.mexeram).toEqual([]) }
      x.prontos()
      vistos.add(x.prova.tipo)
      toca(1, 99)
      expect(x.prova.mexeram).toEqual([])
      toca(1); toca(1)
      expect(x.prova.mexeram).toEqual([x.ids[1]])
      x.responde(0)
      toca(0) // a prova já acabou
      expect(x.prova.mexeram).toEqual([x.ids[1]])
      x.anda(RESULTADO_MS)
    }
    x.ate(() => M.isFinished(x.s), 1_000_000)
    expect(rejogar(x.s.jogo!).ok).toBe(true)
    expect(participacao(x.s.jogo!)[x.ids[1]].respondeu).toBe(5)
    expect(JSON.stringify(x.ve(0))).not.toContain('mexeram')
  })

  test('com 8: o segundo também pontua, e a prova só acaba com os dois lugares ocupados', () => {
    const x = new Sala(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'])
    x.host('start')
    x.prontos()
    x.responde(7)
    expect(x.s.fase?.tipo).toBe('prova')
    expect(x.ve(0).prova!.acertaram).toMatchObject([{ id: x.ids[7], pontos: 2 }])
    x.responde(3)
    expect(x.s.fase?.tipo).toBe('resultado')
    expect(x.ve(0).jogadores.map((j) => j.pontos)).toEqual([0, 0, 0, 1, 0, 0, 0, 2])
    x.ganha(7, 1)
    x.ganha(7, 1)
    x.ate(() => M.isFinished(x.s))
    expect(x.s.jogo!.resultado!.vencedor).toBe(x.ids[7])
    expect(rejogar(x.s.jogo!).ok).toBe(true)
  })

  test('sem ninguém a acertar chega ao empate depois de 15 provas e 5 desempates', () => {
    const x = new Sala()
    x.host('start')
    x.ate(() => M.isFinished(x.s), 1_000_000)
    expect(x.s.jogo!.provas.length).toBe(20)
    expect(x.s.jogo!.resultado).toEqual({ vencedor: null, motivo: 'empate' })
    expect(rejogar(x.s.jogo!).ok).toBe(true)
  })

  test('errar: fora no morse, bloqueado nas outras; resposta de uma prova antiga não conta', () => {
    const x = new Sala()
    x.host('start')
    const vistos = new Set<string>()
    while (vistos.size < 5) {
      x.prontos()
      const { tipo } = x.prova
      vistos.add(tipo)
      expect(x.responde(0, false)).toMatchObject({ ok: true, certa: false })
      const eu = x.ve(0).prova!.eu!
      expect(eu.fora).toBe(tipo === 'morse')
      expect(eu.bloqueadoAte === null).toBe(tipo === 'morse')
      expect(x.responde(0)?.ok).toBe(false)
      x.anda(2000)
      expect(x.responde(0, true, 999)?.error).toMatch(/acabou/)
      expect(x.responde(0)?.ok).toBe(tipo !== 'morse')
      if (tipo === 'morse') x.responde(1)
      expect(x.s.fase?.tipo).toBe('resultado')
      x.anda(RESULTADO_MS)
    }
    expect([...vistos].sort()).toEqual(Object.keys(PROVAS).sort())
  })

  test('nenhum ecrã recebe a resposta antes do fim da prova', () => {
    const x = new Sala()
    x.host('start')
    for (let i = 0; i < 5; i++) {
      expect(JSON.stringify(viewFor(x.s, 'presentation'))).not.toContain('semente')
      x.prontos()
      for (const v of [viewFor(x.s, 'control'), viewFor(x.s, 'presentation'), x.ve(0)]) {
        const p = v.prova!
        expect(p.solucao).toBeNull()
        const chaves = Object.keys(p.pergunta).sort()
        if (p.tipo === 'morse') expect(chaves).toEqual(['letras', 'opcoes'])
        if (p.tipo === 'nos') expect(chaves).toEqual(['no', 'passos'])
        if (p.tipo === 'livros') expect(chaves).toEqual(['livros'])
        if (p.tipo === 'pegadas') expect(p.pergunta.caminho).toBeNull()
        expect(JSON.stringify(v)).not.toMatch(/player_key|"semente"|"certa"/)
      }
      x.ganha(i % 2)
      expect(x.ve(0).prova!.solucao).not.toBeNull()
      x.anda(RESULTADO_MS)
    }
  })
})

describe('quedas, regressos e saídas', () => {
  test('com 2, a prova seguinte espera; quem volta a tempo continua', () => {
    const x = new Sala()
    x.host('start')
    x.ganha(0)
    x.cai(1)
    x.anda(RESULTADO_MS)
    expect(x.s.fase?.tipo).toBe('espera')
    x.anda(50_000)
    x.volta(1)
    expect(x.s.fase?.tipo).toBe('contagem')
    expect(x.s.jogo!.saidas).toEqual([])
    x.cai(1)
    expect(x.s.fase?.tipo).toBe('espera')
  })
  test('60 segundos fora conta como saída: anulado antes de 3 provas, vitória depois', () => {
    for (const provas of [2, 3]) {
      const x = new Sala()
      x.host('start')
      for (let i = 0; i < provas; i++) x.ganha(1)
      x.cai(1)
      x.anda(SAIDA_MS - 400)
      expect(M.isFinished(x.s)).toBe(false)
      x.anda(400)
      expect(x.s.jogo!.resultado).toEqual(provas === 3 ? { vencedor: x.ids[0], motivo: 'saidas' } : { vencedor: null, motivo: 'anulado' })
      expect(rejogar(x.s.jogo!).ok).toBe(true)
    }
  })
  test('com 3 o jogo continua sem quem saiu, que ao voltar só vê', () => {
    const x = new Sala(['Ana', 'Bruno', 'Carla'])
    x.host('start')
    x.ganha(2, 0)
    x.cai(2)
    x.anda(SAIDA_MS + 400)
    expect(x.s.jogo!.saidas.map((s) => s.jogador)).toEqual([x.ids[2]])
    x.volta(2)
    x.ate(() => x.s.fase?.tipo === 'contagem')
    x.prontos()
    expect(x.ve(2).prova!.eu!.joga).toBe(false)
    expect(x.responde(2)?.ok).toBe(false)
    for (let i = 0; i < 5 && !M.isFinished(x.s); i++) { x.ganha(0); x.anda(RESULTADO_MS) }
    expect(x.s.jogo!.resultado).toEqual({ vencedor: x.ids[0], motivo: 'pontos' })
    expect(rejogar(x.s.jogo!).ok).toBe(true)
  })
  test('se saírem todos ao mesmo tempo ninguém ganha', () => {
    const x = new Sala()
    x.host('start')
    for (let i = 0; i < 3; i++) x.ganha(1)
    x.cai(0); x.cai(1)
    x.anda(SAIDA_MS + 400)
    expect(x.s.jogo!.resultado).toEqual({ vencedor: null, motivo: 'anulado' })
  })
  test('tirar alguém a meio de uma prova acaba um jogo de 2', () => {
    const x = new Sala()
    x.host('start')
    for (let i = 0; i < 3; i++) x.ganha(1)
    x.prontos()
    x.host('kick', { participantId: x.ids[1] })
    expect(x.s.jogo!.resultado).toEqual({ vencedor: x.ids[0], motivo: 'saidas' })
    expect(x.prova.anulada).toBe(true)
    expect(M.hasPlayer(x.s, x.ids[1])).toBe(false)
    expect(M.playerKey(x.s, x.ids[1])).toBeNull()
    expect(rejogar(x.s.jogo!).ok).toBe(true)
  })
})

describe('anfitrião', () => {
  test('a pausa entra no fim da prova e pára os 60 segundos', () => {
    const x = new Sala()
    x.host('start')
    x.prontos()
    x.host('pause')
    expect(x.s.fase?.tipo).toBe('prova')
    x.ganha(0)
    x.cai(1)
    x.anda(RESULTADO_MS)
    expect(x.s.fase?.tipo).toBe('pausa')
    x.anda(300_000)
    expect(M.isFinished(x.s)).toBe(false)
    x.host('resume')
    expect(x.s.fase?.tipo).toBe('espera')
    x.anda(50_000)
    expect(M.isFinished(x.s)).toBe(false)
    x.volta(1)
    expect(x.s.fase?.tipo).toBe('contagem')
  })
  test('terminar a meio deixa o jogo sem vencedor', () => {
    const x = new Sala()
    x.host('start')
    for (let i = 0; i < 4; i++) x.ganha(0)
    x.prontos()
    x.host('end')
    expect(x.s.jogo!.resultado).toEqual({ vencedor: null, motivo: 'anulado' })
    expect(rejogar(x.s.jogo!).ok).toBe(true)
  })
  test('desforra: quando todos os ligados pedem, com um jogo novo', () => {
    const x = new Sala(['Ana', 'Bruno', 'Carla'])
    x.host('start')
    x.host('end')
    const primeiro = x.s.jogo!.id
    x.faz({ role: 'player', playerId: x.ids[0] }, 'player:rematch')
    x.faz({ role: 'player', playerId: x.ids[1] }, 'player:rematch')
    expect(x.s.session.status).toBe('finished')
    x.cai(2) // quem falta foi-se embora
    expect(x.s.session.status).toBe('playing')
    expect(x.s.jogo!.id).not.toBe(primeiro)
    expect(x.s.jogo!.jogadores).toEqual([x.ids[0], x.ids[1]])
    expect(x.s.anteriores.map((j) => j.id)).toEqual([primeiro])
    x.host('end')
    x.volta(2)
    expect(x.host('rematch')?.ok).toBe(true)
    expect(x.s.jogo!.jogadores.length).toBe(3)
  })
})

describe('a app fechou à força', () => {
  const reabre = (x: Sala) => { x.now += 3_600_000; x.s = M.onResume!(x.ctx(), JSON.parse(JSON.stringify(x.s))) }
  test('a prova em curso é anulada e o jogo continua quando voltarem todos', () => {
    const x = new Sala(['Ana', 'Bruno', 'Carla'])
    x.host('start')
    x.ganha(0, 1)
    x.anda(RESULTADO_MS)
    x.prontos()
    x.responde(2)
    reabre(x)
    expect(x.prova.anulada).toBe(true)
    expect(x.s.fase?.tipo).toBe('espera')
    x.volta(0); x.volta(1)
    expect(x.s.fase?.tipo).toBe('espera')
    x.volta(2)
    expect(x.s.fase?.tipo).toBe('contagem')
    expect(x.ve(2).jogadores.map((j) => j.pontos)).toEqual([2, 1, 0])
    for (let i = 0; i < 5 && !M.isFinished(x.s); i++) { x.ganha(0, 1); x.anda(RESULTADO_MS) }
    expect(rejogar(x.s.jogo!)).toMatchObject({ ok: true, resultado: { vencedor: x.ids[0] } })
  })
  test('quem não volta em 60 segundos sai, e os outros continuam', () => {
    const x = new Sala(['Ana', 'Bruno', 'Carla'])
    x.host('start')
    x.ganha(0, 1)
    reabre(x)
    x.volta(0); x.volta(1)
    x.anda(SAIDA_MS)
    expect(x.s.fase?.tipo).toBe('contagem')
    expect(x.s.jogo!.saidas.map((s) => s.jogador)).toEqual([x.ids[2]])
  })
  test('na sala de espera, quem não volta sai da lista', () => {
    const x = new Sala()
    reabre(x)
    x.volta(0)
    x.anda(SAIDA_MS)
    expect(x.s.jogadores.map((j) => j.id)).toEqual([x.ids[0]])
  })
})

describe('jogos a valer pontos', () => {
  const config = { ligado: true, vitoria_xp: 30, vitoria_gold: 15, participacao_xp: 10, participacao_gold: 5, max_por_dia: 3 }
  const conta = (id: string, nome: string, extra = {}) => ({ id, nome, classe: null, nucleo: { id: `n-${id}`, nome: id === 'c1' ? 'Desbravadores de Braga' : 'Desbravadores do Porto' }, ganhaPontos: true, motivo: null, motivoTexto: null, ...extra })
  const c1 = conta('c1', 'Lara G.'), c2 = conta('c2', 'Afonso R.')
  const hub = (x: Sala, contas = [c1, c2], cfg: typeof config | null = config) => x.faz({ role: 'system' }, 'system:hub', { config: cfg, contas })
  const entra = (x: Sala, c: object) => { const r = x.faz({ role: 'system' }, 'system:join', { conta: c })!; if (r.participantId) x.ids.push(r.participantId); return r }
  const com = (contas = [c1, c2], convidados: string[] = [], mode?: RoomContext['mode']) => { const x = new Sala(convidados, mode); hub(x, contas); contas.forEach((c) => entra(x, c)); return x }
  /** `i` ganha todas as provas; os outros da lista começam a responder, mas chegam depois. */
  const ganhaTudo = (x: Sala, i: number, ...mais: number[]) => {
    while (x.s.session.status === 'playing') {
      x.prontos()
      for (const k of mais) x.faz({ role: 'player', playerId: x.ids[k] }, 'player:touch', { prova: x.s.jogo!.provas.length })
      x.responde(i)
      x.ate(() => x.s.fase?.tipo !== 'prova')
      x.ate(() => x.s.session.status !== 'playing' || (x.s.fase?.tipo === 'prova' && !x.s.fase.aVista))
    }
  }

  test('vale com duas contas e o VanaDuelo ligado; a sala diz sempre porquê', () => {
    const x = new Sala([])
    expect(valePontos(x.s.config, 2)).toMatchObject({ vale: false, texto: expect.stringContaining('internet') })
    hub(x)
    entra(x, c1)
    expect(x.ve(0).proximo).toMatchObject({ vale: false, texto: expect.stringContaining('falta mais uma conta') })
    expect(entra(x, c1)?.error).toMatch(/já está nesta sala/)
    entra(x, c2)
    expect(x.ve(0)).toMatchObject({ vale: true, proximo: { vale: true, texto: expect.stringContaining('30 XP e 15 Gold') } })
    hub(x, [c1, c2], { ...config, ligado: false })
    expect(x.ve(0).proximo).toMatchObject({ vale: false, texto: expect.stringContaining('ainda não dá pontos') })
    hub(x, [c1])
    expect(x.ve(0).proximo.vale).toBe(false) // desligada no hub enquanto esperava
  })

  test('o modo Comunidade nunca vale, mesmo com contas', () => {
    const x = com([c1, c2], [], 'community')
    x.host('start')
    ganhaTudo(x, 0)
    expect(M.finishedDuels!(x.s)).toEqual([])
    expect(viewFor(x.s, { playerId: x.ids[0] }, 'community')).toMatchObject({ vale: false, premio: null, convite: false })
  })

  test('o registo sai com as contas e sem nomes; os convidados ficam de fora das contas', () => {
    const x = com([c1, c2], ['Zé'])
    x.host('start')
    expect(M.finishedDuels!(x.s)).toEqual([])
    ganhaTudo(x, 1, 2)
    const [d, ...mais] = M.finishedDuels!(x.s)
    expect(mais).toEqual([])
    expect(d.contas).toEqual({ [x.ids[1]]: 'c1', [x.ids[2]]: 'c2' })
    expect(JSON.stringify(d)).not.toMatch(/Zé|Lara|Afonso/)
    expect(rejogar(d.jogo as never)).toMatchObject({ ok: true, resultado: { vencedor: x.ids[1] } })
    expect(x.ve(1).premio).toEqual({ tom: 'bom', texto: 'Até 30 XP e 15 Gold. O hub confirma quando houver internet.' })
    expect(x.ve(0)).toMatchObject({ convite: true, premio: { tom: 'neutro', texto: expect.stringContaining('valia até 30 XP e 15 Gold') } })
    // A resposta do hub aparece e o jogo deixa de estar por enviar.
    x.faz({ role: 'system' }, 'system:answer', { jogo: d.jogo.id, resposta: { contas: [{ conta: 'c1', xp: 30, gold: 15, motivoTexto: null }, { conta: 'c2', xp: 0, gold: 0, motivoTexto: 'Já tinha chegado ao máximo.' }] } })
    expect(x.ve(1).premio?.texto).toContain('confirmou: 30 XP e 15 Gold')
    expect(x.ve(2).premio?.texto).toBe('Desta vez não há pontos. Já tinha chegado ao máximo.')
    expect(M.finishedDuels!(x.s)).toEqual([])
    // Nenhum ecrã recebe o id das contas.
    expect(JSON.stringify([x.ve(0), x.ve(1), viewFor(x.s, 'presentation'), viewFor(x.s, 'control')])).not.toMatch(/"c1"|"c2"/)
  })

  test('quem entrou sem conta passa a usá-la na desforra; a meio de um jogo não', () => {
    const x = com([c1], ['Bruno'])
    x.host('start')
    expect(x.ve(0).vale).toBe(false)
    const usar = (c: object) => x.faz({ role: 'system' }, 'system:account', { participantId: x.ids[0], conta: c })
    expect(usar(c2)?.error).toMatch(/fim do jogo/)
    ganhaTudo(x, 1)
    expect(x.ve(1).premio).toBeNull()
    hub(x)
    expect(usar(c1)?.error).toMatch(/já está/)
    expect(usar(c2)?.ok).toBe(true)
    expect(x.ve(0)).toMatchObject({ vale: false, proximo: { vale: true }, convite: false, me: { nome: 'Afonso R.' } })
    x.host('rematch')
    expect(x.ve(0).vale).toBe(true)
    ganhaTudo(x, 0, 1)
    expect(M.finishedDuels!(x.s).map((d) => d.jogo.id)).toEqual([x.s.jogo!.id])
  })

  test('uma conta removida a meio não estraga o jogo, mas já não conta na desforra', () => {
    const x = com()
    x.host('start')
    hub(x, [c1])
    ganhaTudo(x, 0, 1)
    expect(Object.values(M.finishedDuels!(x.s)[0].contas)).toEqual(['c1', 'c2'])
    expect(x.ve(0).proximo.vale).toBe(false)
  })

  test('o mesmo nome curto em dois clubes: o segundo mostra o núcleo', () => {
    const x = com([c1, conta('c2', 'lara g.'), conta('c3', 'Lara G.')])
    expect(x.s.jogadores.map((j) => j.nome)).toEqual(['Lara G.', 'lara g. (Porto)', 'Lara G. (Porto) 2'])
  })

  test('depois de fechar à força, o jogo continua a valer', () => {
    const x = com()
    x.host('start')
    x.ganha(0)
    x.s = M.onResume!(x.ctx(), JSON.parse(JSON.stringify(x.s)))
    x.volta(0); x.volta(1)
    ganhaTudo(x, 0, 1)
    expect(M.finishedDuels!(x.s)).toHaveLength(1)
  })

  test('o que se diz a cada um no fim', () => {
    const x = com()
    x.host('start')
    ganhaTudo(x, 0, 1)
    const jogo = x.s.jogo!
    const diz = (i: number, c: object, r?: never) => textoPremio({ jogo, eu: x.ids[i], conta: { id: 'c', nucleo: '', ganhaPontos: true, motivoTexto: null, porInvestir: false, ...c }, config, resposta: r })?.texto
    expect(diz(1, {})).toBe('Até 10 XP e 5 Gold por teres participado. O hub confirma quando houver internet.')
    const porInvestir = { ganhaPontos: false, porInvestir: true, motivoTexto: 'Só os investidos ganham XP e Gold.' }
    expect(diz(0, porInvestir)).toBe('Se já fosses investido, podias levar 30 XP e 15 Gold.')
    expect(diz(1, porInvestir)).toBe('Se já fosses investido, podias levar 10 XP e 5 Gold só por participares.')
    expect(diz(0, { ganhaPontos: false, motivoTexto: 'Os coordenadores jogam sem ganhar pontos.' })).toBe('Os coordenadores jogam sem ganhar pontos.')
    expect(diz(0, {}, { recusado: 'O jogo foi há mais de 30 dias.' } as never)).toContain('não aceitou')
    expect([premio(30, 0), premio(0, 5), premio(0, 0)]).toEqual(['30 XP', '5 Gold', null])
  })

  test('quem mal respondeu fica a saber', () => {
    const x = com()
    x.host('start')
    ganhaTudo(x, 0)
    expect(x.ve(1).premio?.texto).toContain('pelo menos metade das provas')
    x.host('rematch')
    x.host('end')
    expect(x.ve(0).premio?.texto).toBe('Um jogo anulado não dá pontos.')
  })
})
