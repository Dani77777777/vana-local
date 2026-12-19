/**
 * Substituto de `next/navigation` para os ficheiros copiados do site.
 * `router.refresh()` (que no Next voltava a ler os dados do servidor) avisa a página
 * para voltar a pedir os dados à API local.
 */
import { useNavigate } from 'react-router'
import { mapSiteHref } from './site-routes'

const refreshListeners = new Set<() => void>()

/** As páginas que mostram dados do servidor registam-se aqui para o `router.refresh()`. */
export function onRouterRefresh(fn: () => void) {
  refreshListeners.add(fn)
  return () => { refreshListeners.delete(fn) }
}

export function useRouter() {
  const navigate = useNavigate()
  return {
    push: (href: string) => navigate(mapSiteHref(href) ?? href),
    replace: (href: string) => navigate(mapSiteHref(href) ?? href, { replace: true }),
    back: () => navigate(-1),
    refresh: () => refreshListeners.forEach((fn) => fn()),
  }
}
