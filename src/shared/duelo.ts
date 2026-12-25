/** VanaDuelo: o que o hub nacional diz sobre pontos e contas (contrato em desbravadores-portugal/lib/vana-duelo). */

/** Os valores em vigor. Vêm sempre do hub: a app não tem nenhum escrito no código. */
export interface ConfigDuelo {
  ligado: boolean
  vitoria_xp: number
  vitoria_gold: number
  participacao_xp: number
  participacao_gold: number
  max_por_dia: number
}

/** Uma conta tal como o hub a dá à app. Nunca o email, a foto ou o identificador do membro. */
export interface ContaHub {
  /** Id da ligação entre a conta e este aparelho. */
  id: string
  /** null = o hub não sabe o nome: a pessoa escreve-o na app. */
  nome: string | null
  classe: string | null
  nucleo: { id: string; nome: string }
  ganhaPontos: boolean
  motivo: string | null
  motivoTexto: string | null
}

/** O que um telemóvel vê ao escolher o nome. */
export interface ContaNaLista {
  id: string
  nome: string
  classe: string | null
  nucleo: string
  /** Sem PIN (a pessoa não chegou a escolhê-lo): só entra depois de ligar a conta outra vez. */
  temPin: boolean
}

/** O que os jogos precisam de saber do hub; fica guardado no estado da sala. */
export interface HubNaSala {
  config: ConfigDuelo | null
  contas: ContaHub[]
}

/** Resposta do hub a um jogo enviado: o que cada conta (id da ligação) recebeu, ou porque é que o recusou. */
export type RespostaJogo =
  | { contas: { conta: string; xp: number; gold: number; motivoTexto: string | null }[] }
  | { recusado: string }

/** Como vai o pedido de ligação de um telemóvel. */
export type EstadoLigacao =
  | { estado: 'espera'; codigo: string; url: string; expiraEm: string; semNet: boolean }
  | { estado: 'ligada'; conta: ContaNaLista; precisaNome: boolean }
  | { estado: 'falhou'; erro: string }
