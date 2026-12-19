/**
 * VanaCamp — ligação dos ecrãs copiados do site à sala local.
 * Faz o papel das páginas do site (app/jogos/vana-camp/[sessionId]/{page,control,present,as/[playerId]}):
 * a mesma escolha de ecrã por fase, a partir do estado que o servidor local envia.
 */
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import type { GameUiModule } from '../../ui-types'
import { useRoom } from '@app/renderer/lib/room'
import { CommunityFrame } from '@app/renderer/components/CommunityBanner'
import { forgetStoredPlayer, readStoredPlayer, writeStoredPlayer } from '@app/renderer/lib/player-storage'
import { MemberPicker } from '@app/games/vana-quest/ui/MemberPicker'
import type { VCView } from '../server'
import { PlayerLobby } from './PlayerLobby'
import { RoleReveal } from './RoleReveal'
import { NightScreen } from './NightScreen'
import { DayAnnouncement } from './DayAnnouncement'
import { DayScreen } from './DayScreen'
import { DayResultScreen } from './DayResultScreen'
import { MayorElectionScreen } from './MayorElectionScreen'
import { WaitingPhase } from './WaitingPhase'
import { HostLobby } from './HostLobby'
import { HostRolePreview } from './HostRolePreview'
import { HostRevealMonitor } from './HostRevealMonitor'
import { HostNightMonitor } from './HostNightMonitor'
import { HostDayMonitor } from './HostDayMonitor'
import { HostMayorElectionMonitor } from './HostMayorElectionMonitor'
import { HostFinishedPanel } from './HostFinishedPanel'
import { HostDebugOverlay } from './HostDebugOverlay'
import { HostChatMonitor } from './HostChatMonitor'
import { HOST_DOCK_ALERTS_ID } from './host-dock'
import { Presentation } from './Presentation'

const bg = 'min-h-screen bg-gradient-to-br from-stone-900 via-amber-950 to-stone-900'
const wrap = (children: React.ReactNode) => <div className={bg}>{children}</div>

function useCampView() {
  const { msg } = useRoom()
  const view = msg?.view as VCView | undefined
  return { msg, view, session: view?.tables.vanacamp_sessions[0] ?? null }
}

function Cancelled() {
  return wrap(
    <div className="min-h-screen flex flex-col items-center justify-center gap-2 p-8 text-center text-amber-100">
      <p className="text-2xl font-black">Partida cancelada</p>
      <p className="text-stone-400 text-sm max-w-xs">O Narrador cancelou esta partida.</p>
    </div>,
  )
}

// ── Projetor ──────────────────────────────────────────────────────────

function CampPresentation() {
  const { msg, session } = useCampView()
  if (!msg || !session) return null
  return (
    <CommunityFrame community={msg.mode === 'community'} surface="projector">
      <Presentation
        key={msg.roomId}
        sessionId={session.id}
        initialStatus={session.status}
        initialDayNumber={session.day_number}
        initialPhaseEndsAt={session.phase_ends_at}
        initialPhasePausedAt={session.phase_paused_at}
        initialPhaseStartedAt={session.phase_started_at}
        code={session.code}
        joinUrl={`${msg.lanBase}/play?pin=${session.code}`}
        winnerSide={session.winner_side}
      />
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

// ── Comando do Narrador ───────────────────────────────────────────────

function CampControl() {
  const { msg, view, session } = useCampView()
  const [params] = useSearchParams()
  const asBot = params.get('as')
  if (!msg || !view || !session) return null
  const community = msg.mode === 'community'
  const players = view.tables.vanacamp_players
  const sorted = [...players].sort((a, b) => a.display_name.localeCompare(b.display_name))
  const allPlayers = sorted.map(({ id, display_name, is_alive }) => ({ id, display_name, is_alive }))

  // Controlar um bot (modo Comunidade) — a página /as/[playerId] do site.
  if (asBot) {
    return <CommunityFrame community={community} surface="phone"><BotView botId={asBot} /></CommunityFrame>
  }

  const shell = (children: React.ReactNode) => (
    <CommunityFrame community={community} surface="phone">
      {/* pb-28: o fim da página não fica escondido atrás dos botões flutuantes. */}
      <div className={`${bg} pb-28`}>
        {children}
        <div className="fixed bottom-[30px] left-6 z-50 flex flex-col-reverse items-start gap-3 max-w-[calc(100vw-3rem)] pointer-events-none">
          {/* Vana Local: os bots existem sempre no modo Comunidade — o painel só aparece quando há bots. */}
          {session.is_test_session && players.some((p) => p.is_bot) && <HostDebugOverlay sessionId={session.id} />}
          <HostChatMonitor sessionId={session.id} players={players.map(({ id, display_name }) => ({ id, display_name }))} />
          <div id={HOST_DOCK_ALERTS_ID} className="contents" />
        </div>
      </div>
    </CommunityFrame>
  )

  const s = session
  if (s.status === 'cancelled') return <Cancelled />
  if (s.status === 'lobby') {
    return shell(
      <HostLobby
        sessionId={s.id}
        code={s.code}
        chatMode={s.chat_mode}
        mayorMode={s.mayor_mode}
        assignMode={s.role_assignment_mode}
        isTestSession={s.is_test_session}
      />,
    )
  }
  if (s.status === 'role_preview') {
    return shell(<HostRolePreview sessionId={s.id} mayorMode={s.mayor_mode} isManualMode={s.role_assignment_mode === 'manual'} />)
  }
  if (s.status === 'role_reveal') {
    return shell(<HostRevealMonitor sessionId={s.id} phaseEndsAt={s.phase_ends_at} mayorMode={s.mayor_mode} />)
  }
  if (s.status === 'mayor_election') {
    return shell(<HostMayorElectionMonitor sessionId={s.id} phaseEndsAt={s.phase_ends_at} phasePausedAt={s.phase_paused_at} allPlayers={allPlayers} />)
  }
  if (s.status === 'night_infiltrators' || s.status === 'night_seer' || s.status === 'night_guardian') {
    return shell(
      <HostNightMonitor
        sessionId={s.id}
        status={s.status}
        dayNumber={s.day_number}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
        allPlayers={allPlayers}
      />,
    )
  }
  if (s.status === 'day_announce' || s.status === 'day_discussion' || s.status === 'day_vote' || s.status === 'day_result') {
    return shell(
      <HostDayMonitor
        sessionId={s.id}
        status={s.status}
        dayNumber={s.day_number}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
        allPlayers={allPlayers}
      />,
    )
  }
  if (s.status === 'finished') return shell(<HostFinishedPanel sessionId={s.id} winnerSide={s.winner_side} community={community} />)
  return shell(<div className="min-h-screen flex items-center justify-center text-amber-100 p-8 text-center">Estado atual: {s.status}</div>)
}

/** O Narrador a jogar como um bot (como app/jogos/vana-camp/[sessionId]/as/[playerId]). */
function BotView({ botId }: { botId: string }) {
  const { session, view } = useCampView()
  const bot = view?.tables.vanacamp_players.find((p) => p.id === botId && p.is_bot)
  if (!session || !view) return null
  if (!session.is_test_session) return <div className="min-h-screen flex items-center justify-center bg-stone-900 text-amber-100 p-8 text-center">Os bots só existem no modo Comunidade.</div>
  if (!bot) return <div className="min-h-screen flex items-center justify-center bg-stone-900 text-red-300 p-8 text-center">Bot não encontrado.</div>
  const s = session
  const b = { id: bot.id, display_name: bot.display_name, role: bot.role, is_mayor: bot.is_mayor, is_alive: bot.is_alive }

  if (s.status === 'lobby') return wrap(<PlayerLobby sessionId={s.id} code={s.code} myPlayerId={b.id} impersonatingBotName={b.display_name} />)
  if (s.status === 'role_reveal') return <RoleReveal sessionId={s.id} phaseEndsAt={s.phase_ends_at} impersonatingBot={b} />
  if (s.status === 'mayor_election') {
    return <MayorElectionScreen sessionId={s.id} phaseEndsAt={s.phase_ends_at} phasePausedAt={s.phase_paused_at} impersonatingBotId={b.id} impersonatingBotName={b.display_name} />
  }
  if (s.status === 'night_infiltrators' || s.status === 'night_seer' || s.status === 'night_guardian') {
    return (
      <NightScreen
        sessionId={s.id}
        status={s.status}
        dayNumber={s.day_number}
        phaseStartedAt={s.phase_started_at}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
        impersonatingBotId={b.id}
        impersonatingBotName={b.display_name}
      />
    )
  }
  if (s.status === 'day_announce' || s.status === 'finished') {
    return (
      <DayAnnouncement
        sessionId={s.id}
        dayNumber={s.day_number}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
        winnerSide={s.status === 'finished' ? s.winner_side : null}
      />
    )
  }
  if (s.status === 'day_discussion' || s.status === 'day_vote') {
    return (
      <DayScreen
        sessionId={s.id}
        status={s.status}
        dayNumber={s.day_number}
        phaseStartedAt={s.phase_started_at}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
        chatMode={s.chat_mode}
        impersonatingBotId={b.id}
        impersonatingBotName={b.display_name}
      />
    )
  }
  if (s.status === 'day_result') return <DayResultScreen sessionId={s.id} dayNumber={s.day_number} phaseEndsAt={s.phase_ends_at} phasePausedAt={s.phase_paused_at} />
  return wrap(<WaitingPhase sessionId={s.id} message={`A controlar ${b.display_name}…`} status={s.status} />)
}

// ── Telemóvel do jogador ──────────────────────────────────────────────

function NameForm({ onJoin, closed }: { onJoin: (name: string) => Promise<string | null>; closed: boolean }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || name.trim().length < 2) return
          setBusy(true)
          setError('')
          const err = await onJoin(name)
          if (err) { setError(err); setBusy(false) }
        }}
        className="w-full max-w-sm bg-stone-800/60 border border-amber-700/40 rounded-2xl p-6 space-y-4 text-center"
      >
        <img src="/images/VanaCamp.png" alt="VanaCamp" className="w-40 mx-auto drop-shadow-[0_0_20px_rgba(245,158,11,0.4)]" />
        {closed ? (
          <p className="text-amber-100 text-sm">A partida já começou — espera pela próxima.</p>
        ) : (
          <>
            <label className="block text-left space-y-1">
              <span className="text-amber-200 text-sm">O teu nome</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 30))}
                className="w-full bg-stone-950 border border-amber-700/40 rounded-xl px-4 py-3 text-lg text-amber-100 focus:border-amber-500 focus:outline-none"
                placeholder="Ex.: Ana"
                autoComplete="off"
              />
            </label>
            <button disabled={busy || name.trim().length < 2} className="w-full bg-amber-600 hover:bg-amber-500 disabled:bg-stone-700 disabled:text-stone-500 text-white font-bold py-3 rounded-xl transition">
              {busy ? 'A entrar…' : 'Entrar'}
            </button>
          </>
        )}
        {error && <p className="bg-red-950/50 border border-red-700 text-red-200 rounded-xl p-3 text-sm">{error}</p>}
      </form>
    </main>
  )
}

function CampPlayer({ pin }: { pin: string }) {
  const { msg, status, removed, emit } = useRoom()
  const { view, session } = useCampView()
  const [stored, setStored] = useState(() => readStoredPlayer(pin))
  useEffect(() => { setStored(readStoredPlayer(pin)) }, [pin])
  const joined = stored && msg && stored.sessionId === msg.roomId ? stored : null

  // Saiu da sala (libertado, removido, ou "Sair" no lobby): esquece este telemóvel.
  useEffect(() => {
    if (removed) { forgetStoredPlayer(pin); setStored(null) }
  }, [removed, pin])

  const join = async (name: string, userId: string | null): Promise<string | null> => {
    try {
      const res = (await emit('play:join', { name, userId })) as { ok: boolean; error?: string; reply?: { participantId: string; playerKey: string; sessionId: string } }
      if (!res.ok || !res.reply) return res.error || 'Erro ao entrar.'
      const entry = { sessionId: msg!.roomId, participantId: res.reply.participantId, playerKey: res.reply.playerKey }
      writeStoredPlayer(pin, entry)
      setStored(entry)
      return null
    } catch {
      return 'Sem ligação ao jogo. Confirma que estás na mesma rede Wi-Fi.'
    }
  }

  const community = msg?.mode === 'community'
  const members = useMemo(() => view?.members ?? null, [view?.members])

  if (!msg || !view || !session) {
    return <div className={`${bg} flex items-center justify-center text-amber-200`}>{status === 'offline' ? 'A ligar ao jogo…' : 'A entrar…'}</div>
  }
  if (session.status === 'cancelled') return <Cancelled />

  if (!view.me) {
    if (joined) return <div className={`${bg} flex items-center justify-center text-amber-200`}>A entrar…</div>
    // Modo Oficial: só membros do clube (o VanaCamp do site é só para membros).
    if (!community && members) {
      return (
        <MemberPicker
          members={members}
          logo="/images/VanaCamp.png"
          gameStarted={session.status !== 'lobby'}
          onPick={(id) => join('', id)}
        />
      )
    }
    return <CommunityFrame community={community} surface="phone">{wrap(<NameForm closed={session.status !== 'lobby'} onJoin={(n) => join(n, null)} />)}</CommunityFrame>
  }

  return <CommunityFrame community={community} surface="phone"><PlayerPhase /></CommunityFrame>
}

/** A página do jogador do site (app/jogos/vana-camp/[sessionId]/page.tsx). */
function PlayerPhase() {
  const { session: s } = useCampView()
  if (!s) return null
  if (s.status === 'lobby') return wrap(<PlayerLobby sessionId={s.id} code={s.code} />)
  if (s.status === 'role_preview') return wrap(<WaitingPhase sessionId={s.id} message="O Narrador está a preparar os papéis…" />)
  if (s.status === 'role_reveal') return <RoleReveal sessionId={s.id} phaseEndsAt={s.phase_ends_at} />
  if (s.status === 'mayor_election') return <MayorElectionScreen sessionId={s.id} phaseEndsAt={s.phase_ends_at} phasePausedAt={s.phase_paused_at} />
  if (s.status === 'night_infiltrators' || s.status === 'night_seer' || s.status === 'night_guardian') {
    return (
      <NightScreen
        sessionId={s.id}
        status={s.status}
        dayNumber={s.day_number}
        phaseStartedAt={s.phase_started_at}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
      />
    )
  }
  if (s.status === 'day_announce') return <DayAnnouncement sessionId={s.id} dayNumber={s.day_number} phaseEndsAt={s.phase_ends_at} phasePausedAt={s.phase_paused_at} />
  if (s.status === 'day_discussion' || s.status === 'day_vote') {
    return (
      <DayScreen
        sessionId={s.id}
        status={s.status}
        dayNumber={s.day_number}
        phaseStartedAt={s.phase_started_at}
        phaseEndsAt={s.phase_ends_at}
        phasePausedAt={s.phase_paused_at}
        chatMode={s.chat_mode}
      />
    )
  }
  if (s.status === 'day_result') return <DayResultScreen sessionId={s.id} dayNumber={s.day_number} phaseEndsAt={s.phase_ends_at} phasePausedAt={s.phase_paused_at} />
  if (s.status === 'finished') {
    return <DayAnnouncement sessionId={s.id} dayNumber={s.day_number} phaseEndsAt={null} phasePausedAt={null} winnerSide={s.winner_side} />
  }
  return wrap(<WaitingPhase sessionId={s.id} message="A preparar a próxima fase…" status={s.status} />)
}

export const vanaCampUi: GameUiModule = {
  id: 'vana-camp',
  nome: 'VanaCamp',
  logo: '/images/VanaCamp.png',
  contentKind: null,
  Presentation: CampPresentation,
  Control: CampControl,
  Player: CampPlayer,
}
