/**
 * Rotas do site nos ficheiros copiados → rotas da app.
 *  - /jogos/<jogo>/<sessão>/as/<bot> (o Narrador/anfitrião joga como um bot) → a mesma página com &as=<bot>
 *  - qualquer outra /jogos/… no comando → o controlo normal (sem bot)
 *  - qualquer outra /jogos/… no telemóvel → fica na mesma sala (/play com o mesmo PIN):
 *    a página da app já mostra a vista certa (ex.: a do Arauto no VanaWords)
 */
export function mapSiteHref(href: string): string | null {
  if (!href.startsWith('/jogos')) return href
  if (typeof window === 'undefined') return '/play'
  // Na app para Android o comando do anfitrião é a própria página da sala (/sala/<id>).
  const path = window.location.pathname
  const onControl = path.startsWith('/control') || path.startsWith('/sala/')
  const bot = /^\/jogos\/[^/]+\/[^/]+\/as\/([^/?#]+)/.exec(href)
  if (onControl) {
    const q = new URLSearchParams(window.location.search)
    if (bot) q.set('as', bot[1])
    else q.delete('as')
    return `${path}?${q.toString()}`
  }
  if (window.location.pathname.startsWith('/play')) return `/play${window.location.search}`
  return '/play'
}
