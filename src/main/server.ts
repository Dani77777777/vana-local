/**
 * Servidor local: HTTP (Express) + Socket.io no processo principal.
 *
 *  - `/`        menus e apresentação — só na janela da app (pedidos deste PC com a chave do anfitrião)
 *  - `/play`    jogadores (telemóveis na mesma rede)
 *  - `/control` comando do anfitrião (`?token=` aleatório por sala)
 */
import { HOST_DEVICE } from '../shared/device'
import { wordsArautoHistory, type VWSetup } from '../games/vana-words/server'
import type { VESetup } from '../games/vana-espada/server'
import { campRoleHistory, type VCSetup } from '../games/vana-camp/server'
import http from 'node:http'
import path from 'node:path'
import fs from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import express, { type Request, type Response, type NextFunction } from 'express'
import { Server, type Socket } from 'socket.io'
import type { DB } from './db'
import { getSetting, setSetting } from './db'
import { CommunityContent } from './content'
import { RoomManager, type SocketData } from './rooms'
import { isLoopback, listInterfaces, pickAddress } from './network'
import type { GameId } from '../shared/constants'
import { GAME_IDS } from '../shared/constants'
import type { ActivatedMode, SocketAuth } from '../shared/types'
import type { OfficialMode } from './official'
import type { AccountLink } from './account'
import type { ResultsQueue } from './results-queue'
import type { Duelistas } from './duelistas'
import type { RespostaJogo } from '../shared/duelo'
import embeddedClubs from '../shared/clubes.json'

/** Ações que o projetor pode pedir além de consultas. */
const PRESENTATION_ACTIONS = new Set(['espada:beginRound', 'espada:closeRound'])

export interface ServerOptions {
  db: DB
  hostSecret: string
  rendererDir: string
  isDev: boolean
  projectRoot: string
  appVersion: string
  /** Estado do atualizador para os menus. */
  updaterStatus: () => unknown
  /** Android: "Procurar agora" (no PC é a janela que trata disso). */
  checkUpdates?: () => Promise<void>
  /** Modo Oficial (ativação, PIN, pacote). */
  official: OfficialMode
  /** Modo Evento: ativação à parte, no hub nacional. */
  event: OfficialMode
  /** Conta do membro ligada a este PC (só identifica; não dá modo Oficial nem pontos). */
  account: AccountLink
  /** VanaDuelo: as contas dos jogadores ligadas a este aparelho. */
  duelists: Duelistas
  /** Fila dos resultados dos jogos oficiais (fase 3). */
  queue: ResultsQueue
}

/** Imagem guardada como data URL no pacote → { tipo, bytes } para servir por HTTP. */
function decodeDataUrl(dataUrl: string | null | undefined): { type: string; body: Buffer } | null {
  const m = /^data:(image\/(?:webp|png|jpeg));base64,(.+)$/.exec(dataUrl ?? '')
  return m ? { type: m[1], body: Buffer.from(m[2], 'base64') } : null
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Caminhos que os telemóveis podem abrir. Tudo o resto é só da janela da app. */
const LAN_PATHS = [/^\/play/, /^\/control/, /^\/assets\//, /^\/images\//, /^\/sounds\//, /^\/fonts\//, /^\/socket\.io/, /^\/api\/play\//, /^\/favicon/, /^\/vana-icon/]
/**
 * Só em desenvolvimento: o Vite serve a interface ficheiro a ficheiro a partir de src/renderer
 * (/main.tsx, /App.tsx, /pages/…, /index.css), por isso os telemóveis também precisam deles.
 * Os menus (/, /conteudo…) continuam fechados: são rotas sem extensão.
 */
const DEV_PATHS = [/^\/@/, /^\/src\//, /^\/node_modules\//, /^\/__vite/, /\.(?:tsx?|jsx?|mjs|css|json|svg|png|jpe?g|webp|woff2?)$/i]

export class LocalServer {
  readonly app = express()
  readonly http = http.createServer(this.app)
  readonly io: Server
  readonly rooms: RoomManager
  readonly content: CommunityContent
  port = 0
  /** false até o anfitrião ler a explicação da Firewall: até lá só se ouve em 127.0.0.1. */
  private lanOpen = false

  constructor(private opts: ServerOptions) {
    this.io = new Server(this.http, { cors: { origin: false }, maxHttpBufferSize: 1e6, pingInterval: 10_000, pingTimeout: 8_000 })
    this.content = new CommunityContent(opts.db)
    this.rooms = new RoomManager(opts.db, this.io, () => this.lanBase())
    this.rooms.onRoomsChanged = () => this.notifyHosts()
    // "Guardar prémios" num jogo oficial → lote assinado na fila de envio.
    this.rooms.onResult = (info, batch, mode) => {
      opts.queue.enqueue(batch, info.title, mode).catch((e) => console.error('[server] lote de resultados', e))
    }
    // VanaDuelo: um jogo a valer pontos entra na fila sozinho, sem ninguém carregar em nada.
    this.rooms.onDuelFinished = (duels) => {
      for (const d of duels) opts.queue.enqueueDuel(d).catch((e) => console.error('[server] jogo do VanaDuelo', e))
    }
    this.routes()
    this.sockets()
  }

  private duelRooms() {
    return this.rooms.openRooms().filter((r) => r.mode === 'duel')
  }

  /** As contas ou os valores do hub mudaram: a sala do VanaDuelo fica a saber. */
  syncDuel() {
    for (const r of this.duelRooms()) this.rooms.dispatch(r.roomId, { role: 'system' }, 'system:hub', this.opts.duelists.paraSala())
  }

  /** O hub respondeu a um jogo: quem ainda está na sala vê logo o que recebeu. */
  duelAnswer(jogo: string, resposta: RespostaJogo) {
    for (const r of this.duelRooms()) this.rooms.dispatch(r.roomId, { role: 'system' }, 'system:answer', { jogo, resposta })
  }

  // ── Rede ─────────────────────────────────────────────────────────────

  /**
   * Fica guardado uns segundos: vai em cada mensagem para cada telemóvel, e perguntar as placas de
   * rede ao Windows demora ~8 ms com o servidor parado (com 50 telemóveis, 0,4 s por resposta).
   */
  get address(): string {
    if (!this.cachedAddress || Date.now() > this.cachedAddress.until) {
      this.cachedAddress = { value: pickAddress(getSetting<string | null>(this.opts.db, 'lanAddress', null)), until: Date.now() + 5000 }
    }
    return this.cachedAddress.value
  }
  private cachedAddress: { value: string; until: number } | null = null

  lanBase() {
    return `http://${this.address}:${this.port}`
  }

  isLanOpen() { return this.lanOpen }

  listen(port: number, lan: boolean): Promise<void> {
    this.port = port
    this.lanOpen = lan
    return new Promise((resolve, reject) => {
      this.http.once('error', reject)
      this.http.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
        this.http.off('error', reject)
        resolve()
      })
    })
  }

  /** Abre o servidor à rede local (passa de 127.0.0.1 para 0.0.0.0). O Windows pergunta pela Firewall aqui. */
  async openToLan() {
    if (this.lanOpen) return
    // As ligações WebSocket já não pertencem ao servidor HTTP (o close() ficava à espera
    // delas para sempre). Fecha-se o transporte: os clientes voltam a ligar sozinhos.
    for (const s of this.io.sockets.sockets.values()) s.conn.close()
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 1500)
      this.http.close(() => { clearTimeout(t); resolve() })
      this.http.closeAllConnections()
    })
    await this.listen(this.port, true)
    console.log(`[server] aberto à rede em ${this.lanBase()}`)
  }

  async attachVite() {
    // Desenvolvimento: o Vite serve a interface com HMR, também para os telemóveis.
    const { createServer } = await import('vite')
    const vite = await createServer({
      configFile: path.join(this.opts.projectRoot, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: { server: this.http } },
      appType: 'spa',
    })
    this.app.use(vite.middlewares)
  }

  // ── HTTP ─────────────────────────────────────────────────────────────

  private requireHost = (req: Request, res: Response, next: NextFunction) => {
    const secret = req.get('x-vana-host') ?? ''
    if (!isLoopback(req.socket.remoteAddress) || !safeEqual(secret, this.opts.hostSecret)) {
      res.status(403).json({ error: 'Só a janela da app pode fazer isto.' })
      return
    }
    next()
  }

  private routes() {
    const app = this.app
    const { db } = this.opts
    app.disable('x-powered-by')

    // Os menus e a apresentação só abrem neste PC: um telemóvel que abra "/" vai para /play.
    app.use((req, res, next) => {
      if (isLoopback(req.socket.remoteAddress)) return next()
      if (LAN_PATHS.some((r) => r.test(req.path))) return next()
      if (this.opts.isDev && DEV_PATHS.some((r) => r.test(req.path))) return next()
      if (req.path.startsWith('/api/')) { res.status(403).json({ error: 'Sem acesso.' }); return }
      res.redirect('/play')
    })

    app.use('/api/host', express.json({ limit: '4mb' }), this.requireHost)

    // Público (telemóveis): a sala existe?
    // Fotos dos membros e logo do clube (modo Oficial). Só com uma sala oficial aberta:
    // vêm do pacote oficial e não vão dentro do estado do jogo (seria pesado a cada mudança).
    // no-cache: o telemóvel guarda a foto mas confirma-a sempre (ETag → 304), para que um
    // pacote novo (foto trocada ou endireitada no site) apareça logo.
    const officialRoomOpen = () => this.rooms.openRooms().some((r) => r.mode === 'official')
    app.get('/api/play/avatar/:id', (req, res) => {
      const pack = officialRoomOpen() ? this.opts.official.packageForImages() : null
      const img = decodeDataUrl(pack?.membros.find((m) => m.id === req.params.id)?.avatarDataUrl)
      if (!img) { res.status(404).end(); return }
      res.set('Cache-Control', 'private, no-cache').type(img.type).send(img.body)
    })
    app.get('/api/play/club-logo', (_req, res) => {
      const pack = officialRoomOpen() ? this.opts.official.packageForImages() : null
      const img = decodeDataUrl(pack?.clube.logoDataUrl)
      if (!img) { res.status(404).end(); return }
      res.set('Cache-Control', 'private, no-cache').type(img.type).send(img.body)
    })

    app.get('/api/play/room', (req, res) => {
      const pin = String(req.query.pin ?? '')
      const room = this.rooms.getByPin(pin)
      if (!room) { res.json({ exists: false }); return }
      const info = this.rooms.info(room)
      res.json({ exists: true, roomId: info.roomId, gameId: info.gameId, mode: info.mode, title: info.title, finished: info.finished })
    })

    // Modo Evento: os inscritos do núcleo escolhido (não vão no estado do jogo, que segue a cada mudança).
    app.get('/api/play/roster', (req, res) => {
      const room = this.rooms.getByPin(String(req.query.pin ?? ''))
      res.set('Cache-Control', 'no-store').json(room?.module.roster?.(room.state, String(req.query.nucleo ?? '')) ?? [])
    })

    const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response) => {
      try {
        const out = fn(req, res)
        if (!res.headersSent) res.json(out ?? { ok: true })
      } catch (e) {
        res.status(400).json({ error: e instanceof Error ? e.message : 'Erro' })
      }
    }

    // Estado geral para os menus
    app.get('/api/host/status', wrap(() => ({
      version: this.opts.appVersion,
      port: this.port,
      lanOpen: this.lanOpen,
      address: this.address,
      lanBase: this.lanBase(),
      interfaces: listInterfaces(),
      rooms: this.rooms.openRooms(),
      recoverable: this.rooms.recoverable(),
      firewallExplained: getSetting(db, 'firewallExplained', false),
      updater: this.opts.updaterStatus(),
      official: { ...this.opts.official.publicStatus(), results: this.opts.queue.status('official') },
      event: { ...this.opts.event.publicStatus(), results: this.opts.queue.status('event') },
      account: this.opts.account.publicStatus(),
      duel: { ...this.opts.duelists.publicStatus(), results: this.opts.queue.status('duel') },
    })))

    app.post('/api/host/network', wrap((req) => {
      const address = req.body?.address
      if (address !== null && !listInterfaces().some((i) => i.address === address)) throw new Error('Placa de rede não encontrada')
      setSetting(db, 'lanAddress', address)
      this.cachedAddress = null
      for (const info of this.rooms.openRooms()) {
        const room = this.rooms.get(info.roomId)
        if (room) this.rooms.broadcast(room)
      }
      return { ok: true, address: this.address }
    }))

    // Depois de o anfitrião ler a explicação, o servidor abre-se à rede (e o Windows pergunta).
    // Responde primeiro: reabrir o servidor corta as ligações que estão abertas.
    app.post('/api/host/firewall-explained', (_req, res) => {
      setSetting(db, 'firewallExplained', true)
      res.json({ ok: true })
      setTimeout(() => { this.openToLan().catch((e) => console.error('[server] openToLan', e)) }, 300)
    })

    // Quests da comunidade
    const c = this.content
    app.get('/api/host/quests', wrap(() => c.listQuests()))
    app.get('/api/host/quests/:id', wrap((req) => {
      const q = c.getQuest(String(req.params.id))
      if (!q) throw new Error('VanaQuest não encontrado')
      return q
    }))
    app.post('/api/host/quests', wrap((req) => c.createQuest(req.body ?? {})))
    app.put('/api/host/quests/:id', wrap((req) => c.updateQuest(String(req.params.id), req.body ?? {})))
    app.post('/api/host/quests/:id/duplicate', wrap((req) => ({ id: c.duplicateQuest(String(req.params.id)) })))
    app.delete('/api/host/quests/:id', wrap((req) => c.deleteQuest(String(req.params.id))))
    app.post('/api/host/quests/:id/questions', wrap((req) => c.addQuestion(String(req.params.id), req.body ?? {})))
    app.put('/api/host/quests/:id/questions/:qid', wrap((req) => c.updateQuestion(String(req.params.id), String(req.params.qid), req.body ?? {})))
    app.delete('/api/host/quests/:id/questions/:qid', wrap((req) => c.deleteQuestion(String(req.params.id), String(req.params.qid))))
    app.post('/api/host/quests/:id/reorder', wrap((req) => c.reorderQuestions(String(req.params.id), Array.isArray(req.body?.ids) ? req.body.ids : [])))
    app.post('/api/host/export', wrap((req) => c.exportQuests(Array.isArray(req.body?.ids) ? req.body.ids : [])))
    app.post('/api/host/import', wrap((req) => c.importFile(String(req.body?.raw ?? ''))))
    // Versículos da comunidade (VanaEspada)
    app.get('/api/host/verses', wrap(() => c.listVerses()))
    app.post('/api/host/verses', wrap((req) => c.upsertVerse(req.body ?? {})))
    app.post('/api/host/verses/:id/active', wrap((req) => c.setVerseActive(String(req.params.id), req.body?.active === true)))
    app.delete('/api/host/verses/:id', wrap((req) => c.deleteVerse(String(req.params.id))))
    app.post('/api/host/verses/export', wrap((req) => c.exportVerses(Array.isArray(req.body?.ids) ? req.body.ids : undefined)))
    // Banco de palavras da comunidade (VanaWords)
    app.get('/api/host/words', wrap(() => c.listWords()))
    app.post('/api/host/words', wrap((req) => c.addWord(req.body?.word)))
    app.post('/api/host/words/bulk', wrap((req) => c.addWords(Array.isArray(req.body?.words) ? req.body.words : [])))
    app.delete('/api/host/words/:id', wrap((req) => c.deleteWord(String(req.params.id))))
    app.post('/api/host/words/export', wrap(() => c.exportWords()))

    const wrapAsync = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
      fn(req).then(
        (out) => { if (!res.headersSent) res.json(out ?? { ok: true }) },
        (e) => { if (!res.headersSent) res.status(400).json({ error: e instanceof Error ? e.message : 'Erro' }) },
      )
    }
    app.get('/api/host/clubs', wrap(() => getSetting(db, 'clubes', embeddedClubs)))
    app.post('/api/host/updates/check', wrapAsync(async () => { await this.opts.checkUpdates?.() }))
    // Conta ligada a este PC
    const acc = this.opts.account
    app.post('/api/host/account/link', wrapAsync((req) => acc.start(req.body?.site, req.body?.deviceName)))
    app.post('/api/host/account/cancel', wrap(() => { acc.cancel(); return acc.publicStatus() }))
    app.post('/api/host/account/check', wrapAsync(async () => { await acc.check(); return acc.publicStatus() }))
    app.post('/api/host/account/unlink', wrapAsync(() => acc.unlink()))
    // Fase 6: "Enviar ao clube" e a secção "Do clube" (só com a conta ligada; jogos da Comunidade)
    app.post('/api/host/quests/:id/suggest', wrapAsync(async (req) => {
      const quest = c.getQuest(String(req.params.id))
      if (!quest) throw new Error('VanaQuest não encontrado')
      return { titulo: await acc.suggest(quest) }
    }))
    app.get('/api/host/club-quests', wrap((_req, res) => { res.json(acc.clubQuests()) })) // null = ainda não há nenhuma
    app.post('/api/host/club-quests/refresh', wrapAsync(() => acc.refreshClubQuests()))
    app.post('/api/host/club-quests/:id/copy', wrap((req) => {
      const quest = acc.getClubQuest(String(req.params.id))
      if (!quest) throw new Error('Quest do clube não encontrada.')
      const file = { formato: 'vana-local', versao: 1, tipo: 'quests', conteudo: [{ title: quest.title, description: quest.description, theme: quest.theme, questions: quest.questions }] }
      return c.importFile(JSON.stringify(file))
    }))
    // VanaDuelo: os jogadores deste aparelho
    const duel = this.opts.duelists
    const duelStatus = () => ({ ...duel.publicStatus(), results: this.opts.queue.status('duel') })
    app.post('/api/host/duel/name', wrapAsync(async (req) => { await duel.setNome(req.body?.name, req.body?.site); return duelStatus() }))
    app.post('/api/host/duel/check', wrapAsync(async () => { await duel.check(true); return duelStatus() }))
    app.post('/api/host/duel/accounts/:id/remove', wrap((req) => { duel.remover(String(req.params.id)); return duelStatus() }))
    app.post('/api/host/duel/reset', wrap(() => {
      if (this.duelRooms().length > 0) throw new Error('Fecha a sala do VanaDuelo primeiro.')
      duel.recomecar()
      return duelStatus()
    }))
    app.post('/api/host/duel/send-results', wrapAsync(async () => { await this.opts.queue.sendDue(true); return duelStatus() }))
    app.post('/api/host/duel/results/:id/dismiss', wrap((req) => { this.opts.queue.dismiss(String(req.params.id)); return duelStatus() }))
    // Modos Oficial (site do clube) e Evento (hub nacional): as mesmas rotas, cada um com a sua ativação.
    for (const mode of ['official', 'event'] as const) {
      const off = this.opts[mode]
      const base = `/api/host/${mode}`
      const fullStatus = () => ({ ...off.publicStatus(), results: this.opts.queue.status(mode) })
      app.get(base, wrap(() => fullStatus()))
      app.post(`${base}/send-results`, wrapAsync(async () => { await this.opts.queue.sendDue(true); return fullStatus() }))
      app.post(`${base}/results/:id/dismiss`, wrap((req) => { this.opts.queue.dismiss(String(req.params.id)); return fullStatus() }))
      app.post(`${base}/activate`, wrapAsync((req) => off.startActivation(req.body?.site, req.body?.deviceName)))
      app.post(`${base}/cancel`, wrap(() => { off.cancelActivation(); return off.publicStatus() }))
      app.post(`${base}/pin`, wrap((req) => { off.setPin(req.body?.pin); return off.publicStatus() }))
      app.post(`${base}/unlock`, wrap((req) => ({ ok: off.unlock(req.body?.pin), status: off.publicStatus() })))
      app.post(`${base}/lock`, wrap(() => { off.lock(); return off.publicStatus() }))
      app.post(`${base}/sync`, wrapAsync(async () => { await off.sync(); return off.publicStatus() }))
      app.post(`${base}/terminate`, wrap(() => {
        if (this.rooms.openRooms().some((r) => r.mode === mode)) throw new Error(`Fecha a sala ${mode === 'event' ? 'do evento' : 'oficial'} antes de terminar a ativação.`)
        // Sem a ativação já não se conseguia assinar os resultados desse jogo.
        if (mode === 'event' && this.rooms.recoverable().some((r) => r.mode === 'event')) throw new Error('Há um jogo do evento por retomar. Retoma-o ou termina-o primeiro.')
        off.terminate()
        return off.publicStatus()
      }))
      // Só com o PIN local (as quests trazem as respostas certas).
      app.get(`${base}/quests`, wrap(() => this.unlockedPackage(mode, 'Escreve o PIN local.').conteudo['vana-quest']))
    }
    // VanaEspada oficial: só quantos versículos com excerto há por dificuldade (para escolher as rondas).
    app.get('/api/host/official/verse-counts', wrap(() => {
      const pack = this.unlockedPackage('official', 'Escreve o PIN local.')
      const usable = (Array.isArray(pack.conteudo['vana-espada']) ? pack.conteudo['vana-espada'] : []).filter((v) => (v.excerpt ?? '').trim().length > 0)
      const by = (d: string) => usable.filter((v) => v.difficulty === d).length
      return { any: usable.length, easy: by('easy'), medium: by('medium'), hard: by('hard') }
    }))

    // Salas
    app.post('/api/host/rooms', wrap((req) => {
      const gameId = req.body?.gameId as GameId
      if (!GAME_IDS.includes(gameId)) throw new Error('Jogo desconhecido')
      if (!['vana-quest', 'vana-camp', 'vana-espada', 'vana-words', 'vana-duelo'].includes(gameId)) throw new Error('Este jogo ainda não está disponível nesta versão.')
      if (gameId === 'vana-duelo') {
        // Modo próprio: cada jogo vale pontos ou não conforme as contas que lá estão.
        if (req.body?.mode !== 'duel') throw new Error('O VanaDuelo só se joga no modo dele.')
        const info = this.rooms.create('vana-duelo', 'duel', {})
        this.syncDuel()
        duel.check(true).catch((e) => console.error('[server] hub do VanaDuelo', e))
        return info
      }
      if (gameId === 'vana-words') return this.createWordsRoom(req.body)
      if (gameId === 'vana-camp') return this.createCampRoom(req.body)
      if (gameId === 'vana-espada') return this.createEspadaRoom(req.body)
      const mode = req.body?.mode
      if (mode === 'official' || mode === 'event') {
        // Só com o PC ativado, o pacote válido e o PIN local escrito.
        const event = mode === 'event'
        const pack = this.unlockedPackage(mode, `Escreve o PIN local para iniciar um jogo ${event ? 'do evento' : 'oficial'}.`)
        if (!pack.jogosAtivos.includes(gameId)) throw new Error(`Este jogo está desligado no ${event ? 'hub nacional' : 'site do clube'}.`)
        const quest = pack.conteudo['vana-quest'].find((q) => q.id === String(req.body?.contentId ?? ''))
        if (!quest || quest.questions.length === 0) throw new Error(`Quest ${event ? 'do evento' : 'oficial'} não encontrada.`)
        return this.rooms.create('vana-quest', mode, {
          quest: { id: quest.id, title: quest.title, description: quest.description, theme: quest.theme },
          questions: quest.questions,
          members: pack.membros.map((m) => ({ id: m.id, nome: m.nome, hasAvatar: !!m.avatarDataUrl, ...(event ? { nucleo_id: m.nucleoId ?? null } : {}) })),
          nucleos: event ? pack.nucleos ?? [] : undefined,
        })
      }
      if (req.body?.mode !== 'community') throw new Error('Modo desconhecido.')
      // "Do clube": quest partilhada pelo clube da conta ligada — continua a ser um jogo da Comunidade.
      const quest = req.body?.source === 'club'
        ? this.opts.account.getClubQuest(String(req.body?.contentId ?? ''))
        : c.getQuest(String(req.body?.contentId ?? ''))
      if (!quest) throw new Error('VanaQuest não encontrado')
      if (quest.questions.length === 0) throw new Error('A quest ainda não tem perguntas.')
      return this.rooms.create('vana-quest', 'community', {
        quest: { id: quest.id, title: quest.title, description: quest.description, theme: quest.theme },
        questions: quest.questions,
      })
    }))
    // O anfitrião que está a jogar neste aparelho conduz o jogo por aqui: a ligação do ecrã dele é a de um jogador.
    app.post('/api/host/rooms/:id/action', wrap((req) => {
      const type = String(req.body?.type ?? '')
      if (!type.startsWith('host:')) throw new Error('Ação inválida.')
      const res = this.rooms.dispatch(String(req.params.id), { role: 'control' }, type, req.body?.payload)
      if (!res.ok) throw new Error(res.error ?? 'Erro')
      return res
    }))
    app.post('/api/host/rooms/:id/close', wrap((req) => this.rooms.close(String(req.params.id))))
    app.post('/api/host/rooms/:id/resume', wrap((req) => {
      const info = this.rooms.resume(String(req.params.id))
      this.syncDuel()
      return info
    }))

    // Interface (produção). Em desenvolvimento quem serve é o Vite (attachVite).
    if (!this.opts.isDev) {
      const dir = this.opts.rendererDir
      app.use(express.static(dir, { index: false, maxAge: '1h' }))
      const indexHtml = path.join(dir, 'index.html')
      app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => {
        if (fs.existsSync(indexHtml)) res.sendFile(indexHtml)
        else res.status(500).send('Interface em falta. Corre "npm run build:renderer".')
      })
    }
  }

  /** O pacote do modo, se o PC estiver ativado e o PIN local escrito (`pinError` = o que dizer se não estiver). */
  private unlockedPackage(mode: ActivatedMode, pinError: string) {
    const off = this.opts[mode]
    const pack = off.package()
    if (!pack) throw new Error(`O modo ${mode === 'event' ? 'Evento' : 'Oficial'} não está disponível neste ${HOST_DEVICE}.`)
    if (!off.isUnlocked()) throw new Error(pinError)
    return pack
  }

  /** VanaCamp: sem conteúdo — só as opções da partida (e, no modo Oficial, os membros). */
  private createCampRoom(body: Record<string, unknown> | undefined) {
    const o = (body?.options ?? {}) as Record<string, unknown>
    const setup = {
      chat_mode: o.chat_mode,
      mayor_mode: o.mayor_mode,
      role_assignment_mode: o.role_assignment_mode,
    } as VCSetup
    if (body?.mode === 'official') {
      const official = this.opts.official
      const pack = official.package()
      if (!pack) throw new Error(`O modo Oficial não está disponível neste ${HOST_DEVICE}.`)
      if (!official.isUnlocked()) throw new Error('Escreve o PIN local para iniciar um jogo oficial.')
      if (!pack.jogosAtivos.includes('vana-camp')) throw new Error('Este jogo está desligado no site do clube.')
      return this.rooms.create('vana-camp', 'official', {
        ...setup,
        members: pack.membros.map((m) => ({ id: m.id, nome: m.nome, hasAvatar: !!m.avatarDataUrl })),
        history: campRoleHistory(this.rooms.closedStates('vana-camp', 'official', 30)),
      })
    }
    if (body?.mode !== 'community') throw new Error('Modo desconhecido.')
    return this.rooms.create('vana-camp', 'community', setup)
  }

  /** VanaEspada: sorteia as rondas do banco de versículos (da comunidade ou do pacote oficial). */
  private createEspadaRoom(body: Record<string, unknown> | undefined) {
    const o = (body?.options ?? {}) as Record<string, unknown>
    const mode = body?.mode === 'official' ? 'official' as const : 'community' as const
    if (body?.mode !== 'official' && body?.mode !== 'community') throw new Error('Modo desconhecido.')
    // Evita repetir os versículos das últimas 3 sessões deste PC (como o site faz por anfitrião).
    const excludeVerseIds = this.rooms.closedStates('vana-espada', mode, 3)
      .flatMap((r) => ((r.state as { rounds?: { verse_id?: string }[] })?.rounds ?? []).map((x) => x.verse_id))
      .filter((x): x is string => typeof x === 'string')
    const base = { rounds: o.rounds, difficulty: o.difficulty, timeSeconds: o.timeSeconds, excludeVerseIds }
    if (mode === 'official') {
      const official = this.opts.official
      const pack = official.package()
      if (!pack) throw new Error(`O modo Oficial não está disponível neste ${HOST_DEVICE}.`)
      if (!official.isUnlocked()) throw new Error('Escreve o PIN local para iniciar um jogo oficial.')
      if (!pack.jogosAtivos.includes('vana-espada')) throw new Error('Este jogo está desligado no site do clube.')
      return this.rooms.create('vana-espada', 'official', {
        ...base,
        verses: Array.isArray(pack.conteudo['vana-espada']) ? pack.conteudo['vana-espada'] : [],
        members: pack.membros.map((m) => ({ id: m.id, nome: m.nome, hasAvatar: !!m.avatarDataUrl })),
      } as VESetup)
    }
    const verses = this.content.listVerses().filter((v) => v.active)
    return this.rooms.create('vana-espada', 'community', { ...base, verses } as VESetup)
  }

  /** VanaWords: o banco de palavras vem da comunidade ou do pacote oficial (só membros, como no site). */
  private createWordsRoom(body: Record<string, unknown> | undefined) {
    if (body?.mode === 'official') {
      const official = this.opts.official
      const pack = official.package()
      if (!pack) throw new Error(`O modo Oficial não está disponível neste ${HOST_DEVICE}.`)
      if (!official.isUnlocked()) throw new Error('Escreve o PIN local para iniciar um jogo oficial.')
      if (!pack.jogosAtivos.includes('vana-words')) throw new Error('Este jogo está desligado no site do clube.')
      return this.rooms.create('vana-words', 'official', {
        wordPool: Array.isArray(pack.conteudo['vana-words']) ? pack.conteudo['vana-words'] : [],
        members: pack.membros.map((m) => ({ id: m.id, nome: m.nome, hasAvatar: !!m.avatarDataUrl })),
        arautoHistory: wordsArautoHistory(this.rooms.closedStates('vana-words', 'official', 50)),
      } as VWSetup)
    }
    if (body?.mode !== 'community') throw new Error('Modo desconhecido.')
    return this.rooms.create('vana-words', 'community', { wordPool: this.content.listWords().map((w) => w.word) } as VWSetup)
  }

  notifyHosts() {
    for (const s of this.io.sockets.sockets.values()) {
      if ((s.data as SocketData).role === 'host') s.emit('host:changed')
    }
  }

  // ── Socket.io ────────────────────────────────────────────────────────

  private sockets() {
    const io = this.io
    const secretOk = (s: Socket, secret: unknown) =>
      isLoopback(s.handshake.address) && typeof secret === 'string' && safeEqual(secret, this.opts.hostSecret)

    io.use((s, next) => {
      const auth = (s.handshake.auth ?? {}) as Partial<SocketAuth> & Record<string, unknown>
      const data = s.data as SocketData
      switch (auth.role) {
        case 'host':
          if (!secretOk(s, auth.hostSecret)) return next(new Error('forbidden'))
          data.role = 'host'
          return next()
        case 'presentation': {
          if (!secretOk(s, auth.hostSecret)) return next(new Error('forbidden'))
          if (!this.rooms.get(String(auth.roomId))) return next(new Error('room-not-found'))
          data.role = 'presentation'
          data.roomId = String(auth.roomId)
          return next()
        }
        case 'control': {
          const room = this.rooms.get(String(auth.roomId))
          if (!room) return next(new Error('room-not-found'))
          if (typeof auth.token !== 'string' || !safeEqual(auth.token, room.controlToken)) return next(new Error('forbidden'))
          data.role = 'control'
          data.roomId = room.id
          return next()
        }
        case 'player': {
          const room = this.rooms.getByPin(String(auth.pin ?? ''))
          if (!room) return next(new Error('room-not-found'))
          data.role = 'player'
          data.roomId = room.id
          // Reconexão: o telemóvel guarda o id e a chave secreta do jogador.
          if (typeof auth.participantId === 'string' && typeof auth.playerKey === 'string') {
            const key = room.module.playerKey(room.state, auth.participantId)
            if (key && safeEqual(key, auth.playerKey)) data.participantId = auth.participantId
          }
          return next()
        }
        default:
          return next(new Error('forbidden'))
      }
    })

    io.on('connection', (s) => {
      const data = s.data as SocketData
      if (data.role !== 'host' && data.roomId) {
        const room = this.rooms.get(data.roomId)
        if (room) this.rooms.attach(room, s)
      }

      s.on('room:sync', () => {
        const room = data.roomId ? this.rooms.get(data.roomId) : undefined
        if (room) this.rooms.sendState(room, s)
      })

      s.on('room:action', (msg: { type?: string; payload?: unknown }, ack?: (r: unknown) => void) => {
        const reply = (r: unknown) => { if (typeof ack === 'function') ack(r) }
        const room = data.roomId ? this.rooms.get(data.roomId) : undefined
        if (!room || typeof msg?.type !== 'string') return reply({ ok: false, error: 'A sala já foi fechada.' })
        const type = msg.type
        // Cada jogo tem o seu prefixo (`camp:*`, `espada:*`…) e cada ação confirma quem a pode
        // pedir, como no site. Ninguém de fora pede ações `system:*`.
        if (type.startsWith('system:')) return reply({ ok: false, error: 'Ação inválida.' })
        // Consultas (só leem): progresso, papéis, o meu palpite…
        const readOnly = /^[a-z]+:(get|preview)/.test(type)
        if (data.role === 'control') {
          if (type.startsWith('player:')) return reply({ ok: false, error: 'Ação inválida.' })
          // Um comando "só a ver" pode consultar, mas não mudar nada.
          if (!readOnly && !this.rooms.isActiveControl(room, s)) return reply({ ok: false, error: 'Outro ecrã tem o comando.' })
          return reply(this.rooms.dispatch(room.id, { role: 'control' }, type, msg.payload))
        }
        if (data.role === 'player') {
          if (type.startsWith('host:') || !data.participantId) return reply({ ok: false, error: 'Ação inválida.' })
          return reply(this.rooms.dispatch(room.id, { role: 'player', playerId: data.participantId }, type, msg.payload))
        }
        // O projetor faz consultas e, como no site, pede as transições por tempo do VanaEspada
        // (o servidor só as aceita quando o tempo acabou).
        if (data.role === 'presentation' && (readOnly || PRESENTATION_ACTIONS.has(type))) {
          return reply(this.rooms.dispatch(room.id, { role: 'presentation' }, type, msg.payload))
        }
        return reply({ ok: false, error: 'Ação inválida.' })
      })

      // Jogador entra na sala de espera (escreve o nome).
      s.on('play:join', (payload: { name?: string; userId?: string | null; nucleoId?: string | null; conta?: string; codigoPin?: string }, ack?: (r: unknown) => void) => {
        const reply = (r: unknown) => { if (typeof ack === 'function') ack(r) }
        const room = data.roomId ? this.rooms.get(data.roomId) : undefined
        if (data.role !== 'player' || !room) return reply({ ok: false, error: 'PIN inválido ou sessão não encontrada.' })
        if (data.participantId) {
          return reply({ ok: true, reply: { participantId: data.participantId, sessionId: room.id } })
        }
        let conta
        if (room.mode === 'duel' && payload?.conta) {
          try { conta = this.opts.duelists.confirmar(payload.conta, payload.codigoPin) } catch (e) { return reply({ ok: false, error: e instanceof Error ? e.message : 'Erro' }) }
        }
        const res = this.rooms.dispatch(room.id, { role: 'system' }, 'system:join', { name: payload?.name, userId: payload?.userId ?? null, nucleoId: payload?.nucleoId ?? null, conta })
        const r = res.reply as { participantId?: string; playerKey?: string } | undefined
        if (res.ok && r?.participantId) {
          data.participantId = r.participantId
          this.rooms.markPresent(room, r.participantId, s.id)
          this.rooms.sendState(room, s)
        }
        reply(res)
      })

      // VanaDuelo: escolher ou ligar uma conta. Só para quem está numa sala dele, e nunca passa pelo estado do jogo.
      s.on('duel:account', (msg: { op?: string; [k: string]: unknown }, ack?: (r: unknown) => void) => {
        const room = data.roomId ? this.rooms.get(data.roomId) : undefined
        const run = async (): Promise<unknown> => {
          if (data.role !== 'player' || room?.mode !== 'duel') throw new Error('A sala já foi fechada.')
          const d = this.opts.duelists
          switch (msg?.op) {
            case 'list': {
              const { contas, nome, bloqueado } = d.publicStatus()
              return { aparelho: nome, bloqueado, contas: contas.map(({ id, nome, classe, nucleo, temPin }) => ({ id, nome, classe, nucleo, temPin })) }
            }
            case 'link': {
              const r = await d.ligar(data.duelLink)
              data.duelLink = r.pedido
              return r
            }
            case 'link-status': return d.ligacao(msg.pedido)
            case 'pin': return d.escolherPin(msg.pedido, msg.pin, msg.nome)
            case 'remove': return d.remover(d.confirmar(msg.conta, msg.pin).id)
            // Quem já está na sala sem conta passa a usar a dele.
            case 'use': {
              const conta = d.confirmar(msg.conta, msg.pin)
              const res = this.rooms.dispatch(room.id, { role: 'system' }, 'system:account', { participantId: data.participantId, conta })
              if (!res.ok) throw new Error(res.error ?? 'Erro')
              return null
            }
            default: throw new Error('Ação inválida.')
          }
        }
        run().then(
          (reply) => { if (typeof ack === 'function') ack({ ok: true, reply }) },
          (e) => { if (typeof ack === 'function') ack({ ok: false, error: e instanceof Error ? e.message : 'Erro' }) },
        )
      })

      s.on('control:claim', () => {
        const room = data.roomId ? this.rooms.get(data.roomId) : undefined
        if (room && data.role === 'control') this.rooms.claimControl(room, s)
      })

      // Reações em emoji: os telemóveis só ENVIAM e só a apresentação recebe (como no site).
      s.on('reaction:taps', (payload: { e?: unknown }) => {
        if (data.role !== 'player' || !data.participantId || !data.roomId) return
        const room = this.rooms.get(data.roomId)
        if (!room) return
        const ids = this.io.sockets.adapter.rooms.get(`room:${room.id}`) ?? new Set<string>()
        for (const id of ids) {
          const other = this.io.sockets.sockets.get(id)
          if ((other?.data as SocketData | undefined)?.role === 'presentation') {
            other!.emit('reaction:taps', { pid: data.participantId, e: Array.isArray(payload?.e) ? payload.e.slice(0, 12) : [] })
          }
        }
      })

      s.on('disconnect', () => this.rooms.detach(s))
    })
  }

  close() {
    this.rooms.dispose()
    this.io.close()
    this.http.closeAllConnections()
    this.http.close()
  }
}
