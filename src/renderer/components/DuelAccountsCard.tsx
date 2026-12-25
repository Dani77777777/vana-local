import { DEVICE_NAME_EXAMPLE, HOST_DEVICE } from '@app/shared/device'
import { useState } from 'react'
import { toast } from 'sonner'
import { Swords, UserMinus } from 'lucide-react'
import { SECTION_LABELS } from '@app/shared/utils/permissions'
import { hostApi } from '../lib/host'
import { useShellStatus } from '../pages/HostShell'
import { ResultsBox, fmt } from '../pages/OfficialPage'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Erro')

/** "Jogadores do VanaDuelo": as contas ligadas a este aparelho para os jogos valerem pontos. */
export function DuelAccountsCard() {
  const { status, refresh } = useShellStatus()
  const d = status?.duel
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState<string | null>(null)
  if (!d) return null

  const act = async (path: string, body?: unknown, ok?: string) => {
    setBusy(true)
    try {
      const res = await hostApi<{ lastError: string | null }>('POST', path, body)
      if (ok) { if (res.lastError) toast.message(res.lastError); else toast.success(ok) }
      refresh()
      return true
    } catch (e) { toast.error(errMsg(e)); return false } finally { setBusy(false) }
  }
  const reset = () => {
    const pending = d.results.pending ? ` Há ${d.results.pending} por enviar: o hub só os aceita se este ${HOST_DEVICE} não estiver bloqueado.` : ''
    if (confirm(`Começar de novo? Saem todas as contas deste ${HOST_DEVICE}, e cada pessoa tem de ligar a dela outra vez.${pending}`)) act('/duel/reset')
  }
  const btn = 'text-sm font-bold px-4 py-2 rounded-xl border hover:bg-gray-50 disabled:opacity-50'

  return (
    <section className="bg-white rounded-3xl border p-6 space-y-4">
      <h2 className="font-black text-lg flex items-center gap-2"><Swords className="w-5 h-5 text-orange-600" /> Jogadores do VanaDuelo</h2>
      <p className="text-sm text-gray-600">
        Quem liga a conta do clube a este {HOST_DEVICE} pode ganhar XP e Gold no VanaDuelo. Cada pessoa liga a dela no próprio telemóvel, ao entrar numa sala.
      </p>
      {d.bloqueado ? (
        <div className="rounded-2xl bg-red-50 border border-red-100 p-3 space-y-2">
          <p className="text-sm font-semibold text-red-800">Este {HOST_DEVICE} foi bloqueado no hub. As contas ligadas aqui deixaram de contar.</p>
          <button disabled={busy} onClick={reset} className={`${btn} bg-white`}>Começar de novo</button>
        </div>
      ) : d.contas.length === 0 ? <p className="text-sm text-gray-500">Ainda não há contas ligadas.</p> : (
        <ul className="divide-y rounded-2xl border">
          {d.contas.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="font-bold text-gray-900 truncate">{c.nome}</p>
                <p className="text-xs text-gray-600">{[c.classe && (SECTION_LABELS[c.classe] ?? c.classe), c.nucleo].filter(Boolean).join(' · ')}</p>
                {(!c.temPin || c.motivoTexto) && <p className="text-xs text-amber-800">{c.temPin ? c.motivoTexto : 'Falta escolher o PIN: tem de ligar a conta outra vez.'}</p>}
              </div>
              <button
                disabled={busy}
                onClick={() => { if (confirm(`Remover ${c.nome} deste ${HOST_DEVICE}? Para voltar, tem de ligar a conta outra vez.`)) act(`/duel/accounts/${c.id}/remove`) }}
                className="flex items-center gap-1.5 text-sm font-bold px-3 py-2 rounded-xl border hover:bg-gray-50 disabled:opacity-50"
              ><UserMinus className="w-4 h-4" /> Remover</button>
            </li>
          ))}
        </ul>
      )}
      <ResultsBox o={d} onChanged={refresh} base="/duel" />
      <form
        onSubmit={async (e) => { e.preventDefault(); if (name?.trim() && await act('/duel/name', { name })) { setName(null); toast.success('Nome guardado.') } }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="flex-1 min-w-[12rem] text-sm font-semibold text-gray-700">Nome deste {HOST_DEVICE}
          <input value={name ?? d.nome} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={DEVICE_NAME_EXAMPLE} className="mt-1 w-full border rounded-xl px-3 py-2.5 font-normal" />
        </label>
        {name !== null && name.trim() !== d.nome && <button disabled={busy || !name.trim()} className="text-sm font-bold px-4 py-3 rounded-xl bg-blue-700 text-white disabled:opacity-50">Guardar</button>}
      </form>
      <p className="text-xs text-gray-500">É o nome que cada pessoa vê no hub antes de confirmar a ligação.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={() => act('/duel/check', undefined, 'Contas atualizadas.')} className={btn}>Atualizar agora</button>
        <p className="flex-1 text-xs text-gray-500">
          {d.lastCheckAt ? `Última resposta do hub: ${fmt(d.lastCheckAt)}.` : 'Ainda não falou com o hub.'}
          {d.lastError && !d.bloqueado && <span className="text-amber-800"> {d.lastError}</span>}
        </p>
      </div>
    </section>
  )
}
