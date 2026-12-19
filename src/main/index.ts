/**
 * Processo principal do Electron: arranca o servidor local, abre a janela da app
 * (menus + apresentação) e trata das atualizações.
 */
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell, type WebContents } from 'electron'
import fs from 'node:fs'
import { openDatabase, checkpoint, getSetting, setSetting, type DB } from './db'
import { LocalServer } from './server'
import { findFreePort } from './network'
import { Updater } from './updater'
import { OfficialMode, type Secrets } from './official'
import { AccountLink } from './account'
import { ResultsQueue } from './results-queue'
import { APP_NAME, DEFAULT_PORT } from '../shared/constants'

const isDev = !app.isPackaged && process.env.VANA_DEV === '1'
const projectRoot = path.resolve(__dirname, '..', '..')

let db: DB
let server: LocalServer
let updater: Updater
let official: OfficialMode
let account: AccountLink
let queue: ResultsQueue
let mainWindow: BrowserWindow | null = null
const controlWindows = new Set<BrowserWindow>()

// Só fora da app instalada: testes automáticos com uma chave do anfitrião e uma pasta de dados próprias.
const testSecret = !app.isPackaged ? process.env.VANA_TEST_HOST_SECRET : undefined
const hostSecret = testSecret && testSecret.length >= 16 ? testSecret : randomBytes(32).toString('hex')
if (!app.isPackaged && process.env.VANA_USER_DATA) app.setPath('userData', process.env.VANA_USER_DATA)

if (!app.requestSingleInstanceLock()) {
  app.quit()
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

function baseUrl() {
  return `http://127.0.0.1:${server.port}`
}

/** Só as páginas servidas por este servidor (127.0.0.1) recebem a chave do anfitrião. */
function isOwnPage(wc: WebContents) {
  try {
    return new URL(wc.getURL()).origin === baseUrl()
  } catch {
    return false
  }
}

function hasUnfinishedRoom() {
  return server.rooms.openRooms().some((r) => !r.finished)
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#172554',
    icon: fs.existsSync(path.join(projectRoot, 'build', 'icon.png')) ? path.join(projectRoot, 'build', 'icon.png') : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  mainWindow.loadURL(`${baseUrl()}/`)

  // Links para fora da app abrem no browser do sistema.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(baseUrl())) return { action: 'allow' }
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(baseUrl())) {
      e.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })

  // F11 = ecrã inteiro; F12 = ferramentas de programador (só em desenvolvimento).
  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') mainWindow?.setFullScreen(!mainWindow.isFullScreen())
    if (input.key === 'F12' && !app.isPackaged) mainWindow?.webContents.toggleDevTools()
  })

  mainWindow.on('close', (e) => {
    if (!hasUnfinishedRoom()) return
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      buttons: ['Continuar a jogar', 'Fechar a app'],
      defaultId: 0,
      cancelId: 0,
      title: APP_NAME,
      message: 'Há um jogo a decorrer.',
      detail: 'Se fechares a app, os telemóveis deixam de conseguir jogar. Podes retomar a sala quando voltares a abrir a app.',
    })
    if (choice === 0) e.preventDefault()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
    for (const w of controlWindows) w.close()
    app.quit()
  })
}

/** "Comando no PC": uma janela estreita com o mesmo /control que o telemóvel abre. */
function openControlWindow(roomId: string, token: string) {
  const w = new BrowserWindow({
    width: 460,
    height: 880,
    title: `${APP_NAME} — Comando`,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  controlWindows.add(w)
  w.on('closed', () => controlWindows.delete(w))
  w.loadURL(`${baseUrl()}/control?room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`)
}

function registerIpc() {
  ipcMain.on('host:secret', (e) => {
    e.returnValue = isOwnPage(e.sender) ? hostSecret : null
  })
  ipcMain.handle('host:openControl', (e, roomId: string, token: string) => {
    if (!isOwnPage(e.sender)) return false
    openControlWindow(String(roomId), String(token))
    return true
  })
  ipcMain.handle('host:toggleFullscreen', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (w) w.setFullScreen(!w.isFullScreen())
  })
  ipcMain.handle('host:saveFile', async (e, defaultName: string, content: string) => {
    if (!isOwnPage(e.sender) || !mainWindow) return { ok: false }
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar conteúdo',
      defaultPath: defaultName,
      filters: [{ name: 'Conteúdo Vana', extensions: ['vana'] }],
    })
    if (res.canceled || !res.filePath) return { ok: false }
    fs.writeFileSync(res.filePath, content, 'utf8')
    return { ok: true, path: res.filePath }
  })
  ipcMain.handle('host:openFile', async (e) => {
    if (!isOwnPage(e.sender) || !mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Importar conteúdo',
      properties: ['openFile'],
      filters: [{ name: 'Conteúdo Vana', extensions: ['vana', 'json'] }],
    })
    if (res.canceled || !res.filePaths[0]) return null
    const stat = fs.statSync(res.filePaths[0])
    if (stat.size > 3 * 1024 * 1024) throw new Error('O ficheiro é demasiado grande.')
    return fs.readFileSync(res.filePaths[0], 'utf8')
  })
  ipcMain.handle('host:checkUpdates', (e) => {
    if (isOwnPage(e.sender)) updater.check()
  })
  ipcMain.handle('host:installUpdate', (e) => {
    if (!isOwnPage(e.sender)) return { ok: false }
    // Nunca reinicia com uma sala aberta.
    if (server.rooms.hasOpenRoom()) return { ok: false, error: 'Fecha a sala antes de atualizar.' }
    return { ok: updater.installNow() }
  })
  ipcMain.handle('host:news', (e) => {
    if (!isOwnPage(e.sender)) return null
    const pending = getSetting<{ version: string; notes: string } | null>(db, 'releaseNotes', null)
    if (pending && pending.version === app.getVersion()) return pending
    return null
  })
  ipcMain.handle('host:newsSeen', (e) => {
    if (isOwnPage(e.sender)) setSetting(db, 'releaseNotes', null)
  })
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  db = openDatabase(path.join(app.getPath('userData'), 'vana-local.db'))

  updater = new Updater(() => checkpoint(db))
  // Cifra do Windows (DPAPI): as chaves do PC e o pacote só se leem nesta conta do Windows.
  // Sem cifra disponível (raro) guarda-se em claro, marcado com "plain:" para se saber ler.
  const secrets: Secrets = {
    encrypt: async (text) => (await safeStorage.isAsyncEncryptionAvailable()
      ? safeStorage.encryptStringAsync(text)
      : Buffer.from(`plain:${text}`, 'utf8')),
    decrypt: async (data) => {
      const raw = data.toString('utf8')
      if (raw.startsWith('plain:')) return raw.slice(6)
      return (await safeStorage.decryptStringAsync(data)).result
    },
  }
  // Nos testes automáticos (chave de testes) não se abre o browser.
  const openExternal = (url: string) => { if (!testSecret && /^https?:\/\//.test(url)) shell.openExternal(url) }
  official = new OfficialMode({
    db,
    dataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    secrets,
    allowLocalHttp: !app.isPackaged,
    openExternal,
    onChange: () => server?.notifyHosts(),
    // Há ligação ao site: envia já os jogos que estão na fila.
    onSynced: () => { queue?.sendDue(true).catch(() => {}) },
  })
  account = new AccountLink({
    db,
    appVersion: app.getVersion(),
    secrets,
    allowLocalHttp: !app.isPackaged,
    openExternal,
    onChange: () => server?.notifyHosts(),
  })
  queue = new ResultsQueue(db, official, { onChange: () => server?.notifyHosts() })
  server = new LocalServer({
    db,
    hostSecret,
    rendererDir: path.join(projectRoot, 'dist', 'renderer'),
    isDev,
    projectRoot,
    appVersion: app.getVersion(),
    updaterStatus: () => ({ ...updater.state, roomOpen: server?.rooms.hasOpenRoom() ?? false }),
    official,
    account,
    queue,
  })
  updater.onChange = () => {
    if (updater.state.status === 'ready') {
      // Guarda as notas para o ecrã "Novidades" depois de atualizar.
      setSetting(db, 'releaseNotes', { version: updater.state.version, notes: updater.state.notes })
    }
    server.notifyHosts()
  }

  if (isDev) await server.attachVite()
  const port = await findFreePort(DEFAULT_PORT)
  // Até o anfitrião ler a explicação da Firewall, só se ouve neste PC.
  await server.listen(port, getSetting(db, 'firewallExplained', false))

  registerIpc()
  createMainWindow()
  updater.start()

  // Modo Oficial: com net, renova a ativação e atualiza o pacote (sem net, fica o que havia).
  await official.init()
  // Primeiro renova (o site só aceita pontos de PCs com a ativação válida), depois envia a fila.
  official.sync().catch(() => {}).finally(() => queue.start())
  official.startSyncTimer()
  refreshClubList().catch(() => {})
  // Conta ligada: confirma no site que ainda vale (sem net fica o que havia).
  account.check().catch(() => {})
  account.startTimer()
})

/** Lista de clubes: a app traz uma cópia (funciona sem net) e atualiza-a quando pode. */
async function refreshClubList() {
  const res = await fetch('https://desbravadores-abrantes.vercel.app/app-local/clubes.json', { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return
  const data = (await res.json()) as { versao?: number; clubes?: { id: string; nome: string; site: string }[] }
  const clubes = (data.clubes ?? []).filter((c) => typeof c.id === 'string' && typeof c.nome === 'string' && /^https:\/\//.test(c.site))
  if (data.versao === 1 && clubes.length) setSetting(db, 'clubes', { versao: 1, clubes })
}

app.on('before-quit', () => {
  // Antes de sair (ou de instalar uma atualização): tudo gravado no ficheiro da BD.
  try { checkpoint(db) } catch { /* ignora */ }
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('will-quit', () => {
  try {
    updater?.stop()
    official?.stop()
    account?.stop()
    queue?.stop()
    server?.close()
    db?.close()
  } catch { /* ignora */ }
})
