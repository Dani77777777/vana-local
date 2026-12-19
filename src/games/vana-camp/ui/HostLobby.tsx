// Copiado de desbravadores-abrantes/components/vana-camp/HostLobby.tsx @ aca118e — para voltar a sincronizar, comparar com esse commit.

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Flame, Users, Play, X, AlertTriangle, Bot, Plus, Trash2, Maximize2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import {
  advanceToRolePreview,
  cancelSession,
  addTestPlayer,
  removeTestPlayer,
} from '@/lib/actions/vana-camp'
import { releaseMember } from './actions'
import { rolesDistribution } from '@/utils/vana-camp'
import { usePlayerList } from './usePlayerList'
import type {
  VanaCampChatMode,
  VanaCampMayorMode,
  VanaCampRoleAssignmentMode,
} from '@/types/vana-camp'

interface Props {
  sessionId: string
  code: string
  chatMode: VanaCampChatMode
  mayorMode: VanaCampMayorMode
  assignMode: VanaCampRoleAssignmentMode
  isTestSession: boolean
}

const CHAT_LABEL: Record<VanaCampChatMode, string> = {
  presencial: 'Presencial',
  remote: 'No telemóvel (chat)', // Vana Local: no site era 'No site (chat)'
}
const MAYOR_LABEL: Record<VanaCampMayorMode, string> = {
  none: 'Sem Diretor',
  auto: 'Sorteado',
  vote_day1: 'Eleito no dia 1',
  manual: 'Escolhido pelo host',
}
const ASSIGN_LABEL: Record<VanaCampRoleAssignmentMode, string> = {
  auto: 'Automática',
  auto_custom: 'Auto + customizada',
  manual: 'Manual',
}

export function HostLobby({ sessionId, code, chatMode, mayorMode, assignMode, isTestSession }: Props) {
  const router = useRouter()
  const { players, loading } = usePlayerList(sessionId)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [botName, setBotName] = useState('')
  const [addingBot, setAddingBot] = useState(false)
  const [qrZoomed, setQrZoomed] = useState(false)
  const broadcastRef = useRef<ReturnType<ReturnType<typeof createClient>['channel']> | null>(null)

  // Canal de comandos para o projetor (QR ampliado), como no VanaQuest/VanaEspada.
  useEffect(() => {
    const supabase = createClient()
    const ch = supabase.channel(`vc-present-cmd-${sessionId}`, { config: { broadcast: { self: false } } })
    ch.subscribe()
    broadcastRef.current = ch
    return () => {
      // Ao sair do lobby (jogo arrancou ou sessão cancelada), fecha o QR no projetor.
      ch.send({ type: 'broadcast', event: 'cmd', payload: { qrZoomed: false } })
      supabase.removeChannel(ch)
      broadcastRef.current = null
    }
  }, [sessionId])

  useEffect(() => {
    broadcastRef.current?.send({ type: 'broadcast', event: 'cmd', payload: { qrZoomed } })
  }, [qrZoomed])

  async function handleAddBot() {
    setError(null)
    setAddingBot(true)
    const r = await addTestPlayer(sessionId, botName || undefined)
    setAddingBot(false)
    if (r.error) setError(r.error)
    else setBotName('')
  }

  async function handleRemoveBot(playerId: string) {
    const r = await removeTestPlayer(sessionId, playerId)
    if (r.error) setError(r.error)
  }

  const dist = useMemo(() => {
    if (players.length < 4) return null
    try {
      return rolesDistribution(players.length)
    } catch {
      return null
    }
  }, [players.length])

  async function handleStart() {
    setError(null)
    setStarting(true)
    const result = await advanceToRolePreview(sessionId)
    if (result.error) {
      setError(result.error)
      setStarting(false)
    } else {
      router.refresh()
    }
  }

  async function handleCancel() {
    if (!confirm('Cancelar esta sessão? Não poderá ser recuperada.')) return
    const result = await cancelSession(sessionId)
    if (result.error) {
      alert(result.error)
    } else {
      router.push('/jogos/vana-camp')
    }
  }

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-8 space-y-6">
      <header className="text-center space-y-2 py-4">
        <Flame className="w-12 h-12 text-amber-400 mx-auto" />
        <h1 className="text-3xl font-black text-amber-100">Painel do Narrador</h1>
        <p className="text-amber-300/80 text-sm">Conduzes o jogo — vês todos os papéis e não jogas.</p>
        <p className="text-stone-400 text-xs">Partilha o código abaixo para os desbravadores entrarem.</p>
      </header>

      {/* Código grande */}
      <section className="bg-stone-800/60 border border-amber-700/40 rounded-lg p-6 md:p-8 text-center overflow-hidden">
        <div className="text-xs uppercase tracking-wider text-amber-300 mb-2">Código da sala</div>
        <div className="text-4xl xs:text-5xl sm:text-6xl md:text-7xl font-mono font-black text-amber-100 tracking-wider sm:tracking-widest break-all">
          {code}
        </div>
      </section>

      {/* Ampliar QR no projetor */}
      <button
        type="button"
        onClick={() => setQrZoomed((v) => !v)}
        className={`w-full rounded-lg p-4 flex items-center gap-4 border active:scale-[0.98] transition-all ${
          qrZoomed
            ? 'bg-amber-400 text-amber-950 border-amber-300'
            : 'bg-stone-800/60 text-amber-100 border-amber-700/40 hover:bg-stone-800'
        }`}
      >
        <div className={`p-3 rounded-lg ${qrZoomed ? 'bg-amber-900/10' : 'bg-stone-900/60'}`}>
          <Maximize2 className={`w-6 h-6 ${qrZoomed ? 'text-amber-950' : 'text-amber-300'}`} />
        </div>
        <div className="flex-1 text-left">
          <p className="font-bold text-sm">
            {qrZoomed ? 'A mostrar QR Code grande' : 'Ampliar QR Code na apresentação'}
          </p>
          <p className={`text-xs ${qrZoomed ? 'text-amber-950/70' : 'text-stone-400'}`}>
            {qrZoomed ? 'Toca para fechar' : 'Toca para ampliar no projetor'}
          </p>
        </div>
        {qrZoomed && <span className="w-2 h-2 bg-amber-950 rounded-full animate-pulse" />}
      </button>

      {/* Config resumo */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-2 text-sm">
        <div className="bg-stone-900/60 border border-stone-700 rounded p-3">
          <div className="text-stone-400 text-xs uppercase tracking-wide">Discussão</div>
          <div className="text-amber-100 font-semibold">{CHAT_LABEL[chatMode]}</div>
        </div>
        <div className="bg-stone-900/60 border border-stone-700 rounded p-3">
          <div className="text-stone-400 text-xs uppercase tracking-wide">Diretor</div>
          <div className="text-amber-100 font-semibold">{MAYOR_LABEL[mayorMode]}</div>
        </div>
        <div className="bg-stone-900/60 border border-stone-700 rounded p-3">
          <div className="text-stone-400 text-xs uppercase tracking-wide">Papéis</div>
          <div className="text-amber-100 font-semibold">{ASSIGN_LABEL[assignMode]}</div>
        </div>
      </section>

      {/* Lista de jogadores */}
      <section className="bg-stone-800/60 border border-amber-700/40 rounded-lg p-4">
        <h2 className="text-amber-200 font-semibold flex items-center gap-2 mb-3 text-sm uppercase tracking-wide">
          <Users className="w-4 h-4" /> Jogadores ({players.length})
        </h2>
        {loading ? (
          <p className="text-stone-400 text-sm">A carregar…</p>
        ) : players.length === 0 ? (
          <p className="text-stone-400 text-sm italic">Ninguém na sala ainda.</p>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-1">
            {players.map((p) => (
              <li
                key={p.id}
                className="bg-stone-900/60 rounded px-3 py-2 text-stone-100 flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2">
                  {p.is_bot && <Bot className="w-4 h-4 text-purple-300" />}
                  {p.display_name}
                  {p.is_bot && (
                    <span className="text-[10px] uppercase tracking-wider bg-purple-900/60 text-purple-200 px-1.5 py-0.5 rounded">
                      bot
                    </span>
                  )}
                </span>
                {/* Vana Local (modo Oficial): libertar um membro que mudou de telemóvel. */}
                {!p.is_bot && p.user_id && !String(p.user_id).startsWith('local:') && (
                  <button
                    onClick={async () => {
                      if (!confirm(`Libertar ${p.display_name}? Pode voltar a escolher o nome noutro telemóvel.`)) return
                      const r = await releaseMember(p.id)
                      if (r.error) alert(r.error)
                    }}
                    className="text-[11px] font-semibold text-stone-400 hover:text-amber-300 transition"
                    title="Mudou de telemóvel"
                  >
                    Libertar
                  </button>
                )}
                {isTestSession && p.is_bot && (
                  <button
                    onClick={() => handleRemoveBot(p.id)}
                    className="text-stone-400 hover:text-red-400 transition"
                    title="Remover bot"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Painel de bots (Vana Local: sempre no modo Comunidade, nunca no Oficial) */}
      {isTestSession && (
        <section className="bg-purple-950/30 border border-purple-700/40 rounded-lg p-4 space-y-3">
          <h2 className="text-purple-200 font-semibold flex items-center gap-2 text-sm uppercase tracking-wide">
            <Bot className="w-4 h-4" /> Adicionar bots
          </h2>
          <div className="flex gap-2">
            <input
              type="text"
              value={botName}
              onChange={(e) => setBotName(e.target.value)}
              placeholder="Nome (opcional)"
              className="flex-1 bg-stone-950 border border-purple-700/40 rounded px-3 py-2 text-stone-100 placeholder:text-stone-500 text-sm focus:border-purple-500 focus:outline-none"
            />
            <button
              onClick={handleAddBot}
              disabled={addingBot}
              className="bg-purple-700 hover:bg-purple-600 disabled:bg-stone-700 text-white font-semibold px-4 rounded transition flex items-center gap-2"
            >
              <Plus className="w-4 h-4" /> Bot
            </button>
          </div>
          <p className="text-xs text-purple-300/70">
            Para experimentar o jogo ou completar a sala. Vais controlar as ações deles pelo painel à medida que o jogo avança.
          </p>
        </section>
      )}

      {/* Distribuição prevista */}
      {dist && (
        <section className="bg-emerald-950/30 border border-emerald-800/40 rounded-lg p-4 text-sm">
          <div className="text-emerald-300 font-semibold mb-2">Distribuição sugerida</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-stone-200">
            <div><span className="text-red-400 font-bold">{dist.infiltrators}</span> Infiltrado(s)</div>
            <div><span className="text-purple-300 font-bold">{dist.seer}</span> Profeta</div>
            <div><span className="text-sky-300 font-bold">{dist.guardian}</span> Conselheiro</div>
            <div><span className="text-amber-200 font-bold">{dist.villagers}</span> Desbravadores</div>
          </div>
          <p className="text-stone-400 text-xs mt-2">
            Poderás ajustar antes de revelar aos jogadores.
          </p>
        </section>
      )}

      {players.length < 4 && (
        <div className="bg-amber-950/40 border border-amber-700/40 text-amber-200 rounded p-3 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          São precisos pelo menos 4 jogadores.
        </div>
      )}

      {error && (
        <div className="bg-red-950/50 border border-red-700 text-red-200 rounded p-3 text-sm">
          {error}
        </div>
      )}

      {/* Ações */}
      <div className="flex flex-col md:flex-row gap-3">
        <button
          onClick={handleStart}
          disabled={players.length < 4 || starting}
          className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:bg-stone-700 disabled:text-stone-500 text-white font-bold py-3 rounded transition flex items-center justify-center gap-2"
        >
          <Play className="w-5 h-5" /> {starting ? 'A iniciar…' : 'Iniciar jogo'}
        </button>
        <button
          onClick={handleCancel}
          className="md:w-auto bg-stone-800 hover:bg-red-900 text-stone-300 hover:text-red-100 py-3 px-4 rounded transition flex items-center justify-center gap-2"
        >
          <X className="w-5 h-5" /> Cancelar sessão
        </button>
      </div>
    </main>
  )
}
