// Copiado de desbravadores-abrantes/components/vana-quest/themes/effects/usePrefersReducedMotion.ts @ aca118e — para voltar a sincronizar, comparar com esse commit.

import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

function subscribe(onChange: () => void) {
  const mq = window.matchMedia?.(QUERY)
  if (!mq) return () => {}
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

/**
 * true quando o sistema pede "reduzir movimento". No servidor (e na hidratação)
 * conta como true, para não arrancar animações antes de sabermos a preferência.
 */
export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(QUERY).matches ?? false,
    () => true
  )
}
