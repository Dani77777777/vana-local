import { useEffect, useState } from 'react'
import { Footprints } from 'lucide-react'
import type { EcraProva } from './tipos'
import { Confirmar } from './comum'

function Grelha({ lado, caminho, certo, onToque, parado }: { lado: number; caminho: number[]; certo?: boolean; onToque?: (casa: number) => void; parado?: boolean }) {
  return (
    <div className="grid h-full aspect-square gap-1.5" style={{ gridTemplateColumns: `repeat(${lado}, 1fr)`, gridTemplateRows: `repeat(${lado}, 1fr)` }}>
      {Array.from({ length: lado * lado }, (_, casa) => {
        const lugar = caminho.indexOf(casa)
        const cor = lugar < 0 ? 'bg-white/15 text-white' : certo ? 'bg-emerald-400 text-slate-950' : 'bg-orange-400 text-slate-950'
        const dentro = lugar >= 0 && <><Footprints className="w-2/5 h-2/5" aria-hidden /><span className="font-black text-lg leading-none">{lugar + 1}</span></>
        const cls = `min-w-0 min-h-0 rounded-xl flex items-center justify-center gap-0.5 ${cor}`
        return onToque
          ? <button key={casa} disabled={parado} onClick={() => onToque(casa)} aria-label={`Linha ${Math.floor(casa / lado) + 1}, coluna ${(casa % lado) + 1}${lugar >= 0 ? `, passo ${lugar + 1}` : ''}`} className={`${cls} touch-manipulation disabled:opacity-60`}>{dentro}</button>
          : <div key={casa} className={cls}>{dentro}</div>
      })}
    </div>
  )
}

export const pegadas: EcraProva<'pegadas'> = {
  Jogador({ pergunta, parado, tentativa, enviar }) {
    const { lado, total, caminho } = pergunta
    const [passos, setPassos] = useState<number[]>([])
    useEffect(() => { setPassos([]) }, [tentativa])
    const tocar = (casa: number) => setPassos((p) => {
      if (p[p.length - 1] === casa) return p.slice(0, -1) // tocar no último desfaz
      return p.includes(casa) || p.length >= total ? p : [...p, casa]
    })
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center gap-3">
        <p className="text-center text-white font-black text-2xl">{caminho ? 'Decora o caminho!' : `Repete o caminho (${passos.length} de ${total})`}</p>
        <div className="flex-1 min-h-0 w-full flex items-center justify-center">
          <div className="aspect-square h-full max-h-[min(26rem,92vw)]">
            {caminho ? <Grelha lado={lado} caminho={caminho} /> : <Grelha lado={lado} caminho={passos} onToque={tocar} parado={parado} />}
          </div>
        </div>
        <Confirmar disabled={parado || !!caminho || passos.length !== total} onClick={() => enviar(passos)} />
      </div>
    )
  },
  Mostra: ({ pergunta, solucao, grande }) => (
    <div className={`flex flex-col items-center ${grande ? 'gap-8' : 'gap-3'}`}>
      <p className={`text-center text-white font-black ${grande ? 'text-5xl' : 'text-xl'}`}>
        {solucao ? 'O caminho era este' : pergunta.caminho ? 'Decorem o caminho!' : 'Qual era o caminho?'}
      </p>
      <div className={`aspect-square ${grande ? 'h-[52vh]' : 'h-56'}`}>
        <Grelha lado={pergunta.lado} caminho={solucao ?? pergunta.caminho ?? []} certo={!!solucao} />
      </div>
    </div>
  ),
}
