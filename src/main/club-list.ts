import { setSetting, type DB } from './db'

/** Lista de clubes: a app traz uma cópia (funciona sem net) e atualiza-a quando pode. */
export async function refreshClubList(db: DB) {
  const res = await fetch('https://desbravadores-abrantes.vercel.app/app-local/clubes.json', { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return
  const data = (await res.json()) as { versao?: number; clubes?: { id: string; nome: string; site: string }[] }
  const clubes = (data.clubes ?? []).filter((c) => typeof c.id === 'string' && typeof c.nome === 'string' && /^https:\/\//.test(c.site))
  if (data.versao === 1 && clubes.length) setSetting(db, 'clubes', { versao: 1, clubes })
}
