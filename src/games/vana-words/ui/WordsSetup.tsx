/**
 * VanaWords na janela do PC:
 *  - criar uma partida, como "Nova Sessão" da Gestão do site
 *    (desbravadores-abrantes/app/admin/vana-words/page.tsx @ aca118e). Sem "Teste (Bots)":
 *    no modo Comunidade os bots estão sempre disponíveis na sala de espera; no Oficial não há.
 *  - Conteúdo → Banco do VanaWords: o WordBankClient da Gestão do site (copiado), com
 *    ficheiros .vana para partilhar.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Download, Plus, Upload } from 'lucide-react'
import { hostApi, hostBridge } from '@app/renderer/lib/host'
import type { RoomInfo, RoomMode } from '@app/shared/types'
import { WordBankClient } from './WordBankClient'

type Word = { id: string; word: string; created_at: string }

export function WordsSetupButtons({ mode, wordCount }: { mode: RoomMode; wordCount: number | null }) {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  async function create() {
    setCreating(true)
    try {
      const room = await hostApi<RoomInfo>('POST', '/rooms', { gameId: 'vana-words', mode })
      navigate(`/sala/${room.roomId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar a sala.')
      setCreating(false)
    }
  }
  return (
    <div className="space-y-3">
      {wordCount !== null && wordCount < 25 && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          O banco tem {wordCount} palavra{wordCount === 1 ? '' : 's'}. Com menos de 25 o jogo usa a lista de palavras que vem com o jogo.
        </p>
      )}
      <div className="flex gap-2">
        <button onClick={() => create()} disabled={creating} className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold disabled:opacity-50">
          <Plus className="w-4 h-4" /> {creating ? 'A criar…' : 'Criar sala'}
        </button>
      </div>
      <p className="text-xs text-gray-500">
        Mínimo 4 jogadores (2 por equipa: um Arauto e um que adivinha).
        {mode === 'community' && ' Na sala de espera podes juntar bots, para experimentar o jogo ou completar as equipas.'}
      </p>
    </div>
  )
}

/** Conteúdo → Banco do VanaWords (e o jogo, modo Comunidade). */
export function WordsContentPage() {
  const [words, setWords] = useState<Word[] | null>(null)
  // Muda só quando a lista vem de fora (importar): volta a montar o editor do site.
  const [version, setVersion] = useState(0)
  const load = useCallback(() => { hostApi<Word[]>('GET', '/words').then(setWords).catch(() => setWords([])) }, [])
  useEffect(() => { load() }, [load])
  /** Depois de cada mudança no editor: atualiza a contagem do aviso (o editor guarda a lista dele). */
  const after = <T,>(r: T) => { load(); return r }

  // O WordBankClient do site recebe as ações por FormData (eram server actions).
  const onAddWord = async (fd: FormData) => {
    try { return after(await hostApi<{ error?: string }>('POST', '/words', { word: fd.get('word') })) } catch (e) { return { error: e instanceof Error ? e.message : 'Erro' } }
  }
  const onBulkAdd = async (fd: FormData) => {
    const list = String(fd.get('words') ?? '').split(/[,;\n]+/).map((w) => w.trim()).filter(Boolean)
    try { return after(await hostApi<{ added: number; skipped: number; error?: string }>('POST', '/words/bulk', { words: list })) } catch (e) { return { added: 0, skipped: 0, error: e instanceof Error ? e.message : 'Erro' } }
  }
  const onDeleteWord = async (fd: FormData) => {
    try { await hostApi('DELETE', `/words/${encodeURIComponent(String(fd.get('id') ?? ''))}`); return after({}) } catch (e) { return { error: e instanceof Error ? e.message : 'Erro' } }
  }

  async function doExport() {
    const bridge = hostBridge()
    if (!bridge || !words?.length) return
    try {
      const file = await hostApi('POST', '/words/export', {})
      const res = await bridge.saveFile(`palavras-${new Date().toISOString().slice(0, 10)}.vana`, JSON.stringify(file, null, 2))
      if (res.ok) toast.success(`${words.length} palavras exportadas.`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível exportar.') }
  }
  async function doImport() {
    const bridge = hostBridge()
    if (!bridge) return
    try {
      const raw = await bridge.openFile()
      if (!raw) return
      const res = await hostApi<{ imported: number }>('POST', '/import', { raw })
      toast.success(`${res.imported} palavra${res.imported === 1 ? '' : 's'} nova${res.imported === 1 ? '' : 's'} (modo Comunidade).`)
      setWords(await hostApi<Word[]>('GET', '/words'))
      setVersion((v) => v + 1)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível importar.') }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <img src="/images/VanaWords.png" alt="" className="h-14 w-auto object-contain" />
        <div className="mr-auto">
          <h1 className="text-2xl font-black text-gray-900">VanaWords</h1>
          <p className="text-sm text-gray-500">Banco de palavras · modo Comunidade, sem XP nem Gold</p>
        </div>
        <button onClick={doImport} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700"><Upload className="w-4 h-4" /> Importar .vana</button>
        <button onClick={doExport} disabled={!words?.length} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-white text-sm font-semibold text-gray-700 disabled:opacity-50"><Download className="w-4 h-4" /> Exportar</button>
      </div>
      <div className="bg-white rounded-3xl border p-6">
        <h2 className="font-bold text-gray-900 mb-3">Nova partida</h2>
        <WordsSetupButtons mode="community" wordCount={words?.length ?? null} />
      </div>
      {words === null ? <p className="text-gray-400">A carregar…</p> : (
        <WordBankClient key={version} initialWords={words} onAddWord={onAddWord} onBulkAdd={onBulkAdd} onDeleteWord={onDeleteWord} />
      )}
    </div>
  )
}
