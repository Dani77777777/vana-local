/**
 * VanaEspada — ligação dos ecrãs copiados do site à sala local.
 * Faz o papel das páginas do site (app/jogos/vana-espada/[sessionId]/{present,control,play}
 * e o JoinForm): os mesmos componentes, com os dados do servidor local.
 */
import { useEffect, useMemo, useState } from 'react'
import type { GameUiModule } from '../../ui-types'
import { serverNow, useRoom } from '@app/renderer/lib/room'
import { CommunityFrame } from '@app/renderer/components/CommunityBanner'
import { forgetStoredPlayer, readStoredPlayer, writeStoredPlayer } from '@app/renderer/lib/player-storage'
import { MemberPicker } from '@app/games/vana-quest/ui/MemberPicker'
import { toEspadaSession } from '@/utils/vana-espada'
import type { EspadaSessionRow } from '@/types/vana-espada'
import type { VEView } from '../server'
import { Presentation } from './Presentation'
import { HostControl } from './HostControl'
import { PlayerScreen } from './PlayerScreen'
import { EspadaContentPage } from './EspadaSetup'

const bg = 'min-h-[100dvh] bg-gradient-to-br from-slate-900 via-sky-950 to-slate-900'

function useEspadaView() {
  const { msg } = useRoom()
  const view = msg?.view as VEView | undefined
  const row = view?.tables.vanaespada_sessions[0] as unknown as EspadaSessionRow | undefined
  return { msg, view, row }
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

function EspadaPresentation() {
  const { msg, row } = useEspadaView()
  // O relógio do servidor no momento em que o ecrã abre (como o serverNow da página do site).
  const now = useMemo(() => serverNow(), [])
  if (!msg || !row) return null
  return (
    <CommunityFrame community={msg.mode === 'community'} surface="projector">
      <Presentation key={msg.roomId} sessionId={row.id} initialSession={toEspadaSession(row)} siteUrl={msg.lanBase} serverNow={now} />
      {msg.mode === 'official' && <ClubLogo />}
    </CommunityFrame>
  )
}

function EspadaControl() {
  const { msg, view, row } = useEspadaView()
  const now = useMemo(() => serverNow(), [])
  if (!msg || !view || !row) return null
  return (
    <CommunityFrame community={msg.mode === 'community'} surface="phone">
      <HostControl
        key={msg.roomId}
        sessionId={row.id}
        initialSession={toEspadaSession(row)}
        rounds={view.rounds ?? []}
        siteUrl={msg.lanBase}
        serverNow={now}
        community={msg.mode === 'community'}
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
        <img src="/images/VanaEspada.jpeg" alt="" className="w-20 h-20 object-contain mx-auto rounded-2xl" />
        <h1 className="text-2xl font-black text-white">Onde Está?</h1>
        {closed ? (
          <p className="text-sky-200 text-sm">O jogo já começou. Espera pelo próximo ou fala com o anfitrião.</p>
        ) : (
          <>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 30))}
              placeholder="O teu nome"
              autoComplete="off"
              className="w-full bg-white/20 border border-white/30 text-white placeholder-white/40 rounded-2xl px-5 py-4 text-lg font-bold text-center focus:outline-none focus:ring-2 focus:ring-amber-300/60"
            />
            <button disabled={busy || name.trim().length < 2} className="w-full bg-amber-400 text-slate-950 font-black text-lg py-4 rounded-2xl disabled:opacity-50">
              {busy ? 'A entrar…' : 'Entrar'}
            </button>
          </>
        )}
        {error && <p className="bg-red-500/20 border border-red-400/30 rounded-xl px-4 py-3 text-red-200 text-sm font-medium">{error}</p>}
      </form>
    </div>
  )
}

function EspadaPlayer({ pin }: { pin: string }) {
  const { msg, view, row } = useEspadaView()
  const { status, removed, emit } = useRoom()
  const [stored, setStored] = useState(() => readStoredPlayer(pin))
  const [asGuest, setAsGuest] = useState(false)
  const now = useMemo(() => serverNow(), [])
  useEffect(() => { setStored(readStoredPlayer(pin)) }, [pin])
  useEffect(() => { if (removed) { forgetStoredPlayer(pin); setStored(null) } }, [removed, pin])
  const joined = stored && msg && stored.sessionId === msg.roomId ? stored : null

  // O PlayerScreen do site sabe quem é pelo localStorage (como depois do JoinForm).
  const meId = view?.me?.id ?? null
  if (meId && msg) {
    try { localStorage.setItem(`vana_espada_player_${msg.roomId}`, meId) } catch { /* sem localStorage */ }
  }

  const join = async (name: string, userId: string | null): Promise<string | null> => {
    try {
      const res = (await emit('play:join', { name, userId })) as { ok: boolean; error?: string; reply?: { participantId: string; playerKey: string } }
      if (!res.ok || !res.reply) return res.error || 'Erro ao entrar.'
      const entry = { sessionId: msg!.roomId, participantId: res.reply.participantId, playerKey: res.reply.playerKey }
      try { localStorage.setItem(`vana_espada_player_${msg!.roomId}`, entry.participantId) } catch { /* sem localStorage */ }
      writeStoredPlayer(pin, entry)
      setStored(entry)
      return null
    } catch {
      return 'Sem ligação ao jogo. Confirma que estás na mesma rede Wi-Fi.'
    }
  }

  if (!msg || !view || !row) {
    return <div className={`${bg} flex items-center justify-center text-sky-200`}>{status === 'offline' ? 'A ligar ao jogo…' : 'A entrar…'}</div>
  }
  const community = msg.mode === 'community'

  if (!view.me) {
    if (joined) return <div className={`${bg} flex items-center justify-center text-sky-200`}>A entrar…</div>
    // Modo Oficial: "Quem és tu?" (ou convidado, como no site).
    if (!community && view.members && !asGuest) {
      return (
        <MemberPicker
          members={view.members}
          logo="/images/VanaEspada.jpeg"
          gameStarted={row.status !== 'lobby'}
          onPick={(id) => join('', id)}
          onGuest={() => setAsGuest(true)}
        />
      )
    }
    return (
      <CommunityFrame community={community} surface="phone">
        <NameForm closed={row.status !== 'lobby'} onJoin={(n) => join(n, null)} />
      </CommunityFrame>
    )
  }

  return (
    <CommunityFrame community={community} surface="phone">
      <PlayerScreen
        key={`${msg.roomId}:${view.me.id}`}
        sessionId={row.id}
        // Membro do clube (modo Oficial): sem doação e com os prémios no fim.
        userId={view.me.is_guest ? null : view.me.user_id}
        initialSession={toEspadaSession(row)}
        serverNow={now}
        allMembers={(view.members ?? []).map((m) => ({ id: m.id, full_name: m.nome, section: '', avatar_url: m.avatar_url }))}
        community={community}
      />
    </CommunityFrame>
  )
}

export const vanaEspadaUi: GameUiModule = {
  id: 'vana-espada',
  nome: 'VanaEspada',
  logo: '/images/VanaEspada.jpeg',
  contentKind: 'verses',
  Presentation: EspadaPresentation,
  Control: EspadaControl,
  Player: EspadaPlayer,
  ContentEditor: EspadaContentPage,
}
