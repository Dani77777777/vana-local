import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'

export function Confirmar({ disabled, onClick, children = 'Confirmar' }: { disabled: boolean; onClick: () => void; children?: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-center justify-center gap-2 bg-orange-400 text-slate-950 font-black text-xl py-4 rounded-2xl active:scale-[0.98] motion-reduce:active:scale-100 disabled:bg-white/15 disabled:text-white/60"
    >
      <Check className="w-6 h-6" /> {children}
    </button>
  )
}

/** Pôr itens por ordem, a tocar neles: o primeiro toque é o 1.º. Tocar outra vez tira-o. */
export function PorOrdem({ itens, parado, tentativa, enviar }: { itens: string[]; parado: boolean; tentativa: number; enviar: (ordem: number[]) => void }) {
  const [ordem, setOrdem] = useState<number[]>([])
  useEffect(() => { setOrdem([]) }, [tentativa])
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5">
        {itens.map((texto, i) => {
          const lugar = ordem.indexOf(i)
          const escolhido = lugar >= 0
          return (
            <button
              key={texto}
              disabled={parado}
              aria-pressed={escolhido}
              onClick={() => setOrdem((o) => (o.includes(i) ? o.filter((x) => x !== i) : [...o, i]))}
              className={`flex-1 min-h-16 flex items-center gap-3 rounded-2xl border-2 px-3 py-2 text-left disabled:opacity-60 ${escolhido ? 'bg-white text-slate-950 border-white' : 'bg-white/10 text-white border-white/25'}`}
            >
              <span className={`w-10 h-10 flex-shrink-0 rounded-full flex items-center justify-center font-black text-xl ${escolhido ? 'bg-orange-400' : 'border-2 border-dashed border-white/40'}`}>
                {escolhido ? lugar + 1 : ''}
              </span>
              <span className="font-bold text-base leading-snug">{texto}</span>
            </button>
          )
        })}
      </div>
      <Confirmar disabled={parado || ordem.length !== itens.length} onClick={() => enviar(ordem)} />
    </div>
  )
}

/** A lista das provas de ordem: baralhada e, no fim, pela ordem certa. */
export function ListaOrdem({ itens, solucao, grande }: { itens: string[]; solucao: number[] | null; grande: boolean }) {
  const lista = solucao ? solucao.map((i) => itens[i]) : itens
  return (
    <ol className={`w-full flex flex-col ${grande ? 'gap-3 max-w-4xl' : 'gap-2'}`}>
      {lista.map((texto, i) => (
        <li key={texto} className={`flex items-center rounded-2xl bg-white/10 border-2 text-white ${solucao ? 'border-emerald-400' : 'border-white/20'} ${grande ? 'gap-5 px-6 py-3 text-2xl' : 'gap-3 px-3 py-2 text-base'}`}>
          <span className={`flex-shrink-0 rounded-full flex items-center justify-center font-black ${solucao ? 'bg-emerald-400 text-slate-950' : 'border-2 border-dashed border-white/40'} ${grande ? 'w-12 h-12' : 'w-8 h-8'}`}>
            {solucao ? i + 1 : ''}
          </span>
          <span className="font-bold leading-snug text-left">{texto}</span>
        </li>
      ))}
    </ol>
  )
}
