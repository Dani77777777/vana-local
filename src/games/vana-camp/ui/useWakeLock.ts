// Copiado de desbravadores-abrantes/components/vana-camp/useWakeLock.ts @ aca118e — para voltar a sincronizar, comparar com esse commit.

import { useEffect } from 'react'

/**
 * Mantém o ecrã aceso enquanto o componente está montado (Screen Wake Lock API).
 *
 * Motivo: com o ecrã bloqueado, o Android congela o websocket do Supabase e o
 * Chrome ignora navigator.vibrate() — os sinais de vibração perdem-se.
 *
 * O browser liberta o lock automaticamente quando a página deixa de estar
 * visível, por isso voltamos a pedi-lo em cada regresso a `visible`.
 *
 * Suporte: Chrome/Edge (Android e desktop), Safari 16.4+. Falha silenciosamente
 * onde não existe ou quando o browser recusa (ex.: modo poupança de bateria).
 */
export function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    const wakeLock = navigator.wakeLock

    let sentinel: WakeLockSentinel | null = null
    let disposed = false
    let pending = false

    async function request() {
      if (disposed || document.visibilityState !== 'visible') return
      if (pending || (sentinel && !sentinel.released)) return
      pending = true
      try {
        sentinel = await wakeLock.request('screen')
        if (disposed) sentinel.release().catch(() => {})
      } catch {
        // Recusado pelo browser — não há alternativa, o resto do sistema
        // (recuperação de sinais perdidos) cobre este caso.
      } finally {
        pending = false
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') request()
    }

    // Alguns browsers (iPhone incluído) recusam o pedido feito ao abrir a página, sem
    // um toque do utilizador. Voltamos a tentar a cada toque enquanto não o tivermos.
    const onTouch = () => request()

    request()
    document.addEventListener('visibilitychange', onVisibility)
    document.addEventListener('pointerdown', onTouch, { passive: true })
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      document.removeEventListener('pointerdown', onTouch)
      sentinel?.release().catch(() => {})
    }
  }, [])
}
