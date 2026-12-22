/**
 * Versões novas no Android: a app avisa e abre o APK do GitHub no browser. Quem instala é o
 * Android, com a autorização da pessoa (só aceita um APK assinado com a mesma chave).
 */
import { UPDATE_REPO } from '../shared/constants'
import { compareVersions } from '../main/official-core'

export type MobileUpdaterState =
  | { status: 'idle' | 'checking' | 'none' }
  | { status: 'available'; version: string; url: string }
  | { status: 'error'; message: string }

const FOUR_HOURS = 4 * 60 * 60 * 1000
const REPO = `${UPDATE_REPO.owner}/${UPDATE_REPO.repo}`

/** O APK da última versão publicada, se for mais nova do que esta. */
export function newerApk(release: unknown, current: string): { version: string; url: string } | null {
  const r = release as { tag_name?: unknown; assets?: { name?: unknown; browser_download_url?: unknown }[] } | null
  const version = /^v(\d+\.\d+\.\d+)$/.exec(String(r?.tag_name ?? ''))?.[1]
  if (!version || compareVersions(version, current) <= 0 || !Array.isArray(r?.assets)) return null
  const url = r.assets.find((a) => a.name === `Vana-Local-${version}.apk`)?.browser_download_url
  if (typeof url !== 'string' || !url.startsWith(`https://github.com/${REPO}/releases/download/`)) return null
  return { version, url }
}

export class MobileUpdater {
  state: MobileUpdaterState = { status: 'idle' }

  constructor(private current: string, private onChange: () => void) {}

  start() {
    void this.check()
    setInterval(() => void this.check(), FOUR_HOURS)
  }

  async check() {
    this.set({ status: 'checking' })
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'Vana-Local' },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`O GitHub respondeu ${res.status}`)
      const apk = newerApk(await res.json(), this.current)
      this.set(apk ? { status: 'available', ...apk } : { status: 'none' })
    } catch (e) {
      this.set({ status: 'error', message: e instanceof Error ? e.message : 'Erro' })
    }
  }

  private set(state: MobileUpdaterState) {
    this.state = state
    this.onChange()
  }
}
