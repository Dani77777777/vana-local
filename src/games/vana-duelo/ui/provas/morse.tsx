import { Check } from 'lucide-react'
import type { EcraProva } from './tipos'

/** Pontos e traços desenhados (os caracteres mudam de tamanho de telemóvel para telemóvel). */
function Sinais({ letras, grande }: { letras: string[]; grande?: boolean }) {
  return (
    <div className={`flex flex-wrap justify-center ${grande ? 'gap-x-14 gap-y-8' : 'gap-x-7 gap-y-5'}`}>
      {letras.map((letra, i) => (
        <span key={i} role="img" aria-label={[...letra].map((c) => (c === '·' ? 'ponto' : 'traço')).join(' ')} className={`flex items-center rounded-xl bg-white/10 ${grande ? 'gap-3 px-5 py-6' : 'gap-1.5 px-3 py-4'}`}>
          {[...letra].map((c, k) => (
            <span key={k} className={`rounded-full bg-white ${grande ? 'h-6' : 'h-3.5'} ${c === '·' ? (grande ? 'w-6' : 'w-3.5') : (grande ? 'w-20' : 'w-10')}`} />
          ))}
        </span>
      ))}
    </div>
  )
}

export const morse: EcraProva<'morse'> = {
  Jogador: ({ pergunta, parado, enviar }) => (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      <p className="text-center text-white font-black text-2xl">Que palavra é esta?</p>
      <div className="flex-1 min-h-0 flex items-center justify-center overflow-y-auto"><Sinais letras={pergunta.letras} /></div>
      <div className="grid grid-cols-2 gap-3">
        {pergunta.opcoes.map((palavra, i) => (
          <button key={palavra} disabled={parado} onClick={() => enviar(i)} className="min-h-20 rounded-2xl bg-white text-slate-950 font-black text-2xl tracking-wide active:bg-orange-300 disabled:opacity-60">
            {palavra}
          </button>
        ))}
      </div>
    </div>
  ),
  Mostra: ({ pergunta, solucao, grande }) => (
    <div className={`w-full flex flex-col items-center ${grande ? 'gap-12' : 'gap-4'}`}>
      <Sinais letras={pergunta.letras} grande={grande} />
      <div className={`grid grid-cols-2 ${grande ? 'gap-5 w-full max-w-3xl text-5xl' : 'gap-2 w-full text-lg'}`}>
        {pergunta.opcoes.map((palavra, i) => (
          <p key={palavra} className={`flex items-center justify-center gap-2 rounded-2xl font-black border-2 ${grande ? 'py-6' : 'py-2.5'} ${solucao === i ? 'bg-emerald-400 text-slate-950 border-emerald-400' : `text-white border-white/25 ${solucao !== null ? 'opacity-60' : ''}`}`}>
            {solucao === i && <Check className={grande ? 'w-10 h-10' : 'w-5 h-5'} aria-label="Certa" />} {palavra}
          </p>
        ))}
      </div>
    </div>
  ),
}
