import { HOST_DEVICE, ON_ANDROID } from '@app/shared/device'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Wifi, RefreshCw, Info } from 'lucide-react'
import { APP_NAME } from '@app/shared/constants'
import { hostApi, hostBridge } from '../lib/host'
import { useShellStatus } from './HostShell'
import { AccountCard } from '../components/AccountCard'
import { DuelAccountsCard } from '../components/DuelAccountsCard'
import { AndroidUpdate } from '../components/AndroidUpdate'

const UPDATE_LABEL: Record<string, string> = {
  idle: 'À espera da primeira verificação.',
  checking: 'A procurar atualizações…',
  none: 'Tens a versão mais recente.',
  disabled: 'As atualizações automáticas só funcionam na app instalada.',
  downloading: 'A descarregar a versão nova…',
  ready: 'Versão nova pronta: vai ser instalada quando fechares a app.',
  available: 'Há uma versão nova.',
  error: 'Não foi possível procurar atualizações (sem internet?).',
}

export function SettingsPage() {
  const { status, refresh } = useShellStatus()
  if (!status) return <p className="text-gray-400">A carregar…</p>

  async function choose(address: string | null) {
    try {
      await hostApi('POST', '/network', { address })
      toast.success('Rede escolhida. O QR code já usa o endereço novo.')
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro')
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="text-2xl font-black text-gray-900">Definições</h1>

      <AccountCard />
      <DuelAccountsCard />

      <section className="bg-white rounded-3xl border p-6 space-y-4">
        <h2 className="font-black text-lg flex items-center gap-2"><Wifi className="w-5 h-5 text-blue-700" /> Rede</h2>
        <p className="text-sm text-gray-600">
          Os telemóveis entram em <span className="font-mono font-bold text-gray-900">{status.lanBase}/play</span>.
          {!status.lanOpen && <span className="text-amber-700 font-semibold"> O servidor ainda só aceita ligações deste {HOST_DEVICE}.</span>}
        </p>
        <div className="space-y-2">
          {status.interfaces.length === 0 && (
            <p className="text-sm text-red-600">Este {HOST_DEVICE} não está ligado a nenhuma rede. Liga-te ao Wi-Fi ou ativa o {ON_ANDROID ? 'hotspot' : 'Hotspot móvel'}.</p>
          )}
          {status.interfaces.map((i) => (
            <button
              key={i.name + i.address}
              onClick={() => choose(i.address)}
              className={`w-full flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${
                i.address === status.address ? 'border-blue-500 bg-blue-50' : 'hover:bg-gray-50'
              }`}
            >
              <span className={`w-3 h-3 rounded-full ${i.address === status.address ? 'bg-blue-600' : 'bg-gray-200'}`} />
              <span className="flex-1">
                <span className="font-semibold text-gray-900">{i.name}</span>
                {i.hint && <span className="text-xs text-gray-500"> · {i.hint}</span>}
              </span>
              <span className="font-mono text-sm text-gray-700">{i.address}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-400">
          Porta {status.port}. Com várias placas de rede, escolhe a da rede onde estão os telemóveis.{' '}
          <button onClick={() => choose(null)} className="underline">Escolher automaticamente</button>
        </p>
        <Link to="/ajuda" className="inline-block text-sm font-semibold text-blue-700 underline">Os telemóveis não entram?</Link>
      </section>

      <section className="bg-white rounded-3xl border p-6 space-y-3">
        <h2 className="font-black text-lg flex items-center gap-2"><RefreshCw className="w-5 h-5 text-blue-700" /> Atualizações</h2>
        <p className="text-sm text-gray-600">{UPDATE_LABEL[status.updater.status] ?? ''}</p>
        {status.updater.status === 'available' && <AndroidUpdate {...status.updater} />}
        <button onClick={() => hostBridge()?.checkUpdates()} className="text-sm font-bold px-4 py-2 rounded-xl border hover:bg-gray-50">
          Procurar agora
        </button>
        <p className="text-xs text-gray-400">A app procura sozinha ao arrancar e de 4 em 4 horas. {ON_ANDROID ? 'Só se instala quando tu quiseres.' : 'Nunca se reinicia a meio de um jogo.'}</p>
      </section>

      <section className="bg-white rounded-3xl border p-6 space-y-1">
        <h2 className="font-black text-lg flex items-center gap-2"><Info className="w-5 h-5 text-blue-700" /> Sobre</h2>
        <p className="text-sm text-gray-600">{APP_NAME} · versão {status.version}</p>
        <p className="text-xs text-gray-400">Os jogos ao vivo dos Desbravadores na rede local, com ou sem internet.</p>
      </section>
    </div>
  )
}
