/**
 * Estado do VanaQuest em memória. Tem a mesma forma das tabelas do site
 * (vana_quest_sessions / _participants / _answers / _questions) para os ecrãs
 * copiados funcionarem sem mudar a lógica.
 */

export type VQStatus =
  | 'waiting'
  | 'quest_intro'
  | 'question_intro'
  | 'question_active'
  | 'question_results'
  | 'question_leaderboard'
  | 'finished'

export interface VQSession {
  id: string
  status: VQStatus
  pin: string
  current_question_index: number
  /** Início de cada fase com tempo (intro do quiz, intro da pergunta, pergunta ativa), relógio do servidor. */
  question_started_at: string | null
  ended_at: string | null
  created_at: string
  vana_quests: { title: string; theme: string }
}

export interface VQQuestion {
  id: string
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_option: string
  explanation: string | null
  time_seconds: number
  points_multiplier: number
  question_order: number
}

export interface VQParticipant {
  id: string
  /** Chave secreta para o telemóvel voltar a entrar como este jogador. Nunca sai para outros ecrãs. */
  player_key: string
  user_id: string | null
  guest_name: string | null
  is_guest: boolean
  display_name: string
  avatar_url: string | null
  total_points: number
  correct_answers: number
  current_streak: number
  max_streak: number
  rewards_recipient_id: string | null
  rewards_skipped: boolean
  joined_at: string
  /** Modo Oficial: o anfitrião libertou este membro para entrar noutro telemóvel. */
  released?: boolean
  /** Modo Evento: o núcleo do inscrito, ou o que o convidado indicou. */
  nucleo_id?: string | null
}

/** Membro do clube (modo Oficial), vindo do pacote oficial. */
export interface VQMember {
  id: string
  nome: string
  /** Tem foto no pacote oficial (senão o ecrã mostra a inicial do nome). */
  hasAvatar?: boolean
  /** Modo Evento: o núcleo da inscrição. */
  nucleo_id?: string | null
}

export interface VQAnswer {
  id: string
  participant_id: string
  question_id: string
  chosen_option: string
  elapsed_ms: number
  is_correct: boolean
  speed_points: number
  streak_bonus: number
  final_points: number
  streak_at_answer: number
  created_at: string
}

export interface VQState {
  session: VQSession
  quest: { id: string; title: string; description: string | null; theme: string }
  questions: VQQuestion[]
  participants: VQParticipant[]
  answers: VQAnswer[]
  /** Comandos do anfitrião para a apresentação (antes ia por broadcast). */
  display: { qrZoomed: boolean; musicEnabled: boolean }
  /** "Guardar prémios" (modo Oficial). */
  rewards_saved_at: string | null
  /** Modo Oficial: lista "Quem és tu?" (null no modo Comunidade). */
  members: VQMember[] | null
  /** Modo Evento: os núcleos participantes. */
  nucleos?: { id: string; nome: string }[]
}

/** Participante como o veem a apresentação e o comando (sem a chave secreta). */
export type VQPublicParticipant = Omit<VQParticipant, 'player_key'>

export interface VQPresentationView {
  session: VQSession
  questions: VQQuestion[]
  participants: VQPublicParticipant[]
  /** Só as respostas da pergunta atual. */
  answers: Pick<VQAnswer, 'id' | 'participant_id' | 'question_id' | 'chosen_option' | 'is_correct'>[]
  display: VQState['display']
  rewards_saved_at: string | null
}

/** Pergunta como a vê o telemóvel do jogador: sem texto, opções nem resposta certa. */
export interface VQPlayerQuestion {
  id: string
  time_seconds: number
  points_multiplier: number
}

export interface VQPlayerView {
  session: VQSession
  questions: VQPlayerQuestion[]
  /** null = já não está na sala (expulso ou removido por inatividade). */
  me: null | {
    id: string
    display_name: string
    is_guest: boolean
    avatar_url: string | null
    /** Pontos/estatísticas só a partir dos resultados da pergunta (não revelam a resposta antes). */
    stats: { total_points: number; correct_answers: number; current_streak: number } | null
    rewards_recipient_id: string | null
    rewards_skipped: boolean
  }
  /** A resposta deste jogador à pergunta atual. A correção só vem depois de fechar a pergunta. */
  myAnswer: null | { question_id: string; chosen: string; isCorrect?: boolean; finalPoints?: number }
  answeredCount: number
  playersCount: number
  /** Classificação (só na classificação e no fim). */
  rank: null | { rank: number; total: number; pointsToNext: number | null; topPoints: number }
  /**
   * Modo Oficial: os membros do clube, para "Quem és tu?" (antes de entrar) e para os
   * convidados escolherem a quem doam os pontos (no fim). `taken` = já está na sala.
   */
  members: { id: string; nome: string; avatar_url: string | null; taken: boolean }[] | null
  /** Modo Evento, antes de entrar: os núcleos. Os nomes de cada um pedem-se a /api/play/roster. */
  nucleos: { id: string; nome: string }[] | null
}
