/** Peças partilhadas pelos ecrãs do VanaDuelo (jogador, comando e projetor). */
import { useEffect, useState } from 'react'
import { WifiOff, LogOut, Trophy } from 'lucide-react'
import { serverNow, useRoom } from '@app/renderer/lib/room'
import type { VDJogadorView, VDView } from '../server'
import { PONTOS_PARA_GANHAR } from '../regras'

export const LOGO = '/images/VanaDuelo.svg'
export const fundo = 'bg-gradient-to-br from-indigo-950 via-slate-950 to-orange-950'

export function useVista() {
  const { msg } = useRoom()
  return { msg, vista: (msg?.view as VDView | undefined) ?? null }
}

/** O relógio do servidor, a atualizar o ecrã. */
export function useAgora(ms = 100) {
  const [agora, setAgora] = useState(serverNow)
  useEffect(() => {
    const t = setInterval(() => setAgora(serverNow()), ms)
    return () => clearInterval(t)
  }, [ms])
  return agora
}

export const nomeDe = (v: VDView, id: string | null | undefined) => v.jogadores.find((j) => j.id === id)?.nome ?? '—'

/** Quem joga, do 1.º para o último (quem ganhou vem à frente, mesmo com os mesmos pontos). */
export function classificacao(v: VDView): VDJogadorView[] {
  const ganhou = (j: VDJogadorView) => Number(v.resultado?.vencedor === j.id)
  return v.jogadores.filter((j) => j.joga).sort((a, b) => ganhou(b) - ganhou(a) || Number(a.saiu) - Number(b.saiu) || b.pontos - a.pontos)
}

export function Placar({ vista, grande = false }: { vista: VDView; grande?: boolean }) {
  return (
    <ul className={`w-full flex flex-col text-left ${grande ? 'gap-2.5' : 'gap-1.5'}`}>
      {classificacao(vista).map((j) => (
        <li key={j.id} className={`flex items-center gap-3 rounded-xl text-white ${j.id === vista.me?.id ? 'bg-white/25' : 'bg-white/10'} ${grande ? 'px-5 py-3 text-2xl' : 'px-3 py-2 text-base'}`}>
          <span className={`flex-1 min-w-0 truncate font-bold ${j.saiu ? 'line-through opacity-70' : ''}`}>{j.nome}{j.id === vista.me?.id && ' (tu)'}</span>
          {vista.resultado?.vencedor === j.id && <Trophy className="w-5 h-5 text-amber-300 flex-shrink-0" aria-label="Venceu" />}
          {j.saiu
            ? <span className="flex items-center gap-1 text-xs font-semibold flex-shrink-0"><LogOut className="w-3.5 h-3.5" /> saiu</span>
            : !j.ligado && <span className="flex items-center gap-1 text-xs font-semibold text-amber-200 flex-shrink-0"><WifiOff className="w-3.5 h-3.5" /> sem ligação</span>}
          <span className="font-black tabular-nums flex-shrink-0">{j.pontos}<span className="sr-only"> pontos</span></span>
        </li>
      ))}
    </ul>
  )
}

/** Quanto tempo falta na prova: barra e segundos. */
export function Tempo({ inicio, duracaoMs, grande = false }: { inicio: number; duracaoMs: number; grande?: boolean }) {
  const falta = Math.min(duracaoMs, Math.max(0, inicio + duracaoMs - useAgora()))
  return (
    <div className="w-full flex items-center gap-3" role="timer">
      <div className={`flex-1 rounded-full bg-white/20 overflow-hidden ${grande ? 'h-5' : 'h-2.5'}`}>
        <div className={`h-full rounded-full ${falta < 4000 ? 'bg-red-400' : 'bg-white'}`} style={{ width: `${(falta / duracaoMs) * 100}%` }} />
      </div>
      <span className={`font-black text-white tabular-nums text-right ${grande ? 'text-4xl w-16' : 'text-lg w-7'}`}>{Math.ceil(falta / 1000)}</span>
    </div>
  )
}

/** O próximo jogo vale pontos ou é a brincar, e porquê. */
export const Vale = ({ vale, texto, grande = false }: { vale: boolean; texto: string; grande?: boolean }) => (
  <p role="status" className={`rounded-2xl font-semibold text-balance ${vale ? 'bg-emerald-400 text-emerald-950' : 'bg-white/10 text-white'} ${grande ? 'px-6 py-4 text-2xl' : 'px-4 py-3 text-sm text-center'}`}>{texto}</p>
)

/** 3, 2, 1 */
export function Contagem({ ate, grande = false }: { ate: number; grande?: boolean }) {
  const n = Math.min(3, Math.max(1, Math.ceil((ate - useAgora()) / 1000)))
  return <p key={n} className={`font-black text-white leading-none tabular-nums motion-safe:animate-in motion-safe:zoom-in-50 duration-300 ${grande ? 'text-[16rem]' : 'text-[9rem]'}`}>{n}</p>
}

/** Porque é que o jogo está parado. */
export function textoParado(v: VDView): { titulo: string; texto: string } {
  if (v.fase?.tipo === 'pausa') return { titulo: 'Jogo em pausa', texto: 'O anfitrião volta a começar quando quiser.' }
  const faltam = v.jogadores.filter((j) => j.joga && !j.saiu && !j.ligado).map((j) => j.nome)
  const quem = faltam.length > 1 ? `${faltam.slice(0, -1).join(', ')} e ${faltam[faltam.length - 1]} ficaram` : `${faltam[0] ?? 'Alguém'} ficou`
  return { titulo: 'À espera de quem falta', texto: `${quem} sem ligação. Ao fim de 60 segundos conta como saída.` }
}

/** Como acabou o jogo, em duas linhas. */
export function textoFim(v: VDView): { titulo: string; texto: string } {
  const r = v.resultado
  if (!r) return { titulo: '', texto: '' }
  if (r.motivo === 'empate') return { titulo: 'Empate!', texto: 'Ninguém acertou nos 5 desempates. Não há vencedor.' }
  if (r.motivo === 'anulado') {
    return { titulo: 'Jogo anulado', texto: v.terminado ? 'O anfitrião terminou-o a meio. Não há vencedor.' : 'Os outros saíram antes de haver 3 provas feitas. Não há vencedor.' }
  }
  const pontos = v.jogadores.find((j) => j.id === r.vencedor)?.pontos ?? 0
  return {
    titulo: r.vencedor === v.me?.id ? 'Ganhaste!' : `Ganhou ${nomeDe(v, r.vencedor)}`,
    texto: r.motivo === 'saidas' ? 'Os outros jogadores saíram.'
      : r.motivo === 'desempate' ? 'Foi decidido no desempate.'
      : pontos >= PONTOS_PARA_GANHAR ? `Chegou aos ${PONTOS_PARA_GANHAR} pontos.`.replace('Chegou', r.vencedor === v.me?.id ? 'Chegaste' : 'Chegou')
      : 'Tinha mais pontos ao fim de 15 provas.'.replace('Tinha', r.vencedor === v.me?.id ? 'Tinhas' : 'Tinha'),
  }
}

/** A última prova: quem acertou, por ordem de chegada. */
export function QuemAcertou({ vista, grande = false }: { vista: VDView; grande?: boolean }) {
  const p = vista.prova
  if (!p) return null
  if (p.acertaram.length === 0) return p.acabou ? <p className={`text-center text-white/80 font-bold ${grande ? 'text-2xl' : 'text-base'}`}>Ninguém acertou.</p> : null
  return (
    <ul className={`flex flex-wrap justify-center ${grande ? 'gap-3' : 'gap-2'}`}>
      {p.acertaram.map((a, i) => (
        <li key={a.id} className={`rounded-full bg-emerald-400 text-slate-950 font-black ${grande ? 'px-5 py-2.5 text-xl' : 'px-3 py-1.5 text-sm'}`}>
          {i + 1}.º {nomeDe(vista, a.id)} · {(a.ms / 1000).toFixed(1).replace('.', ',')} s{a.pontos > 0 && ` · +${a.pontos}`}
        </li>
      ))}
    </ul>
  )
}
