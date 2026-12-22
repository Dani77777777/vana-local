import { DEVICE_NAME_EXAMPLE, HOST_DEVICE } from '@app/shared/device'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { UserRound, Loader2, ExternalLink } from 'lucide-react'
import { hostApi, hostBridge } from '../lib/host'
import { useShellStatus } from '../pages/HostShell'

/** O que vem de /api/host/status (src/main/account.ts → AccountPublicStatus). */
interface AccountStatus {
  status: 'none' | 'pending' | 'linked' | 'revoked'
  clube: { id: string; nome: string; site: string } | null
  deviceName: string | null
  nome: string | null
  cargo: string | null
  lastCheckAt: string | null
  lastError: string | null
  pending: { codigo: string; expiraEm: string; urlLigacao: string; failed?: string } | null
}

const CARGO: Record<string, string> = { coordenador: 'Coordenação', dirigente: 'Dirigente', desbravador: 'Desbravador' }

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Erro')

/** "A minha conta": ligar a conta do clube a este PC (não dá modo Oficial nem pontos). */
export function AccountCard() {
  const { status, refresh } = useShellStatus()
  const a = (status as unknown as { account?: AccountStatus } | null)?.account
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!a) return null

  const act = async (path: string, ok?: string) => {
    setBusy(true)
    try {
      const res = await hostApi<AccountStatus>('POST', path)
      // "Confirmar agora" só diz que está tudo bem se o site confirmou mesmo.
      if (ok && (path !== '/account/check' || (res.status === 'linked' && !res.lastError))) toast.success(ok)
      refresh()
    } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }

  let body: React.ReactNode
  if (a.status === 'linked') {
    body = (
      <>
        <p className="text-sm text-gray-700">
          Ligada à conta de <b>{a.nome ?? '—'}</b>
          {a.cargo && CARGO[a.cargo] ? <> ({CARGO[a.cargo]})</> : null}
          {a.clube ? <> · {a.clube.nome}</> : null}.
        </p>
        <p className="text-xs text-gray-400">
          Este {HOST_DEVICE} aparece no teu perfil do site como «{a.deviceName}». Se lá o desligares, a app deixa de mostrar a conta.
          {a.lastError ? <span className="text-amber-700"> {a.lastError}</span> : null}
        </p>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} onClick={() => act('/account/check', 'Ligação confirmada.')} className="text-sm font-bold px-4 py-2 rounded-xl border hover:bg-gray-50 disabled:opacity-50">Confirmar agora</button>
          <button disabled={busy} onClick={() => act('/account/unlink', `Conta desligada deste ${HOST_DEVICE}.`)} className="text-sm font-bold px-4 py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50">Desligar a conta</button>
        </div>
      </>
    )
  } else if (a.status === 'revoked') {
    body = (
      <>
        <p className="text-sm text-red-700 font-semibold">{a.lastError ?? `Esta conta foi desligada deste ${HOST_DEVICE}.`}</p>
        <button disabled={busy} onClick={() => act('/account/unlink')} className="text-sm font-bold px-4 py-2 rounded-xl border hover:bg-gray-50">Esquecer e ligar outra vez</button>
      </>
    )
  } else if (a.status === 'pending') {
    body = (
      <div className="space-y-3 text-center">
        {a.pending?.failed ? (
          <p className="text-red-600 font-semibold">{a.pending.failed}</p>
        ) : (
          <>
            <p className="text-sm text-gray-600">Inicia sessão no site do clube e confirma o código <b>{a.pending?.codigo}</b>. É válido durante 10 minutos.</p>
            <p className="text-4xl font-black tracking-widest text-blue-900">{a.pending?.codigo}</p>
            <p className="text-xs text-gray-400 flex items-center justify-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> À espera da confirmação…</p>
            {a.pending && (
              <a href={a.pending.urlLigacao} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-700 underline">
                Abrir outra vez no browser <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </>
        )}
        <button onClick={() => act('/account/cancel')} disabled={busy} className="block mx-auto text-sm text-gray-500 underline">Cancelar</button>
      </div>
    )
  } else {
    body = showForm ? <LinkForm onStarted={() => { setShowForm(false); refresh() }} /> : (
      <>
        <p className="text-sm text-gray-600">
          Liga a tua conta do site do clube a este {HOST_DEVICE}. Só para coordenadores, dirigentes e desbravadores investidos.
          Não dá acesso ao modo Oficial nem a pontos.
        </p>
        <button onClick={() => setShowForm(true)} className="text-sm font-bold px-4 py-2 rounded-xl bg-blue-700 text-white">Ligar a minha conta</button>
      </>
    )
  }

  return (
    <section className="bg-white rounded-3xl border p-6 space-y-3">
      <h2 className="font-black text-lg flex items-center gap-2"><UserRound className="w-5 h-5 text-blue-700" /> A minha conta</h2>
      {body}
    </section>
  )
}

function LinkForm({ onStarted }: { onStarted: () => void }) {
  const [clubs, setClubs] = useState<{ id: string; nome: string; site: string }[]>([])
  const [site, setSite] = useState('')
  const [other, setOther] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    hostApi<{ clubes: { id: string; nome: string; site: string }[] }>('GET', '/clubs').then((d) => {
      setClubs(d.clubes)
      setSite((s) => s || d.clubes[0]?.site || '')
    }).catch(() => {})
  }, [])
  const chosen = site === '__other' ? other : site
  return (
    <div className="space-y-3">
      <label className="block text-sm font-semibold text-gray-700">Clube
        <select value={site} onChange={(e) => setSite(e.target.value)} className="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white">
          {clubs.map((c) => <option key={c.id} value={c.site}>{c.nome}</option>)}
          <option value="__other">Outro clube…</option>
        </select>
      </label>
      {site === '__other' && (
        <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="https://site-do-clube.pt" className="w-full border rounded-xl px-3 py-2.5" />
      )}
      <label className="block text-sm font-semibold text-gray-700">Nome deste {HOST_DEVICE}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={DEVICE_NAME_EXAMPLE} className="mt-1 w-full border rounded-xl px-3 py-2.5" />
      </label>
      <button
        disabled={busy || !chosen || !name.trim()}
        onClick={async () => {
          setBusy(true)
          try {
            const a = await hostApi<AccountStatus>('POST', '/account/link', { site: chosen, deviceName: name })
            onStarted()
            if (a.pending) hostBridge()?.openExternal?.(a.pending.urlLigacao)
          } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
        }}
        className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" />} Pedir código
      </button>
      <p className="text-xs text-gray-400">Precisa de internet só agora. Confirmas no site com a tua conta; a app nunca pede a palavra-passe.</p>
    </div>
  )
}
