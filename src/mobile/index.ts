/**
 * Arranque do servidor local no Android (equivale a src/main/index.ts, sem o Electron).
 *
 * Corre no Node dentro do serviço ServerService. O Java passa os caminhos e a chave do anfitrião
 * por variáveis de ambiente e fica a saber a porta pelo ficheiro `server.json`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { openDatabase, setSetting } from '../main/db'
import { LocalServer } from '../main/server'
import { findFreePort } from '../main/network'
import { OfficialMode } from '../main/official'
import { AccountLink } from '../main/account'
import { Duelistas } from '../main/duelistas'
import { ResultsQueue } from '../main/results-queue'
import { refreshClubList } from '../main/club-list'
import { DEFAULT_PORT } from '../shared/constants'
import { makeSecrets } from './secrets'
import { installUnicode } from './unicode'
import { MobileUpdater } from './updater'

/** Tabela calculada no build (scripts/android.mjs). */
declare const __LATIN__: [string, string][]
installUnicode(__LATIN__)

function env(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Falta a variável ${name}`)
  return v
}

const dataDir = env('VANA_DATA_DIR')
const hostSecret = env('VANA_HOST_SECRET')
const appVersion = env('VANA_APP_VERSION')
if (hostSecret.length < 32) throw new Error('A chave do anfitrião é demasiado curta')

const secrets = makeSecrets(process.env.VANA_DATA_KEY ?? '')
delete process.env.VANA_DATA_KEY
// Só o APK do emulador (depurável): deixa usar o site de testes em http://127.0.0.1.
const debug = process.env.VANA_DEBUG === '1'

async function main() {
  fs.mkdirSync(dataDir, { recursive: true })
  const db = openDatabase(path.join(dataDir, 'vana-local.db'))
  // No Android não há pedido da Firewall: o servidor abre-se logo à rede.
  setSetting(db, 'firewallExplained', true)

  let server: LocalServer | undefined
  const onChange = () => server?.notifyHosts()
  // Quem abre o site para confirmar o código é o ecrã da app (openExternal em src/renderer/lib/host.ts):
  // o serviço não pode abrir outras apps.
  const common = { db, appVersion, secrets, allowLocalHttp: debug, openExternal: () => {}, onChange }
  const activation = { ...common, dataDir, onSynced: () => { queue.sendDue(true).catch(() => {}) } }
  const official = new OfficialMode(activation)
  const event = new OfficialMode({ ...activation, kind: 'event' })
  const account = new AccountLink(common)
  const duelists = new Duelistas({
    ...common,
    onChange: () => { server?.syncDuel(); onChange() },
    onSynced: activation.onSynced,
  })
  const queue = new ResultsQueue(db, { official, event }, { onChange, duel: duelists, onDuelAnswer: (id, answer) => server?.duelAnswer(id, answer) })
  const updater = new MobileUpdater(appVersion, onChange)

  server = new LocalServer({
    db,
    hostSecret,
    rendererDir: env('VANA_RENDERER_DIR'),
    isDev: false,
    projectRoot: dataDir,
    appVersion,
    updaterStatus: () => ({ ...updater.state, roomOpen: server?.rooms.hasOpenRoom() ?? false }),
    checkUpdates: () => updater.check(),
    official,
    event,
    account,
    duelists,
    queue,
  })

  const port = await findFreePort(DEFAULT_PORT)
  await server.listen(port, true)

  // Escreve ao lado e muda o nome: o Java nunca lê o ficheiro a meio.
  const ready = path.join(dataDir, 'server.json')
  fs.writeFileSync(`${ready}.tmp`, JSON.stringify({ port }))
  fs.renameSync(`${ready}.tmp`, ready)
  console.log(`[mobile] servidor pronto em ${server.lanBase()} (Node ${process.version})`)

  // Daqui para baixo é como no PC (src/main/index.ts): sem net, fica tudo como estava.
  await Promise.all([official.init(), event.init()])
  server.rooms.queueRecoverableDuels()
  Promise.allSettled([official.sync(), event.sync()]).then((r) => {
    for (const x of r) if (x.status === 'rejected') console.error('[mobile] pacote', x.reason)
    return queue.start()
  })
  official.startSyncTimer()
  event.startSyncTimer()
  refreshClubList(db).catch(() => {})
  account.check().catch((e) => console.error('[mobile] conta', e))
  account.startTimer()
  duelists.check().catch((e) => console.error('[mobile] contas do VanaDuelo', e))
  duelists.startTimer()
  updater.start()
}

main().catch((e) => {
  console.error('[mobile] o servidor não arrancou', e)
  process.exit(1)
})
