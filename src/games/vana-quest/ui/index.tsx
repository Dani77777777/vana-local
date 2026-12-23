/**
 * VanaQuest — ligação dos ecrãs copiados do site à sala local.
 * Faz o papel das páginas do site (app/jogos/vana-quest/[sessionId]/{present,control,play}).
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import type { GameUiModule } from '../../ui-types'
import { useRoom } from '@app/renderer/lib/room'
import { CommunityFrame } from '@app/renderer/components/CommunityBanner'
import { Presentation } from './Presentation'
import { HostControl } from './HostControl'
import { PlayerScreen } from './PlayerScreen'
import { JoinForm } from './JoinForm'
import { joinSession } from './actions'
import { VanaQuestThemeScope } from './themes/VanaQuestThemeScope'
import { QuestLibraryPage } from './LibraryPage'
import { MemberPicker } from './MemberPicker'
import { EventPicker } from './EventPicker'
import type { VQPlayerView, VQPresentationView } from '../types'
import { forgetStoredPlayer, readStoredPlayer, writeStoredPlayer } from '@app/renderer/lib/player-storage'

function VQPresentation() {
  const { msg } = useRoom()
  if (!msg) return null
  const view = msg.view as VQPresentationView
  return (
    <CommunityFrame community={msg.mode === 'community'} surface="projector">
      {/* Tema da quest (normal, natal, ...) */}
      <VanaQuestThemeScope themeId={view.session.vana_quests.theme} surface="projector">
        <Presentation
          key={msg.roomId}
          sessionId={msg.roomId}
          initialSession={view.session}
          questions={view.questions}
          siteUrl={msg.lanBase}
          community={msg.mode === 'community'}
        />
      </VanaQuestThemeScope>
      {/* Modo Oficial: logo do clube (do pacote oficial), discreto no canto. */}
      {msg.mode === 'official' && (
        <img
          src="/api/play/club-logo"
          alt=""
          onError={(e) => { e.currentTarget.style.display = 'none' }}
          className="fixed right-4 bottom-4 z-[2147481000] w-16 h-16 object-cover rounded-2xl opacity-90 pointer-events-none shadow-lg ring-2 ring-white/30"
        />
      )}
    </CommunityFrame>
  )
}

function VQControl() {
  const { msg } = useRoom()
  if (!msg) return null
  const view = msg.view as VQPresentationView
  return (
    <CommunityFrame community={msg.mode === 'community'} surface="phone">
      <HostControl
        key={msg.roomId}
        sessionId={msg.roomId}
        initialSession={view.session}
        questions={view.questions}
        siteUrl={msg.lanBase}
        themeId={view.session.vana_quests.theme}
        community={msg.mode === 'community'}
        event={msg.mode === 'event'}
        controlActive={msg.controlActive !== false}
      />
    </CommunityFrame>
  )
}

function VQPlayer({ pin }: { pin: string }) {
  const { msg, status } = useRoom()
  const navigate = useNavigate()
  const [stored, setStored] = useState(() => readStoredPlayer(pin))
  // Um jogador guardado de outra sala com o mesmo PIN (outro dia) não conta.
  const joined = stored && msg && stored.sessionId === msg.roomId ? stored : null
  const view = msg?.view as VQPlayerView | undefined

  useEffect(() => { setStored(readStoredPlayer(pin)) }, [pin])

  const forget = () => forgetStoredPlayer(pin)
  const [asGuest, setAsGuest] = useState(false)

  const join = async (name: string, userId: string | null, nucleoId: string | null = null): Promise<string | null> => {
    const res = await joinSession(pin, name, userId, nucleoId)
    if ('error' in res) return res.error
    const entry = { sessionId: res.sessionId, participantId: res.participantId, playerKey: res.playerKey }
    writeStoredPlayer(pin, entry)
    setStored(entry)
    return null
  }

  if (!msg || !view) {
    return (
      <div className="min-h-[100dvh] bg-gradient-to-br from-blue-900 via-blue-900 to-indigo-900 flex items-center justify-center text-sky-200">
        {status === 'offline' ? 'A ligar ao jogo…' : 'A entrar…'}
      </div>
    )
  }

  const community = msg.mode === 'community'

  // Modo Evento: escolher o núcleo e depois o nome (ou entrar como convidado).
  if (!view.me && !joined && view.nucleos) {
    return (
      <EventPicker
        pin={pin}
        nucleos={view.nucleos}
        gameStarted={view.session.status !== 'waiting'}
        onPick={(id) => join('', id)}
        onGuest={(name, nucleoId) => join(name, null, nucleoId)}
      />
    )
  }

  // Modo Oficial: escolher o nome na lista de membros (ou entrar como convidado).
  if (!view.me && !joined && !community && view.members && !asGuest) {
    return (
      <MemberPicker
        members={view.members}
        gameStarted={view.session.status !== 'waiting'}
        onPick={(id) => join('', id)}
        onGuest={() => setAsGuest(true)}
      />
    )
  }

  // Ainda não entrou: nome (o PIN já veio do QR).
  if (!view.me && !joined) {
    return (
      <CommunityFrame community={community} surface="phone">
        <div className="min-h-screen bg-gradient-to-br from-blue-900 via-blue-900 to-indigo-900">
          <JoinForm
            user={null}
            profile={null}
            initialPin={pin}
            externalError={view.session.status !== 'waiting' ? 'O jogo já começou. Espera pelo próximo ou fala com o anfitrião.' : ''}
            onJoin={async (typedPin, name) => {
              if (typedPin !== pin) {
                navigate(`/play?pin=${typedPin}`)
                return null
              }
              return join(name, null)
            }}
          />
        </div>
      </CommunityFrame>
    )
  }

  return (
    <CommunityFrame community={community} surface="phone">
      <VanaQuestThemeScope themeId={view.session.vana_quests.theme} surface="phone">
        <PlayerScreen
          key={msg.roomId}
          sessionId={msg.roomId}
          // Membro do clube (modo Oficial): sem escolha de destinatário e com os prémios no fim.
          userId={view.me && !view.me.is_guest ? view.me.id : null}
          userProfile={{ full_name: view.me?.display_name ?? '', avatar_url: view.me?.avatar_url ?? null }}
          initialSession={view.session}
          questions={view.questions}
          allMembers={(view.members ?? []).map((m) => ({ id: m.id, full_name: m.nome, section: '', avatar_url: m.avatar_url }))}
          community={community}
          event={msg.mode === 'event'}
          joinedParticipantId={joined?.participantId ?? null}
          onForget={forget}
        />
      </VanaQuestThemeScope>
    </CommunityFrame>
  )
}

export const vanaQuestUi: GameUiModule = {
  id: 'vana-quest',
  nome: 'VanaQuest',
  logo: '/images/VanaQuest.png',
  contentKind: 'quests',
  Presentation: VQPresentation,
  Control: VQControl,
  Player: VQPlayer,
  ContentEditor: QuestLibraryPage,
}
