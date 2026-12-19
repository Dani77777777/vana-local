/**
 * Atualizações automáticas (electron-updater + GitHub Releases do repositório vana-local).
 *
 *  - Procura ao arrancar e de 4 em 4 horas; descarrega em segundo plano (diferencial, com blockmap).
 *  - Instala SÓ quando a app fecha, ou com "Reiniciar e atualizar" — e esse botão fica
 *    desativado com uma sala aberta. Nunca reinicia a meio de um jogo.
 */
import { app } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'

export type UpdaterState =
  | { status: 'idle' | 'checking' | 'none' | 'disabled' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready'; version: string; notes: string }
  | { status: 'error'; message: string }

const FOUR_HOURS = 4 * 60 * 60 * 1000

function notesToText(info: UpdateInfo): string {
  const n = info.releaseNotes
  if (!n) return ''
  if (typeof n === 'string') return n
  return n.map((x) => x.note ?? '').join('\n\n')
}

export class Updater {
  state: UpdaterState = { status: 'idle' }
  onChange: () => void = () => {}
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private beforeInstall: () => void) {}

  start() {
    if (!app.isPackaged) {
      this.state = { status: 'disabled' }
      return
    }
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false
    autoUpdater.channel = 'latest'

    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking' }))
    autoUpdater.on('update-not-available', () => this.set({ status: 'none' }))
    autoUpdater.on('download-progress', (p) => {
      const version = this.state.status === 'downloading' ? this.state.version : ''
      this.set({ status: 'downloading', version, percent: Math.round(p.percent) })
    })
    autoUpdater.on('update-available', (info) => this.set({ status: 'downloading', version: info.version, percent: 0 }))
    autoUpdater.on('update-downloaded', (info) => this.set({ status: 'ready', version: info.version, notes: notesToText(info) }))
    autoUpdater.on('error', (e) => this.set({ status: 'error', message: e?.message ?? 'Erro desconhecido' }))

    this.check()
    this.timer = setInterval(() => this.check(), FOUR_HOURS)
  }

  check() {
    if (!app.isPackaged) return
    // Sem net a verificação falha em silêncio; tenta outra vez daqui a 4 horas.
    autoUpdater.checkForUpdates().catch(() => {})
  }

  /** "Reiniciar e atualizar" — quem chama tem de garantir que não há sala aberta. */
  installNow() {
    if (this.state.status !== 'ready') return false
    this.beforeInstall()
    autoUpdater.quitAndInstall(false, true)
    return true
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
  }

  private set(s: UpdaterState) {
    this.state = s
    this.onChange()
  }
}
