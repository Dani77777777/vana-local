/**
 * Criar uma partida de VanaCamp no PC — as opções de "Criar nova partida" do site
 * (desbravadores-abrantes/components/vana-camp/VanaCampHome.tsx @ aca118e).
 * O PC é o Narrador: não joga, vê todos os papéis e conduz o jogo.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { hostApi } from '@app/renderer/lib/host'
import type { RoomInfo, RoomMode } from '@app/shared/types'
import type { VanaCampChatMode, VanaCampMayorMode, VanaCampRoleAssignmentMode } from '@/types/vana-camp'

export function CampSetupForm({ mode, disabled }: { mode: RoomMode; disabled?: boolean }) {
  const navigate = useNavigate()
  const [chatMode, setChatMode] = useState<VanaCampChatMode>('presencial')
  const [mayorMode, setMayorMode] = useState<VanaCampMayorMode>('none')
  const [assignMode, setAssignMode] = useState<VanaCampRoleAssignmentMode>('auto')
  const [creating, setCreating] = useState(false)

  async function create() {
    setCreating(true)
    try {
      const room = await hostApi<RoomInfo>('POST', '/rooms', {
        gameId: 'vana-camp',
        mode,
        options: { chat_mode: chatMode, mayor_mode: mayorMode, role_assignment_mode: assignMode },
      })
      navigate(`/sala/${room.roomId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar a sala.')
      setCreating(false)
    }
  }

  const select = 'w-full bg-white border rounded-xl px-3 py-2 text-gray-900'
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
        <label className="space-y-1">
          <span className="text-gray-600 font-semibold block">Discussão de dia</span>
          <select value={chatMode} onChange={(e) => setChatMode(e.target.value as VanaCampChatMode)} className={select}>
            <option value="presencial">Presencial</option>
            <option value="remote">No telemóvel (chat)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-gray-600 font-semibold block">Diretor do Clube</span>
          <select value={mayorMode} onChange={(e) => setMayorMode(e.target.value as VanaCampMayorMode)} className={select}>
            <option value="none">Sem Diretor</option>
            <option value="auto">Sorteado</option>
            <option value="vote_day1">Eleito no dia 1</option>
            <option value="manual">Escolhido pelo Narrador</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-gray-600 font-semibold block">Atribuição de papéis</span>
          <select value={assignMode} onChange={(e) => setAssignMode(e.target.value as VanaCampRoleAssignmentMode)} className={select}>
            <option value="auto">Automática</option>
            <option value="auto_custom">Auto + customizada</option>
            <option value="manual">Manual</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-gray-500">Em qualquer dos modos, vais poder rever e ajustar os papéis antes do jogo começar.</p>
      {mode === 'community' && (
        <p className="text-xs text-gray-500">Na sala de espera podes juntar bots, para experimentar o jogo ou completar a sala.</p>
      )}
      <button
        onClick={create}
        disabled={creating || disabled}
        className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition"
      >
        <Plus className="w-5 h-5" /> {creating ? 'A criar…' : 'Criar sala'}
      </button>
    </div>
  )
}

/** Modo Comunidade: os jogadores escrevem o nome (não há conteúdo para preparar). */
export function CampSetupPage() {
  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex items-center gap-4">
        <img src="/images/VanaCamp.png" alt="" className="w-20 h-20 object-contain" />
        <div>
          <h1 className="text-2xl font-black text-gray-900">VanaCamp: Infiltrados</h1>
          <p className="text-sm text-gray-500">Modo Comunidade · sem XP nem Gold · mínimo 4 jogadores</p>
        </div>
      </div>
      <div className="bg-white rounded-3xl border p-6">
        <CampSetupForm mode="community" />
      </div>
    </div>
  )
}
