/** Criar uma sala de VanaDuelo (não há conteúdo nem opções para preparar). */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { hostApi } from '@app/renderer/lib/host'
import { HOST_DEVICE } from '@app/shared/device'
import type { RoomInfo } from '@app/shared/types'
import { NOME_PROVA } from '../perguntas'
import { LOGO } from './partes'

export function DueloSetupPage() {
  const navigate = useNavigate()
  const [aCriar, setACriar] = useState(false)

  async function criar() {
    setACriar(true)
    try {
      const sala = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-duelo', mode: 'duel' })
      navigate(`/sala/${sala.roomId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar a sala.')
      setACriar(false)
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex items-center gap-4">
        <img src={LOGO} alt="" className="w-20 h-20 object-contain" />
        <div>
          <h1 className="text-2xl font-black text-gray-900">VanaDuelo</h1>
          <p className="text-sm text-gray-500">2 a 8 jogadores · com ou sem projetor</p>
        </div>
      </div>
      <div className="bg-white rounded-3xl border p-6 space-y-4 text-gray-700">
        <p>Provas de 10 a 20 segundos, iguais para todos e ao mesmo tempo: {Object.values(NOME_PROVA).join(', ')}. Ganha quem chegar primeiro aos 5 pontos.</p>
        <p>O jogo vale pontos quando há pelo menos duas contas de clubes ligadas a este {HOST_DEVICE}. Cada pessoa liga a dela no telemóvel, ao entrar. Quem não tem conta joga na mesma.</p>
        <p>Não precisas de projetor. Depois de criares a sala, também podes jogar neste {HOST_DEVICE}.</p>
        <button onClick={criar} disabled={aCriar} className="w-full flex items-center justify-center gap-2 bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition">
          <Plus className="w-5 h-5" /> {aCriar ? 'A criar…' : 'Criar sala'}
        </button>
      </div>
    </div>
  )
}
