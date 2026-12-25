// Exemplos de jogos do VanaDuelo, iguais nesta app e no hub (desbravadores-portugal). O hub volta a
// jogar cada jogo com uma cópia de regras.ts: se as duas divergirem, os testes de um lado falham.
//
// Depois de mudar regras.ts:
//   1. bun scripts/exemplos-vanaduelo.ts
//   2. copiar regras.ts e exemplos.json para desbravadores-portugal/lib/vana-duelo/
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  MAX_DESEMPATES, MAX_PROVAS, PROVAS, VERSAO_REGRAS, avaliar, gerarProva, participacao, provaAcabou, regra, rejogar, sementeDaProva, tipoDaProva,
  type RegistoJogo, type RegistoProva,
} from '../src/games/vana-duelo/regras'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOMES = 'abcdefgh'

/** Joga à mão: em cada prova diz-se quem acerta (por ordem) e quem só começou a responder. */
class Mesa {
  jogo: RegistoJogo
  agora = Date.parse('2026-12-25T15:00:00Z')
  constructor(n: number, jogadores: number) {
    this.jogo = { versaoRegras: VERSAO_REGRAS, id: uuid(n), semente: uuid(n), inicio: this.agora, fim: null, jogadores: [...NOMES.slice(0, jogadores)].map((_, i) => uuid(n * 100 + i)), provas: [], saidas: [], resultado: null }
  }
  id = (letra: string) => this.jogo.jogadores[NOMES.indexOf(letra)]
  prova(certos = '', mexeram = '', anulada = false) {
    const a = avaliar(this.jogo)
    if (a.acabou) throw new Error('o jogo já acabou')
    const i = this.jogo.provas.length, tipo = tipoDaProva(this.jogo.semente, i), semente = sementeDaProva(this.jogo.semente, i)
    const p: RegistoProva = { tipo, semente, nivel: a.proxima.nivel, desempate: a.proxima.desempate, jogadores: a.proxima.jogadores, inicio: (this.agora += 6000), respostas: [], mexeram: [...mexeram].map(this.id), fim: null }
    let ms = 4000
    for (const c of certos) p.respostas.push({ jogador: this.id(c), ms: (ms += 100), valor: regra(tipo).solucao(gerarProva(tipo, semente, p.nivel)), certa: true })
    p.fim = provaAcabou(p, ms, []) || anulada ? ms : PROVAS[tipo].duracaoMs + 150
    if (anulada) p.anulada = true
    this.agora += p.fim
    this.jogo.provas.push(p)
    return this
  }
  sai(letra: string) { this.jogo.saidas.push({ jogador: this.id(letra), provas: this.jogo.provas.length, em: this.agora }); return this }
  fim() {
    const a = avaliar(this.jogo)
    if (!a.acabou) throw new Error('o jogo ainda não acabou')
    Object.assign(this.jogo, { resultado: a.resultado, fim: this.agora })
    return this.jogo
  }
}

const dois = () => new Mesa(1, 2).prova('a', 'b').prova('b').prova('a', 'b').prova('', 'ab').prova('a').prova('a', 'b').prova('a', 'b').fim()
const empate = new Mesa(4, 3)
for (let i = 0; i < MAX_PROVAS + MAX_DESEMPATES; i++) empate.prova('', i % 2 ? 'ab' : 'abc')
const terminado = new Mesa(6, 2).prova('a').prova('a')
terminado.jogo.terminado = true
const mudado = (mudar: (j: RegistoJogo) => void) => { const j = structuredClone(dois()); mudar(j); return j }

const jogos: [string, RegistoJogo][] = [
  ['2 jogadores, até aos 5 pontos', dois()],
  ['8 jogadores, 2 pontos para o primeiro e 1 para o segundo', new Mesa(2, 8).prova('ha', 'b').prova('hb').prova('ch', 'defg').fim()],
  ['empate aos 5, resolvido num desempate, com uma prova anulada', new Mesa(3, 3).prova('ba').prova('ba').prova('a', '', true).prova('ca').prova('ab').prova('', 'a').prova('b').fim()],
  ['15 provas e 5 desempates sem ninguém acertar', empate.fim()],
  ['ganha quem fica', new Mesa(5, 2).prova('a').prova('a').prova('a').sai('a').fim()],
  ['terminado a meio pelo anfitrião', terminado.fim()],
  ['adulterado: outro vencedor', mudado((j) => { j.resultado!.vencedor = j.jogadores[1] })],
  ['adulterado: uma resposta trocada de dono', mudado((j) => { j.provas[0].respostas[0].jogador = j.jogadores[1] })],
]
const linhas = jogos.map(([nome, jogo]) => JSON.stringify({ nome, jogo, esperado: rejogar(jogo), participacao: participacao(jogo) }))
writeFileSync(join(import.meta.dir, '../src/games/vana-duelo/exemplos.json'), `[\n${linhas.join(',\n')}\n]\n`)
console.log(`${jogos.length} exemplos guardados.`)
