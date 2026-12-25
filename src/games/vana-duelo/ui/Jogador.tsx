/** O telemóvel de quem joga. Se for o anfitrião a jogar no próprio aparelho, traz também o menu dele. */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Hourglass, MonitorPlay, Pause, RotateCcw, Settings2, Trophy, UserPlus, X } from 'lucide-react'
import { useRoom } from '@app/renderer/lib/room'
import { ON_ANDROID } from '@app/shared/device'
import { vibrate } from '@/utils/vibrate'
import { COMO_SE_JOGA } from '../perguntas'
import type { VDProvaView, VDView } from '../server'
import { ecra } from './provas'
import { Escolher } from './Conta'
import { Botoes, Entrada, ListaJogadores, type Mandar } from './Painel'
import { Contagem, LOGO, Placar, QuemAcertou, Tempo, Vale, fundo, nomeDe, textoFim, textoParado, useAgora } from './partes'

export interface Anfitriao {
  mandar: Mandar
  /** Volta ao comando (Android) ou à apresentação (PC). */
  verSala: () => void
  fechar: () => void
}

function Prova({ prova }: { prova: VDProvaView }) {
  const { action } = useRoom()
  const [aEnviar, setAEnviar] = useState(false)
  const eu = prova.eu!
  const agora = useAgora()
  const espera = eu.bloqueadoAte === null ? 0 : Math.max(0, eu.bloqueadoAte - agora)
  const { Jogador } = ecra(prova.tipo)

  // O primeiro toque diz que está a jogar: conta como resposta, mesmo que outro acerte primeiro.
  const tocou = useRef(false)
  const tocar = () => {
    if (tocou.current || !eu.joga || ('caminho' in prova.pergunta && prova.pergunta.caminho)) return
    tocou.current = true
    action('player:touch', { prova: prova.n }).catch(() => { tocou.current = false })
  }

  const enviar = async (valor: unknown) => {
    if (aEnviar) return
    setAEnviar(true)
    try {
      const r = await action('player:answer', { prova: prova.n, valor })
      if (!r.ok) toast.error(r.error ?? 'A resposta não foi aceite.')
      else vibrate((r.reply as { certa: boolean }).certa ? 80 : [60, 60, 60])
    } catch {
      toast.error('Sem ligação ao jogo. Tenta outra vez.')
    }
    setAEnviar(false)
  }

  return (
    <div className="relative flex-1 min-h-0 flex flex-col gap-3">
      <div className="contents" onPointerDownCapture={tocar} onKeyDownCapture={tocar}>
        <Jogador pergunta={prova.pergunta} parado={aEnviar || espera > 0 || eu.acertou || eu.fora || !eu.joga} tentativa={eu.bloqueadoAte ?? 0} enviar={enviar} />
      </div>
      <div aria-live="polite">
        {eu.acertou ? <Aviso cor="bg-emerald-400 text-slate-950" icone={<Check className="w-6 h-6" />}>Certo! À espera dos outros.</Aviso>
          : eu.fora ? <Aviso cor="bg-red-700 text-white" icone={<X className="w-6 h-6" />}>Errado. Ficas fora desta prova.</Aviso>
          : espera > 0 ? <Aviso cor="bg-red-700 text-white" icone={<X className="w-6 h-6" />}>Errado. Tentas outra vez em {Math.ceil(espera / 1000)} s.</Aviso>
          : !eu.joga ? <Aviso cor="bg-white text-slate-950" icone={<Hourglass className="w-6 h-6" />}>{prova.desempate ? 'Desempate: desta vez só vês.' : 'Estás só a ver.'}</Aviso>
          : null}
      </div>
    </div>
  )
}

/** Por cima do fundo do ecrã, para não empurrar os botões a meio de uma prova. */
const Aviso = ({ cor, icone, children }: { cor: string; icone: React.ReactNode; children: React.ReactNode }) => (
  <p className={`absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 rounded-2xl px-4 py-4 font-black text-lg text-center shadow-2xl ${cor}`}>{icone} {children}</p>
)

function Resultado({ vista, prova }: { vista: VDView; prova: VDProvaView }) {
  const { Mostra } = ecra(prova.tipo)
  const lugar = prova.acertaram.findIndex((a) => a.id === vista.me?.id)
  const pontos = prova.acertaram[lugar]?.pontos ?? 0
  return (
    <div className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center gap-4">
      <p className="text-3xl font-black text-white text-center">
        {lugar < 0 ? (prova.acertaram.length ? `${nomeDe(vista, prova.acertaram[0].id)} acertou primeiro` : 'Ninguém acertou') : pontos > 0 ? `Certo! +${pontos}` : 'Certo!'}
      </p>
      <Mostra pergunta={prova.pergunta} solucao={prova.solucao} grande={false} />
      {prova.acertaram.length > 0 && <QuemAcertou vista={vista} />}
      <Placar vista={vista} />
    </div>
  )
}

const UsarConta = ({ onClick }: { onClick: () => void }) => (
  <button onClick={onClick} className="w-full flex items-center justify-center gap-2 rounded-2xl bg-white/15 text-white font-bold py-3.5 px-4"><UserPlus className="w-5 h-5" /> Usar a minha conta</button>
)

function Fim({ vista, anfitriao, usarConta }: { vista: VDView; anfitriao?: Anfitriao; usarConta: () => void }) {
  const { action } = useRoom()
  const { titulo, texto } = textoFim(vista)
  const ligados = vista.jogadores.filter((j) => j.ligado && !(j.saiu && !j.joga))
  const pedi = vista.desforra.includes(vista.me!.id)
  const pedir = () => action('player:rematch').then((r) => { if (!r.ok) toast.error(r.error ?? 'Erro') }, () => toast.error('Sem ligação ao jogo. Tenta outra vez.'))
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center gap-4">
        {vista.resultado?.vencedor && <Trophy className="w-20 h-20 text-amber-300 mt-4" aria-hidden />}
        <div className="text-center" role="status">
          <h1 className="text-4xl font-black text-white">{titulo}</h1>
          <p className="mt-1 text-white/85">{texto}</p>
        </div>
        {vista.premio && <p role="status" className={`w-full rounded-2xl px-4 py-3 text-center font-bold text-balance ${vista.premio.tom === 'bom' ? 'bg-emerald-400 text-emerald-950' : 'bg-white/15 text-white'}`}>{vista.premio.texto}</p>}
        <Placar vista={vista} />
        {vista.convite && <UsarConta onClick={usarConta} />}
        {vista.proximo.vale !== vista.vale && ligados.length >= 2 && <Vale vale={vista.proximo.vale} texto={`Na desforra: ${vista.proximo.texto.replace(/^(Jogo|Este jogo)/, (x) => x.toLowerCase())}`} />}
      </div>
      <button onClick={pedir} disabled={pedi || ligados.length < 2} className="w-full flex items-center justify-center gap-2 bg-orange-400 text-slate-950 font-black text-xl py-4 rounded-2xl disabled:bg-white/15 disabled:text-white">
        <RotateCcw className="w-6 h-6" />
        {ligados.length < 2 ? 'Já não há adversários' : pedi ? `À espera dos outros (${vista.desforra.length} de ${ligados.length})` : 'Desforra'}
      </button>
      {!pedi && vista.desforra.length > 0 && <p className="text-center text-sm text-white/85">{vista.desforra.map((id) => nomeDe(vista, id)).join(', ')} já {vista.desforra.length === 1 ? 'quer' : 'querem'} a desforra.</p>}
      {anfitriao && pedi && <Botoes vista={vista} mandar={anfitriao.mandar} />}
    </div>
  )
}

function SalaDeEspera({ vista, url, pin, anfitriao, usarConta }: { vista: VDView; url: string; pin: string; anfitriao?: Anfitriao; usarConta: () => void }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-4">
        {anfitriao && <Entrada url={url} pin={pin} />}
        {!anfitriao && <img src={LOGO} alt="VanaDuelo" className="w-24 h-24 mx-auto mt-4" />}
        <p className="text-center text-white font-black text-2xl">{anfitriao ? `Jogadores (${vista.jogadores.length} de ${vista.maximo})` : 'Já estás na sala'}</p>
        {anfitriao ? <ListaJogadores vista={vista} mandar={anfitriao.mandar} /> : (
          <>
            <p className="text-center text-white/85">O anfitrião começa quando estiverem todos.</p>
            <ul className="flex flex-wrap justify-center gap-2">
              {vista.jogadores.map((j) => <li key={j.id} className={`rounded-full px-4 py-2 font-bold ${j.id === vista.me?.id ? 'bg-white text-slate-950' : 'bg-white/15 text-white'}`}>{j.nome}{!j.ligado && ' (sem ligação)'}</li>)}
            </ul>
          </>
        )}
        <Vale {...vista.proximo} />
        {vista.convite && <UsarConta onClick={usarConta} />}
        <Regras jogadores={vista.jogadores.length} />
      </div>
      {anfitriao && <Botoes vista={vista} mandar={anfitriao.mandar} />}
    </div>
  )
}

const Regras = ({ jogadores }: { jogadores: number }) => (
  <p className="text-sm text-white/80 text-center text-balance">
    Provas rápidas, iguais para todos. {jogadores > 2 ? 'O primeiro a acertar ganha 2 pontos e o segundo ganha 1.' : 'O primeiro a acertar ganha 1 ponto.'} Ganha quem chegar primeiro aos 5.
  </p>
)

/** O menu pequeno do anfitrião, por cima do jogo. */
function Menu({ vista, anfitriao, onFechar }: { vista: VDView; anfitriao: Anfitriao; onFechar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  const btn = 'flex-1 flex items-center justify-center gap-2 rounded-2xl bg-white/10 text-white font-bold py-3.5 px-3'
  return (
    <dialog ref={ref} onClose={onFechar} onClick={(e) => { if (e.target === ref.current) ref.current?.close() }} className="m-0 mt-auto w-full max-w-none sm:max-w-md sm:mx-auto sm:mb-auto max-h-[85dvh] rounded-t-3xl sm:rounded-3xl bg-slate-900 p-0 backdrop:bg-black/60">
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-white font-black text-xl">Anfitrião</h2>
          <button onClick={() => ref.current?.close()} aria-label="Fechar o menu" className="p-3 -m-2 text-white"><X className="w-6 h-6" /></button>
        </div>
        <Botoes vista={vista} mandar={anfitriao.mandar} />
        <ListaJogadores vista={vista} mandar={anfitriao.mandar} />
        <div className="flex gap-3">
          <button className={btn} onClick={anfitriao.verSala}><MonitorPlay className="w-5 h-5" /> {ON_ANDROID ? 'Ver o comando' : 'Ver a apresentação'}</button>
          <button className={btn} onClick={anfitriao.fechar}><X className="w-5 h-5" /> Fechar sala</button>
        </div>
      </div>
    </dialog>
  )
}

export function Jogador({ vista, pin, lanBase, anfitriao }: { vista: VDView; pin: string; lanBase: string; anfitriao?: Anfitriao }) {
  const [menu, setMenu] = useState(false)
  const [conta, setConta] = useState(false)
  const { emit } = useRoom()
  const { fase, prova, proxima } = vista
  const aJogar = vista.session.status === 'playing'

  // Quem entrou sem conta passa a usar a dele, sem sair da sala.
  if (conta && !aJogar) {
    const usar = async (id: string, codigo: string) => {
      const r = (await emit('duel:account', { op: 'use', conta: id, pin: codigo }).catch(() => null)) as { ok: boolean; error?: string } | null
      if (r?.ok) setConta(false)
      return r ? (r.ok ? null : r.error ?? 'Erro') : 'Sem ligação ao jogo. Tenta outra vez.'
    }
    return <Escolher comConta={usar} voltar={() => setConta(false)} />
  }

  let titulo = 'VanaDuelo'
  if (aJogar && prova) titulo = `${prova.desempate ? 'Desempate' : `Prova ${prova.n}`} · ${prova.nome}`
  else if (aJogar && proxima) titulo = proxima.desempate ? 'Desempate' : `Prova ${proxima.n}`

  let corpo: React.ReactNode
  if (vista.session.status === 'lobby') corpo = <SalaDeEspera vista={vista} url={`${lanBase}/play?pin=${pin}`} pin={pin} anfitriao={anfitriao} usarConta={() => setConta(true)} />
  else if (vista.session.status === 'finished') corpo = <Fim vista={vista} anfitriao={anfitriao} usarConta={() => setConta(true)} />
  else if (fase?.tipo === 'contagem' && proxima) {
    corpo = (
      <div className="flex-1 flex flex-col items-center justify-center gap-6 text-center">
        <div>
          <h1 className="text-4xl font-black text-white">{proxima.nome}</h1>
          <p className="mt-2 text-lg text-white/90 text-balance">{proxima.jogadores.includes(vista.me!.id) ? COMO_SE_JOGA[proxima.tipo] : `Desempate entre ${proxima.jogadores.map((id) => nomeDe(vista, id)).join(' e ')}.`}</p>
        </div>
        <Contagem ate={fase.ate} />
      </div>
    )
  } else if (fase?.tipo === 'prova' && prova) corpo = <Prova key={prova.n} prova={prova} />
  else if (fase?.tipo === 'resultado' && prova) corpo = <Resultado vista={vista} prova={prova} />
  else {
    const t = textoParado(vista)
    corpo = (
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center justify-center gap-5 text-center">
        {fase?.tipo === 'pausa' ? <Pause className="w-16 h-16 text-white" aria-hidden /> : <Hourglass className="w-16 h-16 text-white" aria-hidden />}
        <div><h1 className="text-3xl font-black text-white">{t.titulo}</h1><p className="mt-2 text-white/85 text-balance">{t.texto}</p></div>
        <Placar vista={vista} />
        {anfitriao && fase?.tipo === 'pausa' && <div className="w-full"><Botoes vista={vista} mandar={anfitriao.mandar} /></div>}
      </div>
    )
  }

  return (
    <div className={`h-[100dvh] ${fundo} flex justify-center`}>
      <div className="w-full max-w-lg flex flex-col gap-3 px-4 py-3">
        <header className="flex-shrink-0 flex items-center gap-3 min-h-11">
          <img src={LOGO} alt="" className="w-9 h-9" />
          <p className="flex-1 min-w-0 truncate text-white font-black">{titulo}</p>
          {aJogar && vista.pausaPedida && fase?.tipo !== 'pausa' && <span className="text-xs font-bold text-amber-200">Pausa a seguir</span>}
          {anfitriao && (
            <button onClick={() => setMenu(true)} aria-label="Menu do anfitrião" className="w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center"><Settings2 className="w-5 h-5" /></button>
          )}
        </header>
        {fase?.tipo === 'prova' && prova && <Tempo inicio={prova.inicio} duracaoMs={prova.duracaoMs} />}
        {corpo}
      </div>
      {menu && anfitriao && <Menu vista={vista} anfitriao={anfitriao} onFechar={() => setMenu(false)} />}
    </div>
  )
}
