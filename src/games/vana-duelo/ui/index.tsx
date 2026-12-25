/**
 * VanaDuelo — ligação dos ecrãs à sala local. Não tem versão no site: foi feito para esta app.
 * O anfitrião também pode jogar no próprio aparelho (HostPlayer, aberto por RoomPage.tsx).
 */
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { Smartphone } from 'lucide-react'
import type { GameUiModule } from '../../ui-types'
import { COMMUNITY_BANNER_TEXT_NO_CONTENT } from '@app/shared/constants'
import { HOST_DEVICE } from '@app/shared/device'
import { useRoom } from '@app/renderer/lib/room'
import { hostApi, hostBridge } from '@app/renderer/lib/host'
import { CommunityFrame } from '@app/renderer/components/CommunityBanner'
import { forgetStoredPlayer, writeStoredPlayer } from '@app/renderer/lib/player-storage'
import { Projetor } from './Projetor'
import { Jogador, type Anfitriao } from './Jogador'
import { Botoes, Entrada, ListaJogadores, type Mandar } from './Painel'
import { Escolher } from './Conta'
import { LOGO, Placar, Vale, fundo, nomeDe, textoFim, textoParado, useVista } from './partes'

const Moldura = ({ vale, surface = 'phone', children }: { vale: boolean; surface?: 'phone' | 'projector'; children: React.ReactNode }) => (
  <CommunityFrame community surface={surface} valid={vale} text={vale ? 'Jogo a valer pontos — o hub confirma no fim.' : COMMUNITY_BANNER_TEXT_NO_CONTENT}>{children}</CommunityFrame>
)

function DueloPresentation() {
  const { msg, vista } = useVista()
  if (!msg || !vista) return null
  return <Moldura vale={vista.vale} surface="projector"><Projetor vista={vista} pin={msg.pin} lanBase={msg.lanBase} /></Moldura>
}

function DueloControl() {
  const { msg, vista } = useVista()
  const { action } = useRoom()
  const navigate = useNavigate()
  if (!msg || !vista) return null
  const mandar: Mandar = async (tipo, payload) => {
    const r = await action(tipo, payload)
    return r.ok ? null : r.error ?? 'Erro'
  }
  const { status } = vista.session
  const fim = textoFim(vista)
  const parado = vista.fase?.tipo === 'espera' || vista.fase?.tipo === 'pausa' ? textoParado(vista) : null
  return (
    <Moldura vale={vista.vale}>
      <div className={`min-h-[100dvh] ${fundo} text-white`}>
        <div className="max-w-md mx-auto p-4 space-y-4">
          <div className="flex items-center gap-3">
            <img src={LOGO} alt="" className="w-12 h-12" />
            <div className="min-w-0">
              <h1 className="font-black text-xl">VanaDuelo</h1>
              <p className="text-sm text-white/85">
                {status === 'lobby' ? `Jogadores: ${vista.jogadores.length} de ${vista.maximo}`
                  : status === 'finished' ? fim.titulo
                  : parado ? parado.titulo
                  : vista.prova ? `${vista.prova.desempate ? 'Desempate' : `Prova ${vista.prova.n}`} · ${vista.prova.nome}`
                  : vista.proxima ? `A seguir: ${vista.proxima.nome}` : ''}
              </p>
            </div>
          </div>
          {status === 'lobby' && <Entrada url={`${msg.lanBase}/play?pin=${msg.pin}`} pin={msg.pin} />}
          {status !== 'playing' && <Vale {...vista.proximo} />}
          {status === 'finished' && <><p className="text-white/85">{fim.texto}</p><Placar vista={vista} /></>}
          {status === 'finished' && vista.desforra.length > 0 && <p className="text-sm text-white/85">Querem a desforra: {vista.desforra.map((id) => nomeDe(vista, id)).join(', ')}.</p>}
          {parado && <p className="text-white/85">{parado.texto}</p>}
          <Botoes vista={vista} mandar={mandar} />
          {hostBridge() && (
            <button onClick={() => navigate('?ver=jogar')} className="w-full flex items-center justify-center gap-2 rounded-2xl bg-white text-slate-950 font-black text-lg py-4"><Smartphone className="w-5 h-5" /> Jogar neste {HOST_DEVICE}</button>
          )}
          <ListaJogadores vista={vista} mandar={mandar} />
          {status === 'playing' && <p className="text-sm text-white/80">O jogo avança sozinho. Este ecrã só é preciso para pausar, tirar alguém ou terminar.</p>}
        </div>
      </div>
    </Moldura>
  )
}

function DueloPlayer({ pin, anfitriao }: { pin: string; anfitriao?: Anfitriao }) {
  const { msg, vista } = useVista()
  const { status, removed, emit } = useRoom()
  useEffect(() => { if (removed) forgetStoredPlayer(pin) }, [removed, pin])

  if (!msg || !vista) return <div className={`min-h-[100dvh] ${fundo} flex items-center justify-center text-white/85`}>{status === 'offline' ? 'A ligar ao jogo…' : 'A entrar…'}</div>

  // O servidor é que sabe se este telemóvel já tem lugar (a chave guardada vai em cada ligação).
  if (!vista.me) {
    const entrar = async (quem: { name: string } | { conta: string; codigoPin: string }) => {
      try {
        const r = (await emit('play:join', quem)) as { ok: boolean; error?: string; reply?: { participantId: string; playerKey: string } }
        if (!r.ok || !r.reply) return r.error ?? 'Erro ao entrar.'
        writeStoredPlayer(pin, { sessionId: msg.roomId, participantId: r.reply.participantId, playerKey: r.reply.playerKey })
        return null
      } catch {
        return 'Sem ligação ao jogo. Confirma que estás na mesma rede Wi-Fi.'
      }
    }
    return (
      <Moldura vale={vista.vale}>
        <Escolher
          soSemConta={msg.mode !== 'duel'}
          aviso={removed?.reason === 'removed' ? 'O anfitrião tirou-te da sala.' : removed ? 'Estiveste muito tempo sem ligação. Entra outra vez.' : ''}
          fechado={vista.session.status !== 'lobby' ? 'O jogo já começou. Espera pelo próximo.' : vista.jogadores.length >= vista.maximo ? `A sala está cheia (${vista.maximo} jogadores).` : ''}
          semConta={(name) => entrar({ name })}
          comConta={(conta, codigoPin) => entrar({ conta, codigoPin })}
          voltar={anfitriao?.verSala}
        />
      </Moldura>
    )
  }
  return <Moldura vale={vista.vale}><Jogador vista={vista} pin={msg.pin} lanBase={msg.lanBase} anfitriao={anfitriao} /></Moldura>
}

/** O anfitrião a jogar: a ligação é a de um jogador, por isso as ordens vão pela rota do anfitrião. */
const DueloHostPlayer: GameUiModule['HostPlayer'] = ({ pin, roomId, onShowRoom, onClose }) => (
  <DueloPlayer
    pin={pin}
    anfitriao={{
      mandar: (type, payload) => hostApi('POST', `/rooms/${roomId}/action`, { type, payload }).then(() => null, (e) => (e instanceof Error ? e.message : 'Erro')),
      verSala: onShowRoom,
      fechar: onClose,
    }}
  />
)

export const vanaDueloUi: GameUiModule = {
  id: 'vana-duelo',
  nome: 'VanaDuelo',
  logo: LOGO,
  contentKind: null,
  Presentation: DueloPresentation,
  Control: DueloControl,
  Player: DueloPlayer,
  HostPlayer: DueloHostPlayer,
}
