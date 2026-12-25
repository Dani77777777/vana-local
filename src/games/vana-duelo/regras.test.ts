import { describe, expect, test } from 'bun:test'
import {
  BLOQUEIO_MS, MAX_DESEMPATES, MAX_PROVAS, PALAVRAS_MORSE, PROVAS, TIPOS, TOLERANCIA, TOTAL_NOS, VERSAO_REGRAS,
  avaliar, gerarProva, participacao, pontuacao, provaAcabou, recusa, regra, rejogar, sementeDaProva, tipoDaProva,
  type Nivel, type RegistoJogo, type RegistoProva, type TipoProva,
} from './regras'
import { NOS } from './nos'
import exemplos from './exemplos.json'

const J = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const errada: Record<TipoProva, (d: any) => unknown> = {
  bussola: (d) => (d.ponto * 22.5 + 90) % 360,
  morse: (d) => (d.certa + 1) % 4,
  nos: (d) => [...PROVAS.nos.solucao(d)].reverse(),
  livros: (d) => [...PROVAS.livros.solucao(d)].reverse(),
  pegadas: (d) => [...d.caminho].reverse(),
}

/** Joga à mão: em cada prova diz-se quem acerta, por ordem; os outros não respondem. */
class Mesa {
  jogo: RegistoJogo
  agora = 1_000_000
  constructor(n: number, semente = 'semente') {
    this.jogo = { versaoRegras: VERSAO_REGRAS, id: 'jogo', semente, inicio: this.agora, fim: null, jogadores: J.slice(0, n), provas: [], saidas: [], resultado: null }
  }
  prova(certos: string[] = [], anulada = false) {
    const a = avaliar(this.jogo)
    if (a.acabou) throw new Error('já acabou')
    const i = this.jogo.provas.length
    const tipo = tipoDaProva(this.jogo.semente, i)
    const semente = sementeDaProva(this.jogo.semente, i)
    const p: RegistoProva = { tipo, semente, nivel: a.proxima.nivel, desempate: a.proxima.desempate, jogadores: a.proxima.jogadores, inicio: (this.agora += 6000), respostas: [], mexeram: [], fim: null }
    const dados = gerarProva(tipo, semente, p.nivel)
    let ms = 4000
    for (const jogador of certos) p.respostas.push({ jogador, ms: (ms += 100), valor: regra(tipo).solucao(dados), certa: true })
    p.fim = provaAcabou(p, ms, []) ? ms : PROVAS[tipo].duracaoMs + 150
    if (anulada) p.anulada = true
    this.agora += p.fim
    this.jogo.provas.push(p)
    return this
  }
  sai(jogador: string) { this.jogo.saidas.push({ jogador, provas: this.jogo.provas.length, em: this.agora }); return this }
  fim() {
    const a = avaliar(this.jogo)
    if (!a.acabou) throw new Error('ainda não acabou')
    this.jogo.resultado = a.resultado
    this.jogo.fim = this.agora
    return a.resultado
  }
}

describe('provas', () => {
  test('a mesma semente dá sempre a mesma prova, e há solução em todas', () => {
    for (let s = 0; s < 300; s++) for (let i = 0; i < 20; i++) {
      const tipo = tipoDaProva(`s${s}`, i)
      for (const nivel of [1, 2] as Nivel[]) {
        const semente = sementeDaProva(`s${s}`, i)
        const d = gerarProva(tipo, semente, nivel)
        expect(gerarProva(tipo, semente, nivel)).toEqual(d)
        const r = regra(tipo)
        const v = r.ler(r.solucao(d), d)
        expect(v).not.toBeNull()
        expect(r.certa(d, v)).toBe(true)
        const e = r.ler(errada[tipo](d), d)
        expect(e).not.toBeNull()
        expect(r.certa(d, e)).toBe(false)
      }
    }
  })

  test('valores fixos: se mudarem, as cópias divergiram e é preciso subir VERSAO_REGRAS', () => {
    const tipos = Array.from({ length: 10 }, (_, i) => tipoDaProva('exemplo', i))
    const provas = tipos.map((t, i) => gerarProva(t, sementeDaProva('exemplo', i), i < 5 ? 1 : 2))
    expect({ tipos, provas }).toMatchSnapshot()
  })

  test('cada grupo de 5 tem todos os tipos e nunca há dois iguais seguidos', () => {
    for (let s = 0; s < 500; s++) {
      const tipos = Array.from({ length: 25 }, (_, i) => tipoDaProva(`t${s}`, i))
      for (let g = 0; g < 5; g++) expect(new Set(tipos.slice(g * 5, g * 5 + 5)).size).toBe(TIPOS.length)
      expect(tipos.some((t, i) => i > 0 && t === tipos[i - 1])).toBe(false)
    }
  })

  test('as provas de ordem nunca aparecem já resolvidas', () => {
    for (let s = 0; s < 2000; s++) for (const nivel of [1, 2] as Nivel[]) {
      expect(gerarProva('nos', `n${s}#0`, nivel).ordem).not.toEqual([0, 1, 2, 3])
      const { livros } = gerarProva('livros', `l${s}#0`, nivel)
      expect(new Set(livros).size).toBe(4)
      expect(livros.every((l) => l >= 1 && l <= 66)).toBe(true)
      expect(livros).not.toEqual([...livros].sort((a, b) => a - b))
    }
  })

  test('morse: 4 opções diferentes do mesmo tamanho', () => {
    for (let s = 0; s < 1000; s++) for (const nivel of [1, 2] as Nivel[]) {
      const { opcoes } = gerarProva('morse', `m${s}#${s % 20}`, nivel)
      expect(new Set(opcoes).size).toBe(4)
      expect(new Set(opcoes.map((o) => o.length)).size).toBe(1)
      expect(opcoes[0].length).toBeGreaterThanOrEqual(nivel === 1 ? 3 : 4)
    }
    expect(PALAVRAS_MORSE.every((p) => /^[A-Z]{3,5}$/.test(p))).toBe(true)
    expect(new Set(PALAVRAS_MORSE).size).toBe(36)
  })

  test('pegadas: casas vizinhas, sem repetir', () => {
    for (let s = 0; s < 1000; s++) for (const nivel of [1, 2] as Nivel[]) {
      const { lado, caminho } = gerarProva('pegadas', `p${s}#0`, nivel)
      expect(caminho.length).toBe(nivel === 1 ? 5 : 7)
      expect(new Set(caminho).size).toBe(caminho.length)
      caminho.slice(1).forEach((c, i) => {
        const a = caminho[i]
        expect(Math.abs((c % lado) - (a % lado)) + Math.abs(Math.floor(c / lado) - Math.floor(a / lado))).toBe(1)
      })
    }
  })

  test('bússola: a tolerância dá a volta ao norte e nunca chega à direção do lado', () => {
    const d = { ponto: 15, direcoes: 16 as const } // 337,5°
    expect(PROVAS.bussola.certa(d, 345.5)).toBe(true)
    expect(PROVAS.bussola.certa(d, 345.6)).toBe(false)
    expect(PROVAS.bussola.certa({ ponto: 0, direcoes: 8 }, 350)).toBe(true)
    expect(PROVAS.bussola.certa({ ponto: 0, direcoes: 8 }, 360)).toBe(true)
    expect(TOLERANCIA[8]).toBeLessThan(22.5)
    expect(TOLERANCIA[16]).toBeLessThan(11.25)
  })

  test('respostas com formato inválido', () => {
    const nos = gerarProva('nos', 'x#0', 1)
    for (const v of [null, 'abc', [0, 1, 2], [0, 1, 2, 2], [0, 1, 2, 4], [0, 1, 2, 1.5], { length: 4 }]) expect(PROVAS.nos.ler(v, nos)).toBeNull()
    for (const v of [NaN, Infinity, -1, 361, '90', null]) expect(PROVAS.bussola.ler(v, { ponto: 2, direcoes: 8 })).toBeNull()
    for (const v of [4, -1, 0.5, '1', null]) expect(PROVAS.morse.ler(v, gerarProva('morse', 'x#0', 1))).toBeNull()
  })

  test('há os nós que as regras esperam, todos com passos diferentes', () => {
    expect(NOS.length).toBe(TOTAL_NOS)
    for (const n of NOS) expect(new Set(n.passos).size).toBe(4)
  })
})

describe('respostas', () => {
  const prova = (tipo: TipoProva, jogadores = ['a', 'b']): RegistoProva => ({ tipo, semente: 'x#0', nivel: 1, desempate: false, jogadores, inicio: 0, respostas: [], mexeram: [], fim: null })
  test('errar numa prova de escolha põe fora; nas outras bloqueia 2 segundos', () => {
    const m = prova('morse')
    m.respostas.push({ jogador: 'a', ms: 1000, valor: 0, certa: false })
    expect(recusa(m, 'a', 9000)).toMatch(/fora/)
    expect(recusa(m, 'b', 9000)).toBeNull()
    expect(provaAcabou(m, 9000, [])).toBe(false)
    expect(provaAcabou(m, 9000, ['b'])).toBe(true)
    const l = prova('livros')
    l.respostas.push({ jogador: 'a', ms: 1000, valor: [], certa: false })
    expect(recusa(l, 'a', 1000 + BLOQUEIO_MS - 1)).toMatch(/Espera/)
    expect(recusa(l, 'a', 1000 + BLOQUEIO_MS)).toBeNull()
  })
  test('nas pegadas só se responde depois de o caminho desaparecer; fora do tempo não conta', () => {
    expect(recusa(prova('pegadas'), 'a', 2999)).toMatch(/caminho/)
    expect(recusa(prova('pegadas'), 'a', 3000)).toBeNull()
    expect(recusa(prova('pegadas'), 'a', 18_000)).toMatch(/acabou/)
    expect(recusa(prova('nos'), 'z', 100)).toMatch(/Não estás/)
  })
})

describe('pontuação e fim', () => {
  test('com 2: um ponto para o primeiro, ganha quem chega a 5', () => {
    const m = new Mesa(2)
    m.prova(['a']).prova(['b']).prova(['a']).prova().prova(['a']).prova(['a'])
    expect(pontuacao(m.jogo)).toEqual({ a: 4, b: 1 })
    expect(avaliar(m.jogo).acabou).toBe(false)
    m.prova(['a'])
    expect(m.fim()).toEqual({ vencedor: 'a', motivo: 'pontos' })
    expect(rejogar(m.jogo)).toEqual({ ok: true, resultado: { vencedor: 'a', motivo: 'pontos' }, pontos: { a: 5, b: 1 } })
  })

  test('com 8: 2 para o primeiro e 1 para o segundo', () => {
    const m = new Mesa(8)
    m.prova(['h', 'a']).prova(['h', 'b']).prova(['c', 'h'])
    expect(m.fim()).toEqual({ vencedor: 'h', motivo: 'pontos' })
    expect(pontuacao(m.jogo)).toMatchObject({ h: 5, a: 1, b: 1, c: 2, d: 0 })
    expect(rejogar(m.jogo).ok).toBe(true)
  })

  test('dois passam dos 5 na mesma prova: ganha quem tem mais', () => {
    const m = new Mesa(3).prova(['a', 'b']).prova(['a', 'b']).prova(['b', 'c']).prova(['a', 'b'])
    expect(pontuacao(m.jogo)).toEqual({ a: 6, b: 5, c: 1 })
    expect(m.fim().vencedor).toBe('a')
  })

  test('empate a 5: desempata-se só entre os empatados, e ganha o primeiro a acertar', () => {
    const m = new Mesa(3).prova(['b', 'a']).prova(['b', 'a']).prova(['c', 'a']).prova(['a', 'b'])
    expect(pontuacao(m.jogo)).toEqual({ a: 5, b: 5, c: 2 })
    expect(avaliar(m.jogo)).toEqual({ acabou: false, proxima: { jogadores: ['a', 'b'], desempate: true, nivel: 2 } })
    m.prova().prova(['b'])
    expect(m.fim()).toEqual({ vencedor: 'b', motivo: 'desempate' })
    expect(rejogar(m.jogo)).toMatchObject({ ok: true, pontos: { a: 5, b: 5, c: 2 } })
  })

  test('15 provas: ganha quem tem mais; sem ninguém acertar 5 desempates, fica empate', () => {
    const m = new Mesa(2)
    for (let i = 0; i < MAX_PROVAS; i++) m.prova(i === 3 ? ['b'] : [])
    expect(m.fim()).toEqual({ vencedor: 'b', motivo: 'pontos' })
    const e = new Mesa(4)
    for (let i = 0; i < MAX_PROVAS; i++) e.prova()
    for (let i = 0; i < MAX_DESEMPATES; i++) {
      expect(avaliar(e.jogo)).toMatchObject({ acabou: false, proxima: { desempate: true } })
      e.prova()
    }
    expect(e.fim()).toEqual({ vencedor: null, motivo: 'empate' })
    expect(rejogar(e.jogo).ok).toBe(true)
  })

  test('as provas anuladas não contam, nem para o limite nem para os pontos', () => {
    const m = new Mesa(2).prova(['a'], true)
    expect(pontuacao(m.jogo)).toEqual({ a: 0, b: 0 })
    for (let i = 0; i < 5; i++) m.prova(['b'])
    expect(m.fim().vencedor).toBe('b')
    expect(rejogar(m.jogo).ok).toBe(true)
  })
})

test('participação: o primeiro toque conta como resposta; as provas anuladas não contam', () => {
  const m = new Mesa(3).prova(['a', 'b']).prova(['a', 'b']).prova(['a'], true)
  m.jogo.provas[0].mexeram.push('c', 'a')
  m.jogo.provas[2].mexeram.push('c')
  expect(participacao(m.jogo)).toEqual({ a: { esteve: 2, respondeu: 2 }, b: { esteve: 2, respondeu: 2 }, c: { esteve: 2, respondeu: 1 } })
})

describe('saídas', () => {
  test('com menos de 3 provas concluídas o jogo é anulado; com 3 ganha quem fica', () => {
    const m = new Mesa(2).prova(['a']).prova(['a']).sai('a')
    expect(m.fim()).toEqual({ vencedor: null, motivo: 'anulado' })
    const n = new Mesa(2).prova(['a']).prova(['a']).prova(['a']).sai('a')
    expect(n.fim()).toEqual({ vencedor: 'b', motivo: 'saidas' })
    expect(rejogar(n.jogo).ok).toBe(true)
  })
  test('quem sai já não pode ganhar, e com 2 a jogar passa a valer 1 ponto', () => {
    const m = new Mesa(3).prova(['a', 'b']).prova(['a', 'b']).sai('a').prova(['b'])
    expect(pontuacao(m.jogo)).toEqual({ a: 4, b: 3, c: 0 })
    m.prova(['b']).prova(['b'])
    expect(m.fim()).toEqual({ vencedor: 'b', motivo: 'pontos' })
    expect(rejogar(m.jogo).ok).toBe(true)
  })
  test('sai um dos empatados: ganha o outro', () => {
    const y = new Mesa(3).prova(['b', 'a']).prova(['b', 'a']).prova(['c', 'a']).prova(['a', 'b']).prova().sai('b')
    expect(y.fim()).toEqual({ vencedor: 'a', motivo: 'desempate' })
    expect(rejogar(y.jogo).ok).toBe(true)
  })
  test('terminado pelo anfitrião: sem vencedor', () => {
    const m = new Mesa(2)
    for (let i = 0; i < 4; i++) m.prova(['a'])
    m.jogo.terminado = true
    expect(m.fim()).toEqual({ vencedor: null, motivo: 'anulado' })
    expect(rejogar(m.jogo).ok).toBe(true)
  })
})

describe('voltar a jogar recusa um registo alterado', () => {
  const jogo = () => { const m = new Mesa(3).prova(['a', 'b']).prova(['c', 'a']).prova(['a', 'c']); m.fim(); return structuredClone(m.jogo) }
  const casos: Record<string, (j: RegistoJogo) => void> = {
    'outro vencedor': (j) => { j.resultado!.vencedor = 'b' },
    'uma resposta errada dada como certa': (j) => { const p = j.provas[0]; p.respostas[0].valor = errada[p.tipo](gerarProva(p.tipo, p.semente, p.nivel)) },
    'uma resposta trocada de dono': (j) => { j.provas[2].respostas[0].jogador = 'b' },
    'um jogador que não existe': (j) => { j.provas[0].respostas[0].jogador = 'z' },
    'uma prova a menos': (j) => { j.provas.pop() },
    'outra semente': (j) => { j.semente = 'outra' },
    'provas trocadas': (j) => { j.provas.reverse() },
    'tempo fora da prova': (j) => { j.provas[0].respostas[1].ms = 999_999 },
    'a mesma pessoa duas vezes': (j) => { j.jogadores[1] = 'a' },
    'regras de outra versão': (j) => { j.versaoRegras = 99 },
    'um primeiro toque de quem não estava lá': (j) => { j.provas[0].mexeram.push('z') },
    'o mesmo primeiro toque duas vezes': (j) => { j.provas[0].mexeram.push('b', 'b') },
    'acabou antes da última prova': (j) => { j.fim = j.inicio },
    'uma saída inventada': (j) => { j.saidas.push({ jogador: 'b', provas: 0, em: 0 }) },
  }
  test('o original passa', () => expect(rejogar(jogo()).ok).toBe(true))
  for (const [nome, mudar] of Object.entries(casos)) test(nome, () => { const j = jogo(); mudar(j); expect(rejogar(j).ok).toBe(false) })
})

describe('exemplos comuns ao hub (scripts/exemplos-vanaduelo.ts)', () => {
  for (const e of exemplos) test(e.nome, () => {
    const jogo = e.jogo as unknown as RegistoJogo
    expect(rejogar(jogo)).toEqual(e.esperado as ReturnType<typeof rejogar>)
    expect(participacao(jogo)).toEqual(e.participacao as unknown as ReturnType<typeof participacao>)
  })
})
