import type { CSSProperties, ReactNode } from 'react'
import { COMMUNITY_BANNER_TEXT } from '@app/shared/constants'

/**
 * Faixa do modo Comunidade: fixa no topo, por cima de tudo, sem botão de fechar.
 * Envolve o ecrã e desconta a altura da faixa dos ecrãs de altura total (ver index.css).
 * No modo Oficial não aparece (e o envoltório não muda nada).
 * No VanaDuelo, `valid` troca-a por uma faixa verde nos jogos que valem pontos: fica sempre uma das
 * duas, para o ecrã não recomeçar quando a sala passa a valer.
 */
export function CommunityFrame({
  community,
  surface,
  text = COMMUNITY_BANNER_TEXT,
  valid = false,
  children,
}: {
  community: boolean
  surface: 'projector' | 'phone'
  text?: string
  valid?: boolean
  children: ReactNode
}) {
  if (!community) return <>{children}</>
  const h = surface === 'projector' ? 44 : 34
  return (
    <div className="vl-community" style={{ '--vl-banner-h': `${h}px` } as CSSProperties}>
      <div
        role="note"
        aria-live="polite"
        className={`fixed inset-x-0 top-0 z-[2147483000] flex items-center justify-center gap-2 ${valid ? 'bg-emerald-400 text-emerald-950' : 'bg-amber-400 text-amber-950'} font-bold text-center shadow-md select-none ${
          surface === 'projector' ? 'text-lg px-6' : 'text-[11px] leading-tight px-3'
        }`}
        style={{ height: h }}
      >
        <span aria-hidden>{valid ? '🏆' : '⚠️'}</span>
        <span>{text}</span>
      </div>
      <div style={{ height: h }} aria-hidden />
      {children}
    </div>
  )
}
