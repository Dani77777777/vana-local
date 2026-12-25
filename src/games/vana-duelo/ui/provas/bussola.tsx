import { useRef, useState } from 'react'
import type { EcraProva } from './tipos'
import { Confirmar } from './comum'

/** Só o norte está marcado: as outras direções são a prova. */
function Rosa({ angulo, certo }: { angulo: number | null; certo?: boolean }) {
  return (
    <svg viewBox="0 0 200 200" className="w-full h-full select-none pointer-events-none" aria-hidden>
      <circle cx="100" cy="100" r="96" fill="#0f172a" stroke="#fff" strokeOpacity="0.5" strokeWidth="4" />
      <circle cx="100" cy="100" r="72" fill="none" stroke="#fff" strokeOpacity="0.15" strokeWidth="2" />
      <path d="M100 6v12" stroke="#fff" strokeWidth="4" />
      <text x="100" y="37" textAnchor="middle" fontSize="20" fontWeight="900" fill="#fff">N</text>
      {angulo !== null && (
        <g transform={`rotate(${angulo} 100 100)`}>
          <path d="M100 156 92 100h16z" fill="#94a3b8" />
          <path d="M100 100V74" stroke={certo ? '#34d399' : '#fb923c'} strokeWidth="12" />
          <path d="M100 44 120 82H80z" fill={certo ? '#34d399' : '#fb923c'} stroke="#0f172a" strokeWidth="2" />
        </g>
      )}
      <circle cx="100" cy="100" r="9" fill="#fff" />
    </svg>
  )
}

const Pedido = ({ direcao, sigla, grande }: { direcao: string; sigla: string; grande?: boolean }) => (
  <p className={`text-center text-white font-black leading-tight ${grande ? 'text-6xl' : 'text-3xl'}`}>
    Aponta a {direcao} <span className="text-orange-300 whitespace-nowrap">({sigla})</span>
  </p>
)

export const bussola: EcraProva<'bussola'> = {
  Jogador({ pergunta, parado, enviar }) {
    const roda = useRef<HTMLDivElement>(null)
    const [angulo, setAngulo] = useState(0)
    const apontar = (e: React.PointerEvent) => {
      if (parado || !roda.current || (e.type === 'pointermove' && !e.currentTarget.hasPointerCapture(e.pointerId))) return
      const r = roda.current.getBoundingClientRect()
      const x = e.clientX - r.left - r.width / 2
      const y = e.clientY - r.top - r.height / 2
      if (Math.hypot(x, y) < r.width * 0.06) return // em cima do centro a direção salta
      setAngulo((Math.atan2(x, -y) * 180 / Math.PI + 360) % 360)
    }
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center gap-3">
        <Pedido {...pergunta} />
        <div className="flex-1 min-h-0 w-full flex items-center justify-center">
          <div
            ref={roda}
            role="slider"
            tabIndex={0}
            aria-label="Agulha da bússola"
            aria-valuemin={0}
            aria-valuemax={359}
            aria-valuenow={Math.round(angulo) % 360}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); apontar(e) }}
            onPointerMove={apontar}
            onKeyDown={(e) => {
              const passo = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]
              if (!passo || parado) return
              e.preventDefault()
              setAngulo((a) => (a + passo + 360) % 360)
            }}
            className="aspect-square h-full max-h-[min(24rem,88vw)] touch-none cursor-grab rounded-full focus-visible:outline-4 focus-visible:outline-orange-300"
          >
            <Rosa angulo={angulo} />
          </div>
        </div>
        <Confirmar disabled={parado} onClick={() => enviar(angulo)} />
      </div>
    )
  },
  Mostra: ({ pergunta, solucao, grande }) => (
    <div className={`flex flex-col items-center ${grande ? 'gap-8' : 'gap-3'}`}>
      <Pedido {...pergunta} grande={grande} />
      <div className={`aspect-square ${grande ? 'h-[46vh]' : 'h-44'}`}><Rosa angulo={solucao} certo /></div>
    </div>
  ),
}
