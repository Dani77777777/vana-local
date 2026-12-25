/** O que o anfitrião pode fazer: igual no comando e no menu de quem também está a jogar. */
import { useState } from 'react'
import { toast } from 'sonner'
import { QRCodeSVG } from 'qrcode.react'
import { Flag, Pause, Play, RotateCcw, UserMinus } from 'lucide-react'
import type { VDView } from '../server'
import { MIN_JOGADORES } from '../regras'

/** Pede uma ação de anfitrião; devolve o erro, ou null. */
export type Mandar = (tipo: string, payload?: unknown) => Promise<string | null>

const botao = 'w-full min-w-0 flex items-center justify-center gap-2 font-black py-4 rounded-2xl text-lg disabled:bg-white/15 disabled:text-white/60'

export function useMandar(mandar: Mandar) {
  const [ocupado, setOcupado] = useState(false)
  const fazer = async (tipo: string, payload?: unknown) => {
    setOcupado(true)
    const erro = await mandar(tipo, payload).catch(() => 'Sem ligação. Tenta outra vez.')
    if (erro) toast.error(erro)
    setOcupado(false)
  }
  return { ocupado, fazer }
}

/** QR e PIN para os outros entrarem. */
export function Entrada({ url, pin }: { url: string; pin: string }) {
  return (
    <div className="flex items-center gap-4 bg-white rounded-3xl p-4">
      <QRCodeSVG value={url} size={132} className="flex-shrink-0" />
      <div className="min-w-0 text-slate-950">
        <p className="text-sm font-bold leading-snug">Os outros leem este código, na mesma rede Wi-Fi.</p>
        <p className="mt-2 text-xs font-semibold text-slate-600">PIN</p>
        <p className="text-3xl font-black tabular-nums">{pin}</p>
        <p className="text-[11px] text-slate-600 break-all">{url.replace(/\?.*/, '')}</p>
      </div>
    </div>
  )
}

/** Começar, pausar, desforra e terminar. */
export function Botoes({ vista, mandar }: { vista: VDView; mandar: Mandar }) {
  const { ocupado, fazer } = useMandar(mandar)
  const ligados = vista.jogadores.filter((j) => j.ligado && !(j.saiu && vista.session.status === 'lobby')).length
  if (vista.session.status !== 'playing') {
    const desforra = vista.session.status === 'finished'
    return (
      <div className="space-y-1.5">
        <button disabled={ocupado || ligados < MIN_JOGADORES} onClick={() => fazer(desforra ? 'host:rematch' : 'host:start')} className={`${botao} bg-orange-400 text-slate-950`}>
          {desforra ? <><RotateCcw className="w-5 h-5" /> Começar já a desforra</> : <><Play className="w-5 h-5" /> Começar</>}
        </button>
        {ligados < MIN_JOGADORES && <p className="text-center text-sm text-white/80">São precisos pelo menos 2 jogadores ligados.</p>}
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-3">
      {vista.pausaPedida
        ? <button disabled={ocupado} onClick={() => fazer('host:resume')} className={`${botao} bg-orange-400 text-slate-950`}><Play className="w-5 h-5" /> Continuar</button>
        : <button disabled={ocupado} onClick={() => fazer('host:pause')} className={`${botao} bg-white text-slate-950`}><Pause className="w-5 h-5" /> Pausar</button>}
      <button
        disabled={ocupado}
        onClick={() => { if (confirm('Terminar o jogo a meio? Fica anulado, sem vencedor.')) fazer('host:end') }}
        className={`${botao} bg-red-700 text-white`}
      ><Flag className="w-5 h-5" /> Terminar</button>
      {vista.pausaPedida && vista.fase?.tipo !== 'pausa' && <p className="col-span-2 text-center text-sm text-white/80">A pausa começa quando esta prova acabar.</p>}
    </div>
  )
}

export function ListaJogadores({ vista, mandar }: { vista: VDView; mandar: Mandar }) {
  const { ocupado, fazer } = useMandar(mandar)
  if (vista.jogadores.length === 0) return <p className="text-center text-white/80 py-4">Ainda não entrou ninguém.</p>
  return (
    <ul className="space-y-2">
      {vista.jogadores.map((j) => (
        <li key={j.id} className="flex items-center gap-3 rounded-2xl bg-white/10 pl-4 pr-2 py-2 text-white">
          <span className="flex-1 min-w-0">
            <span className="block truncate font-bold">{j.nome}{j.id === vista.me?.id && ' (tu)'}</span>
            <span className="block text-xs text-white/75">
              {j.saiu ? 'Saiu' : j.ligado ? 'Com ligação' : 'Sem ligação'}{j.conta ? ' · com conta' : ' · sem conta'}{vista.jogoN > 0 && ` · ${j.pontos} pontos`}{j.vitorias > 0 && ` · ${j.vitorias} ${j.vitorias === 1 ? 'vitória' : 'vitórias'}`}
            </span>
          </span>
          {!j.saiu && j.id !== vista.me?.id && (
            <button disabled={ocupado} onClick={() => { if (confirm(`Tirar ${j.nome} da sala?`)) fazer('host:kick', { participantId: j.id }) }} className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 text-sm font-bold">
              <UserMinus className="w-4 h-4" /> Tirar
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
