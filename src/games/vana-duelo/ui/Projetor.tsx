/** O ecrã grande (opcional): a prova, o marcador e quem acertou. */
import { useNavigate } from 'react-router'
import { QRCodeSVG } from 'qrcode.react'
import { Hourglass, Pause, Smartphone } from 'lucide-react'
import { CinematicPodium } from '@/components/game-podium/CinematicPodium'
import { hostBridge } from '@app/renderer/lib/host'
import { ON_ANDROID } from '@app/shared/device'
import { COMO_SE_JOGA } from '../perguntas'
import type { VDView } from '../server'
import { ecra } from './provas'
import { Contagem, LOGO, Placar, QuemAcertou, Tempo, Vale, classificacao, fundo, nomeDe, textoFim, textoParado } from './partes'

export function Projetor({ vista, pin, lanBase }: { vista: VDView; pin: string; lanBase: string }) {
  const navigate = useNavigate()
  const { fase, prova, proxima, session } = vista

  if (session.status === 'lobby') {
    return (
      <div className={`h-[100dvh] ${fundo} text-white flex items-center justify-center gap-16 px-16`}>
        <div className="flex flex-col items-center gap-6">
          <div className="bg-white rounded-3xl p-6"><QRCodeSVG value={`${lanBase}/play?pin=${pin}`} size={320} style={{ width: 'min(320px, 40vh)', height: 'auto' }} /></div>
          <p className="text-7xl font-black tabular-nums tracking-wider">{pin}</p>
          <p className="text-xl text-white/85">em {lanBase.replace(/^https?:\/\//, '')}/play</p>
        </div>
        <div className="flex-1 max-w-2xl space-y-6">
          <div className="flex items-center gap-5"><img src={LOGO} alt="" className="w-28 h-28" /><h1 className="text-7xl font-black">VanaDuelo</h1></div>
          <p className="text-2xl text-white/90 text-balance">Provas rápidas, iguais para todos e ao mesmo tempo. Ganha quem chegar primeiro aos 5 pontos.</p>
          <Vale {...vista.proximo} grande />
          <p className="text-2xl font-black">Jogadores: {vista.jogadores.length} de {vista.maximo}</p>
          <ul className="flex flex-wrap gap-3">
            {vista.jogadores.map((j) => <li key={j.id} className="rounded-full bg-white/15 px-6 py-3 text-2xl font-bold">{j.nome}</li>)}
          </ul>
          {!ON_ANDROID && hostBridge() && (
            <button onClick={() => navigate('?ver=jogar')} className="flex items-center gap-2 rounded-2xl bg-orange-400 text-slate-950 font-black text-xl px-6 py-4"><Smartphone className="w-6 h-6" /> Jogar neste PC</button>
          )}
        </div>
      </div>
    )
  }

  if (session.status === 'finished') {
    const { titulo, texto } = textoFim(vista)
    if (vista.resultado?.vencedor) {
      return (
        <CinematicPodium
          key={vista.jogoN}
          entries={classificacao(vista).filter((j) => !j.saiu).map((j) => ({ id: j.id, name: j.nome, points: j.pontos }))}
          backgroundClassName={fundo}
          ringOffsetClassName="ring-offset-slate-950"
          formatPoints={(n) => `${n} ${n === 1 ? 'ponto' : 'pontos'}`}
        />
      )
    }
    return (
      <div className={`h-[100dvh] ${fundo} text-white flex flex-col items-center justify-center gap-8 px-16`}>
        <h1 className="text-8xl font-black">{titulo}</h1>
        <p className="text-3xl text-white/90 text-center">{texto}</p>
        <div className="w-full max-w-3xl"><Placar vista={vista} grande /></div>
      </div>
    )
  }

  const Mostra = prova ? ecra(prova.tipo).Mostra : null
  const parado = fase?.tipo === 'espera' || fase?.tipo === 'pausa' ? textoParado(vista) : null
  return (
    <div className={`h-[100dvh] ${fundo} text-white flex flex-col gap-6 px-12 py-8`}>
      <header className="flex items-center gap-6">
        <img src={LOGO} alt="" className="w-16 h-16" />
        <h1 className="text-4xl font-black whitespace-nowrap">
          {prova ? `${prova.desempate ? 'Desempate' : `Prova ${prova.n}`} · ${prova.nome}` : proxima ? (proxima.desempate ? 'Desempate' : `Prova ${proxima.n}`) : 'VanaDuelo'}
        </h1>
        {fase?.tipo === 'prova' && prova && <Tempo inicio={prova.inicio} duracaoMs={prova.duracaoMs} grande />}
      </header>
      <div className="flex-1 min-h-0 flex gap-12">
        <main className="flex-1 min-w-0 flex flex-col items-center justify-center gap-8">
          {fase?.tipo === 'contagem' && proxima && (
            <>
              <p className="text-7xl font-black">{proxima.nome}</p>
              <p className="text-3xl text-white/90 text-center text-balance">{proxima.desempate ? `Só entre ${proxima.jogadores.map((id) => nomeDe(vista, id)).join(' e ')}. ` : ''}{COMO_SE_JOGA[proxima.tipo]}</p>
              <Contagem ate={fase.ate} grande />
            </>
          )}
          {prova && Mostra && <Mostra pergunta={prova.pergunta} solucao={prova.solucao} grande />}
          {parado && (
            <>
              {fase?.tipo === 'pausa' ? <Pause className="w-28 h-28" aria-hidden /> : <Hourglass className="w-28 h-28" aria-hidden />}
              <p className="text-6xl font-black text-center">{parado.titulo}</p>
              <p className="text-3xl text-white/90 text-center text-balance">{parado.texto}</p>
            </>
          )}
        </main>
        <aside className="w-[26rem] flex-shrink-0 flex flex-col justify-center gap-6"><Placar vista={vista} grande /><QuemAcertou vista={vista} grande /></aside>
      </div>
    </div>
  )
}
