/**
 * VanaEspada na janela do PC:
 *  - criar uma partida — as opções de "Nova sessão" do site
 *    (desbravadores-abrantes/components/vana-espada/NewSessionForm.tsx @ aca118e)
 *  - Conteúdo → Versículos: o banco da comunidade, com o editor da Gestão do site
 *    (VerseBankClient, copiado) e ficheiros .vana para partilhar.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Download, Play, Upload } from 'lucide-react'
import { hostApi, hostBridge } from '@app/renderer/lib/host'
import { onRouterRefresh } from '@app/renderer/shims/next-navigation'
import type { RoomInfo, RoomMode } from '@app/shared/types'
import { ESPADA_DIFFICULTY_LABELS } from '@/utils/vana-espada-labels'
import type { EspadaDifficulty } from '@/types/vana-espada'
import { VerseBankClient, type VerseRow } from './VerseBankClient'

type Difficulty = EspadaDifficulty | 'any'
const DIFFICULTIES: Difficulty[] = ['any', 'easy', 'medium', 'hard']

/** Versículos com excerto por dificuldade (só esses servem no "Onde Está?"). */
export function countUsable(verses: { excerpt: string | null; difficulty: EspadaDifficulty }[]): Record<Difficulty, number> {
  const usable = verses.filter((v) => (v.excerpt ?? '').trim().length > 0)
  return {
    any: usable.length,
    easy: usable.filter((v) => v.difficulty === 'easy').length,
    medium: usable.filter((v) => v.difficulty === 'medium').length,
    hard: usable.filter((v) => v.difficulty === 'hard').length,
  }
}

export function EspadaSetupForm({ mode, counts }: { mode: RoomMode; counts: Record<Difficulty, number> }) {
  const navigate = useNavigate()
  const [rounds, setRounds] = useState(10)
  const [difficulty, setDifficulty] = useState<Difficulty>('any')
  const [timeSeconds, setTimeSeconds] = useState(30)
  const [creating, setCreating] = useState(false)
  const available = counts[difficulty] ?? 0

  async function create() {
    setCreating(true)
    try {
      const room = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-espada', mode, options: { rounds, difficulty, timeSeconds } })
      navigate(`/sala/${room.roomId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar a sala.')
      setCreating(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-gray-600 mb-1.5">Dificuldade</p>
        <div className="grid grid-cols-4 gap-2">
          {DIFFICULTIES.map((d) => (
            <button
              key={d}
              onClick={() => setDifficulty(d)}
              className={`rounded-xl border px-2 py-2 text-sm font-bold ${difficulty === d ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700'}`}
            >
              {d === 'any' ? 'Todas' : ESPADA_DIFFICULTY_LABELS[d]}
              <span className="block text-[11px] font-medium opacity-60">{counts[d] ?? 0} vers.</span>
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        <span className="text-sm font-semibold text-gray-600">Rondas: {rounds}</span>
        <input type="range" min={1} max={30} value={rounds} onChange={(e) => setRounds(Number(e.target.value))} className="w-full" />
      </label>
      <label className="block">
        <span className="text-sm font-semibold text-gray-600">Tempo por ronda: {timeSeconds} s</span>
        <input type="range" min={20} max={120} step={5} value={timeSeconds} onChange={(e) => setTimeSeconds(Number(e.target.value))} className="w-full" />
      </label>
      {available < rounds && (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          Só há {available} versículo{available === 1 ? '' : 's'} com excerto neste nível — escolhe menos rondas{mode === 'community' ? ' ou adiciona mais versículos.' : '.'}
        </p>
      )}
      <button
        onClick={create}
        disabled={creating || available < rounds}
        className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-slate-800 via-sky-800 to-amber-500 text-white font-bold py-3 rounded-xl disabled:opacity-50"
      >
        <Play className="w-5 h-5" /> {creating ? 'A criar…' : 'Criar sala'}
      </button>
    </div>
  )
}

function useVerses() {
  const [verses, setVerses] = useState<VerseRow[] | null>(null)
  const load = useCallback(() => {
    hostApi<VerseRow[]>('GET', '/verses').then(setVerses).catch(() => setVerses([]))
  }, [])
  useEffect(() => {
    load()
    // O VerseBankClient do site chama router.refresh() depois de cada mudança.
    return onRouterRefresh(load)
  }, [load])
  return { verses, load }
}

/** Conteúdo → Versículos (e o jogo, modo Comunidade). */
export function EspadaContentPage() {
  const { verses, load } = useVerses()
  const counts = useMemo(() => countUsable((verses ?? []).filter((v) => v.active)), [verses])

  async function doExport() {
    const bridge = hostBridge()
    if (!bridge || !verses?.length) return
    try {
      const file = await hostApi('POST', '/verses/export', {})
      const res = await bridge.saveFile(`versiculos-${new Date().toISOString().slice(0, 10)}.vana`, JSON.stringify(file, null, 2))
      if (res.ok) toast.success(`${verses.length} versículos exportados.`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível exportar.')
    }
  }

  async function doImport() {
    const bridge = hostBridge()
    if (!bridge) return
    try {
      const raw = await bridge.openFile()
      if (!raw) return
      const res = await hostApi<{ imported: number }>('POST', '/import', { raw })
      toast.success(`${res.imported} versículo${res.imported === 1 ? '' : 's'} importado${res.imported === 1 ? '' : 's'} (modo Comunidade).`)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível importar.')
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <img src="/images/VanaEspada.jpeg" alt="" className="w-14 h-14 object-contain" />
        <div className="mr-auto">
          <h1 className="text-2xl font-black text-gray-900">VanaEspada</h1>
          <p className="text-sm text-gray-500">Banco de versículos do &quot;Onde Está?&quot; · modo Comunidade, sem XP nem Gold</p>
        </div>
        <button onClick={doImport} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700">
          <Upload className="w-4 h-4" /> Importar .vana
        </button>
        <button onClick={doExport} disabled={!verses?.length} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700 disabled:opacity-50">
          <Download className="w-4 h-4" /> Exportar
        </button>
      </div>
      <div className="bg-white rounded-3xl border p-6">
        <h2 className="font-bold text-gray-900 mb-3">Nova partida</h2>
        <EspadaSetupForm mode="community" counts={counts} />
      </div>
      {verses === null ? <p className="text-gray-400">A carregar…</p> : <VerseBankClient verses={verses} />}
    </div>
  )
}
