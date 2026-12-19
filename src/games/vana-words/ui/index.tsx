/**
 * VanaWords — ligação dos ecrãs copiados do site à sala local.
 * Faz o papel das páginas do site (app/jogos/vana-words/[sessionId]/{page,arauto,control,present,as/[playerId]}).
 * No telemóvel, o Arauto vê a vista dele sozinho (no site era outra página).
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import type { GameUiModule } from '../../ui-types'
import { useRoom } from '@app/renderer/lib/room'
import { CommunityFrame } from '@app/renderer/components/CommunityBanner'
import { forgetStoredPlayer, readStoredPlayer, writeStoredPlayer } from '@app/renderer/lib/player-storage'
import { MemberPicker } from '@app/games/vana-quest/ui/MemberPicker'
import type { VanaWordsPlayer } from '@/types/vana-words'
import type { VWView } from '../server'
import { ProjectorView } from './ProjectorView'
import { HostControl } from './HostControl'
import { PlayerView } from './PlayerView'
import { ArautoView } from './ArautoView'
import { WordsContentPage } from './WordsSetup'

const bg = 'min-h-[100dvh] bg-gradient-to-br from-emerald-950 via-slate-900 to-indigo-950'
const ARAUTO_STATUSES = ['arauto_ready', 'playing', 'finished']

function useWordsView() {
  const { msg } = useRoom()
  const view = msg?.view as VWView | undefined
  return { msg, view, session: view?.tables.vanawords_sessions[0] ?? null }
}

function ClubLogo() {
  return (
    <img
      src="/api/play/club-logo"
      alt=""
      onError={(e) => { e.currentTarget.style.display = 'none' }}
      className="fixed right-4 bottom-4 z-[2147481000] w-16 h-16 object-cover rounded-2xl opacity-90 pointer-events-none shadow-lg ring-2 ring-white/30"
    />
  )
}

function WordsPresentation() {
  const { msg, view, session } = useWordsView()
  if (!msg || !view || !session) return null
  return (
    <CommunityFrame community={msg.mode === 'community'} surface="projector">
      <ProjectorView key={msg.roomId} session={session} initialPlayers={view.tables.vanawords_players} siteUrl={msg.lanBase} />
      {msg.mode === 'official' && <ClubLogo />}
    </CommunityFrame>
  )
}

function WordsControl() {
  const { msg, view, session } = useWordsView()
  const [params] = useSearchParams()
  const asBot = params.get('as')
  if (!msg || !view || !session) return null
  const community = msg.mode === 'community'

  // O anfitrião a jogar como um bot (modo Comunidade) — a página /as/[playerId] do site.
  if (asBot) {
    const bot = view.tables.vanawords_players.find((p) => p.id === asBot && p.is_bot)
    if (!session.is_test_session || !bot) {
      return <div className="min-h-screen bg-slate-900 flex items-center justify-center text-red-300 p-6 text-center">Bot não encontrado.</div>
    }
    const players = view.tables.vanawords_players
    return (
      <CommunityFrame community={community} surface="phone">
        {bot.is_arauto && (session.status === 'arauto_ready' || session.status === 'playing')
          ? <ArautoView key={`${bot.id}:arauto`} session={session} myPlayer={bot as VanaWordsPlayer} initialPlayers={players} community={community} />
          : <PlayerView key={`${bot.id}:player`} session={session} myPlayer={bot as VanaWordsPlayer} initialPlayers={players} asBotId={bot.id} community={community} />}
      </CommunityFrame>
    )
  }

  return (
    <CommunityFrame community={community} surface="phone">
      <HostControl
        key={msg.roomId}
        session={session}
        initialPlayers={view.tables.vanawords_players}
        initialWords={view.tables.vanawords_words}
        hostProfile={{ id: 'host', full_name: 'Anfitrião' }}
        siteUrl={msg.lanBase}
        community={community}
      />
    </CommunityFrame>
  )
}

function NameForm({ onJoin, closed }: { onJoin: (name: string) => Promise<string | null>; closed: boolean }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className={`${bg} flex items-center justify-center p-4`}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || name.trim().length < 2) return
          setBusy(true)
          setError('')
          const err = await onJoin(name)
          if (err) { setError(err); setBusy(false) }
        }}
        className="w-full max-w-sm bg-white/10 backdrop-blur rounded-3xl p-6 border border-white/20 space-y-4 text-center"
      >
        <img src="/images/VanaWords.png" alt="VanaWords" className="h-20 w-auto object-contain mx-auto" />
        {closed ? (
          <p className="text-slate-300 text-sm">A sessão já começou. Espera pela próxima.</p>
        ) : (
          <>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 30))}
              placeholder="O teu nome"
              autoComplete="off"
              className="w-full bg-white/15 border border-white/25 text-white placeholder-white/40 rounded-2xl px-5 py-4 text-lg font-bold text-center focus:outline-none focus:ring-2 focus:ring-emerald-300/60"
            />
            <button disabled={busy || name.trim().length < 2} className="w-full bg-emerald-500 text-white font-black text-lg py-4 rounded-2xl disabled:opacity-50">
              {busy ? 'A entrar…' : 'Entrar'}
            </button>
          </>
        )}
        {error && <p className="bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 text-red-200 text-sm font-medium">{error}</p>}
      </form>
    </div>
  )
}

function WordsPlayer({ pin }: { pin: string }) {
  const { msg, view, session } = useWordsView()
  const { status, removed, emit } = useRoom()
  const [stored, setStored] = useState(() => readStoredPlayer(pin))
  useEffect(() => { setStored(readStoredPlayer(pin)) }, [pin])
  useEffect(() => { if (removed) { forgetStoredPlayer(pin); setStored(null) } }, [removed, pin])
  const joined = stored && msg && stored.sessionId === msg.roomId ? stored : null

  const join = async (name: string, userId: string | null): Promise<string | null> => {
    try {
      const res = (await emit('play:join', { name, userId })) as { ok: boolean; error?: string; reply?: { participantId: string; playerKey: string } }
      if (!res.ok || !res.reply) return res.error || 'Erro ao entrar.'
      const entry = { sessionId: msg!.roomId, participantId: res.reply.participantId, playerKey: res.reply.playerKey }
      writeStoredPlayer(pin, entry)
      setStored(entry)
      return null
    } catch {
      return 'Sem ligação ao jogo. Confirma que estás na mesma rede Wi-Fi.'
    }
  }

  if (!msg || !view || !session) {
    return <div className={`${bg} flex items-center justify-center text-slate-300`}>{status === 'offline' ? 'A ligar ao jogo…' : 'A entrar…'}</div>
  }
  const community = msg.mode === 'community'

  if (!view.me) {
    if (joined) return <div className={`${bg} flex items-center justify-center text-slate-300`}>A entrar…</div>
    // Modo Oficial: só membros do clube (como no site, que pede login).
    if (!community && view.members) {
      return <MemberPicker members={view.members} logo="/images/VanaWords.png" gameStarted={session.status !== 'lobby'} onPick={(id) => join('', id)} />
    }
    return <CommunityFrame community={community} surface="phone"><NameForm closed={session.status !== 'lobby'} onJoin={(n) => join(n, null)} /></CommunityFrame>
  }

  const me = view.me as VanaWordsPlayer
  const players = view.tables.vanawords_players
  // Arauto com o jogo a decorrer → a vista dele (no site era a página /arauto).
  const arauto = me.is_arauto && ARAUTO_STATUSES.includes(session.status)
  return (
    <CommunityFrame community={community} surface="phone">
      {arauto
        ? <ArautoView key={`${me.id}:arauto`} session={session} myPlayer={me} initialPlayers={players} community={community} />
        : <PlayerView key={`${me.id}:player`} session={session} myPlayer={me} initialPlayers={players} community={community} />}
    </CommunityFrame>
  )
}

export const vanaWordsUi: GameUiModule = {
  id: 'vana-words',
  nome: 'VanaWords',
  logo: '/images/VanaWords.png',
  contentKind: 'word-bank',
  Presentation: WordsPresentation,
  Control: WordsControl,
  Player: WordsPlayer,
  ContentEditor: WordsContentPage,
}
