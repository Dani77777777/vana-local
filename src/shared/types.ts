import type { GameId } from './constants'

/** Modos em que este aparelho é ativado num site e lhe envia os jogos (clube ou hub nacional). */
export type ActivatedMode = 'official' | 'event'
/**
 * Modo da sala. O aviso depende do CONTEÚDO, não de haver uma conta iniciada.
 * `duel` é só do VanaDuelo: cada jogo diz se vale pontos. O modo Comunidade nunca dá XP nem Gold.
 */
export type RoomMode = 'community' | ActivatedMode | 'duel'
/** Os modos que têm jogos na fila de envio. */
export type QueueMode = Exclude<RoomMode, 'community'>

/** Quem está a ver: a apresentação (PC), o comando do anfitrião, ou um jogador. */
export type Viewer = 'presentation' | 'control' | { playerId: string }

/** Tipos de conteúdo editável (null = o jogo não tem conteúdo, ex.: VanaCamp). */
export type ContentKind = 'quests' | 'verses' | 'sketch-packs' | 'word-bank'

/** O que o núcleo dá a um módulo em cada chamada. */
export interface RoomContext {
  roomId: string
  pin: string
  mode: RoomMode
  /** Relógio do servidor local (o único relógio do jogo). */
  nowMs: number
  /** Gera um id único (uuid). */
  newId: () => string
}

/** Resultado de uma ação: o estado novo e, opcionalmente, uma resposta para quem a pediu. */
export interface HandlerResult<S> {
  state: S
  reply?: unknown
  /** Mensagem para o comando do anfitrião (ex.: "X saiu da sala"). */
  toast?: { message: string; description?: string; icon?: string }
  /** Jogadores que deixaram de estar na sala (para lhes avisar o ecrã). */
  removed?: { playerId: string; reason: 'inactive' | 'removed' }[]
  /** Modos Oficial e Evento: o anfitrião guardou os resultados — o núcleo cria o lote para enviar ao site. */
  resultReady?: boolean
}

/** Quem pede a ação. */
export type Actor =
  | { role: 'control' }
  | { role: 'presentation' }
  | { role: 'player'; playerId: string }
  | { role: 'system' }

export type Handler<S> = (ctx: RoomContext, state: S, actor: Actor, payload: unknown) => HandlerResult<S>

/** Registo completo de um jogo oficial, para enviar ao site (fase 3). */
export interface ResultBatch {
  local_session_id: string
  game_id: GameId
  played_at: string
  content_ids: string[]
  participants: {
    local_id: string
    user_id: string | null
    guest_name: string | null
    rewards_recipient_id: string | null
    rewards_skipped: boolean
    /** Só no modo Evento: o nome mostrado e o núcleo (a inscrição pode ter sido retirada entretanto). */
    nome?: string
    nucleo_id?: string | null
  }[]
  actions: unknown[]
}

/**
 * Parte de SERVIDOR de um módulo de jogo (corre no processo principal).
 * A parte de interface (ecrãs React) está em `src/games/<id>/ui` — ver GameUiModule.
 * Ficam separadas porque o processo principal não pode carregar React.
 */
export interface GameServerModule<S = unknown> {
  id: GameId
  nome: string
  contentKind: ContentKind | null
  createRoom(ctx: RoomContext, setup: unknown): S
  /** Ações dos jogadores, do anfitrião e do sistema (entrar, sair por presença). */
  handlers: Record<string, Handler<S>>
  /** Avanços automáticos por tempo. Devolve o mesmo objeto se nada mudou. */
  onTick?(ctx: RoomContext, state: S): S
  /** A app fechou à força e a sala foi retomada: recomeça a fase com tempo. */
  onResume?(ctx: RoomContext, state: S): S
  /** O que cada ecrã pode ver (ex.: papéis secretos do VanaCamp, palavra do VanaSketch). */
  publicState(state: S, viewer: Viewer, ctx: Pick<RoomContext, 'mode' | 'nowMs'>): unknown
  /** Modo Evento: os inscritos de um núcleo, para escolher o nome (pedidos à parte: podem ser centenas). */
  roster?(state: S, nucleoId: string): { id: string; nome: string; taken: boolean }[]
  /** O jogador ainda está na sala? (para reconexões) */
  hasPlayer(state: S, playerId: string): boolean
  /** Chave secreta do jogador (o telemóvel prova que é ele ao voltar a ligar). */
  playerKey(state: S, playerId: string): string | null
  /** O jogo já acabou? (a sala pode ser fechada sem aviso) */
  isFinished(state: S): boolean
  /** Título curto para listas (ex.: nome da quest). */
  title(state: S): string
  buildResultBatch(state: S, ctx: Pick<RoomContext, 'roomId'>): ResultBatch
  /** Só no modo `duel`: os jogos acabados que valem pontos. Entram sozinhos na fila de envio. */
  finishedDuels?(state: S): FinishedDuel[]
}

/** Um jogo do VanaDuelo para o hub: o registo completo e a conta de cada jogador (os convidados não têm). */
export interface FinishedDuel {
  jogo: { id: string; inicio: number }
  /** jogador → id da ligação da conta */
  contas: Record<string, string>
}

/** Informação da sala aberta para os menus do PC. */
export interface RoomInfo {
  roomId: string
  gameId: GameId
  mode: RoomMode
  pin: string
  title: string
  controlToken: string
  finished: boolean
  createdAt: string
}

/** Mensagem `room:state` enviada a cada ecrã. */
export interface RoomStateMessage<V = unknown> {
  roomId: string
  gameId: GameId
  mode: RoomMode
  pin: string
  /** Hora do servidor quando a mensagem saiu (para acertar o relógio do telemóvel). */
  serverNow: number
  /** Só no comando: este ecrã tem o comando, ou outro telemóvel tomou-o. */
  controlActive?: boolean
  /** Endereço para os jogadores (http://IP:porta). */
  lanBase: string
  view: V
}

/** Autenticação do socket. */
export type SocketAuth =
  | { role: 'host'; hostSecret: string }
  | { role: 'presentation'; hostSecret: string; roomId: string }
  | { role: 'control'; roomId: string; token: string }
  | { role: 'player'; pin: string; participantId?: string; playerKey?: string }

export interface ActionAck {
  ok: boolean
  reply?: unknown
  error?: string
}

/** Uma quest da comunidade, guardada no SQLite da app. */
export interface CommunityQuest {
  id: string
  title: string
  description: string | null
  theme: string
  created_at: string
  updated_at: string
  questions: CommunityQuestion[]
}

export interface CommunityQuestion {
  id: string
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_option: 'A' | 'B' | 'C' | 'D'
  explanation: string | null
  time_seconds: number
  points_multiplier: number
  question_order: number
}

/** Ficheiro `.vana` para trocar conteúdo. Importado = SEMPRE Comunidade. */
export interface VanaFile {
  formato: 'vana-local'
  versao: 1
  tipo: ContentKind
  conteudo: unknown
}
