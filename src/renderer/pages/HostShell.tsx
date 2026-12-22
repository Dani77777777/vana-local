import { HOST_DEVICE } from '@app/shared/device'
import { createContext, useContext, useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { Home, Library, Settings, LifeBuoy, Wifi, ShieldCheck, Sparkles, X } from 'lucide-react'
import { APP_NAME } from '@app/shared/constants'
import { useHostStatus, type HostStatus } from '../lib/useHostStatus'
import { hostApi, hostBridge } from '../lib/host'

interface ShellCtx {
  status: HostStatus | null
  refresh: () => void
}

const StatusContext = createContext<ShellCtx>({ status: null, refresh: () => {} })
export const useShellStatus = () => useContext(StatusContext)

/** Primeira vez: explicar o pedido da Firewall do Windows antes de abrir o servidor à rede. */
function FirewallExplainer({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full p-7 space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-blue-100 flex items-center justify-center">
          <ShieldCheck className="w-7 h-7 text-blue-700" />
        </div>
        <h2 className="text-2xl font-black text-gray-900">Antes de começar</h2>
        <p className="text-gray-600">
          Para os telemóveis entrarem no jogo, este PC tem de aceitar ligações da rede Wi-Fi.
          A seguir, o Windows vai mostrar uma janela da <b>Firewall</b>.
        </p>
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-sm text-blue-900 space-y-1.5">
          <p className="font-bold">Na janela da Firewall:</p>
          <p>✅ Marca <b>Redes privadas</b> (casa, igreja, hotspot).</p>
          <p>⬜ Não precisas de marcar redes públicas.</p>
          <p>Depois carrega em <b>Permitir acesso</b>.</p>
        </div>
        <p className="text-xs text-gray-400">Se a janela não aparecer, está tudo bem: o Windows já deu autorização antes.</p>
        <button
          onClick={async () => {
            setBusy(true)
            await hostApi('POST', '/firewall-explained').catch(() => {})
            // O servidor reabre-se à rede; espera um bocadinho antes de voltar a perguntar o estado.
            setTimeout(onDone, 1200)
          }}
          disabled={busy}
          className="w-full bg-blue-700 hover:bg-blue-600 text-white font-black text-lg py-3.5 rounded-2xl disabled:opacity-60"
        >
          {busy ? 'A abrir à rede…' : 'Percebi, continuar'}
        </button>
      </div>
    </div>
  )
}

/** "Novidades" depois de uma atualização. */
function NewsModal() {
  const [news, setNews] = useState<{ version: string; notes: string } | null>(null)
  useEffect(() => { hostBridge()?.news().then(setNews).catch(() => {}) }, [])
  if (!news) return null
  const close = () => { hostBridge()?.newsSeen(); setNews(null) }
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" onClick={close}>
      <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full p-7 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-black text-gray-900 flex items-center gap-2"><Sparkles className="w-6 h-6 text-amber-500" /> Novidades</h2>
          <button onClick={close} className="p-2 rounded-xl hover:bg-gray-100" aria-label="Fechar"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-gray-500">A app foi atualizada para a versão {news.version}.</p>
        <div className="text-gray-700 whitespace-pre-wrap max-h-80 overflow-y-auto text-sm leading-relaxed"
          // As notas vêm das GitHub Releases do próprio repositório da app (podem trazer HTML simples).
          dangerouslySetInnerHTML={{ __html: news.notes.replace(/<script[\s\S]*?<\/script>/gi, '') || 'Melhorias e correções.' }}
        />
        <button onClick={close} className="w-full bg-blue-700 text-white font-bold py-3 rounded-2xl">Fixe!</button>
      </div>
    </div>
  )
}

const navCls = ({ isActive }: { isActive: boolean }) =>
  `flex max-sm:flex-col items-center gap-0.5 sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl text-sm font-semibold transition-colors ${
    isActive ? 'bg-blue-700 text-white' : 'text-gray-600 hover:bg-gray-100'
  }`

export function HostShell() {
  const { status, refresh } = useHostStatus()
  const [explained, setExplained] = useState(false)
  const needsFirewall = status && !status.firewallExplained && !explained

  return (
    <StatusContext.Provider value={{ status, refresh }}>
      <div className="min-h-screen bg-stone-50">
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b">
          <div className="max-w-6xl mx-auto px-3 sm:px-5 h-16 flex items-center gap-2 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:mr-4 min-w-0 max-sm:overflow-hidden">
              <img src="/images/VanaLocal.png" alt="" className="w-9 h-9 object-contain" />
              <span className="hidden md:inline font-black text-lg text-gray-900">{APP_NAME}</span>
            </div>
            <nav className="flex items-center gap-1">
              <NavLink to="/" end className={navCls}><Home className="w-4 h-4" /> <span className="max-sm:text-[11px]">Início</span></NavLink>
              <NavLink to="/conteudo" className={navCls}><Library className="w-4 h-4" /> <span className="max-sm:text-[11px]">Conteúdo</span></NavLink>
              <NavLink to="/definicoes" className={navCls}><Settings className="w-4 h-4" /> <span className="max-sm:text-[11px]">Definições</span></NavLink>
              <NavLink to="/ajuda" className={navCls}><LifeBuoy className="w-4 h-4" /> <span className="max-sm:text-[11px]">Ajuda</span></NavLink>
            </nav>
            {status && (
              <div className="ml-auto flex items-center gap-2 text-xs font-semibold text-gray-500" title={`Endereço deste ${HOST_DEVICE} na rede`}>
                <Wifi className={`w-4 h-4 ${status.lanOpen ? 'text-green-600' : 'text-amber-500'}`} />
                <span className="hidden md:inline font-mono">{status.address}:{status.port}</span>
              </div>
            )}
          </div>
        </header>
        <main className="max-w-6xl mx-auto px-3 sm:px-5 py-5 sm:py-7">
          <Outlet />
        </main>
      </div>
      {needsFirewall && <FirewallExplainer onDone={() => { setExplained(true); refresh() }} />}
      {!needsFirewall && <NewsModal />}
    </StatusContext.Provider>
  )
}
