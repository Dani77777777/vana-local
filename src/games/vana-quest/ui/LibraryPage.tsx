/**
 * Biblioteca e editor das quests da comunidade. Faz o papel das páginas do admin do
 * site (app/admin/vana-quest/page.tsx e [questId]/page.tsx @ aca118e), com os mesmos
 * componentes, mas os dados vêm da API local do PC.
 */
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import { Download, Upload, X } from 'lucide-react'
import { hostApi, hostBridge } from '@app/renderer/lib/host'
import { onRouterRefresh } from '@app/renderer/shims/next-navigation'
import type { CommunityQuest } from '@app/shared/types'
import { QuestLibrary, type LibraryQuest } from './QuestLibrary'
import { QuestHeader } from './QuestHeader'
import { QuestEditorClient } from './QuestEditorClient'
import { ClubQuestsSection, SuggestToClubButton } from './ClubQuests'

function useQuests() {
  const [quests, setQuests] = useState<CommunityQuest[] | null>(null)
  const load = useCallback(() => {
    hostApi<CommunityQuest[]>('GET', '/quests').then(setQuests).catch((e) => toast.error(e.message))
  }, [])
  useEffect(() => {
    load()
    return onRouterRefresh(load)
  }, [load])
  return { quests, load }
}

function slug(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'quests'
}

/** Escolher quests para exportar para um ficheiro .vana. */
function ExportDialog({ quests, onClose }: { quests: CommunityQuest[]; onClose: () => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  async function doExport() {
    const bridge = hostBridge()
    if (!bridge || selected.size === 0) return
    setBusy(true)
    try {
      const file = await hostApi('POST', '/export', { ids: [...selected] })
      const first = quests.find((q) => selected.has(q.id))
      const name = selected.size === 1 && first ? `${slug(first.title)}.vana` : `quests-${new Date().toISOString().slice(0, 10)}.vana`
      const res = await bridge.saveFile(name, JSON.stringify(file, null, 2))
      if (res.ok) {
        toast.success(selected.size === 1 ? 'Quest exportada.' : `${selected.size} quests exportadas.`)
        onClose()
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível exportar.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-gray-900">Exportar quests</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-sm text-gray-500">Cria um ficheiro <b>.vana</b> para partilhar com outros desbravadores. Quem o importar fica com conteúdo da comunidade.</p>
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {quests.map((q) => (
            <label key={q.id} className="flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer hover:bg-gray-50">
              <input type="checkbox" checked={selected.has(q.id)} onChange={() => toggle(q.id)} className="w-4 h-4" />
              <span className="flex-1 text-sm font-semibold text-gray-800 truncate">{q.title}</span>
              <span className="text-xs text-gray-400">{q.questions.length} perg.</span>
            </label>
          ))}
        </div>
        <button
          onClick={doExport}
          disabled={busy || selected.size === 0}
          className="w-full bg-blue-600 text-white font-bold rounded-xl py-2.5 disabled:opacity-50"
        >
          {busy ? 'A exportar…' : `Exportar ${selected.size || ''}`.trim()}
        </button>
      </div>
    </div>
  )
}

export function QuestLibraryPage() {
  const { quests, load } = useQuests()
  const [exporting, setExporting] = useState(false)

  async function doImport() {
    const bridge = hostBridge()
    if (!bridge) return
    try {
      const raw = await bridge.openFile()
      if (!raw) return
      const res = await hostApi<{ imported: number }>('POST', '/import', { raw })
      toast.success(res.imported === 1 ? 'Quest importada (modo Comunidade).' : `${res.imported} quests importadas (modo Comunidade).`)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível importar.')
    }
  }

  const libraryQuests: LibraryQuest[] = (quests ?? []).map((quest) => ({
    id: quest.id,
    title: quest.title,
    description: quest.description,
    theme: quest.theme ?? 'normal',
    createdLabel: new Date(quest.created_at).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' }),
    questionCount: quest.questions.length,
    sessionCount: 0,
  }))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-3 mr-auto">
          <img src="/images/VanaQuest.png" alt="VanaQuest" className="w-10 h-10 object-contain" />
          <div>
            <h1 className="text-2xl font-bold text-gray-900">VanaQuest</h1>
            <p className="text-sm text-gray-500">Escolhe ou cria uma quest e carrega em ▶ para começar</p>
          </div>
        </div>
        <SuggestToClubButton quests={quests ?? []} />
        <button onClick={doImport} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50">
          <Upload className="w-4 h-4" /> Importar .vana
        </button>
        <button
          onClick={() => setExporting(true)}
          disabled={!quests?.length}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <Download className="w-4 h-4" /> Exportar…
        </button>
      </div>

      <ClubQuestsSection onCopied={load} />

      {quests === null ? (
        <p className="text-gray-400 text-sm">A carregar…</p>
      ) : (
        <QuestLibrary quests={libraryQuests} />
      )}

      {exporting && quests && <ExportDialog quests={quests} onClose={() => setExporting(false)} />}
    </div>
  )
}

export function QuestEditPage() {
  const { questId = '' } = useParams()
  const [quest, setQuest] = useState<CommunityQuest | null | undefined>(undefined)
  const load = useCallback(() => {
    hostApi<CommunityQuest>('GET', `/quests/${questId}`).then(setQuest).catch(() => setQuest(null))
  }, [questId])
  useEffect(() => {
    load()
    return onRouterRefresh(load)
  }, [load])

  if (quest === undefined) return <p className="text-gray-400 text-sm">A carregar…</p>
  if (quest === null) return <p className="text-gray-500">Esta quest já não existe.</p>

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <QuestHeader
        questId={quest.id}
        title={quest.title}
        description={quest.description}
        theme={quest.theme ?? 'normal'}
        questionCount={quest.questions.length}
      />
      {/* Depois de guardar, o router.refresh() volta a pedir a quest e os dados novos chegam por props (como no site). */}
      <QuestEditorClient questions={quest.questions} questId={quest.id} />
    </div>
  )
}
