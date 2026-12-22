import { ON_ANDROID } from '@app/shared/device'
import { Link } from 'react-router'
import { useShellStatus } from './HostShell'

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-3xl border p-5 flex gap-4">
      <div className="w-9 h-9 rounded-full bg-blue-700 text-white font-black flex items-center justify-center flex-shrink-0">{n}</div>
      <div className="space-y-1.5 text-sm text-gray-700">
        <h3 className="font-black text-base text-gray-900">{title}</h3>
        {children}
      </div>
    </div>
  )
}

/** "Os telemóveis não entram" — ajuda de rede. */
export function HelpPage() {
  const { status } = useShellStatus()
  return (
    <div className="space-y-4 max-w-3xl">
      <h1 className="text-2xl font-black text-gray-900">Os telemóveis não entram?</h1>
      <p className="text-gray-600">
        Os telemóveis devem abrir <span className="font-mono font-bold">{status ? `${status.lanBase}/play` : '…'}</span> (é para lá que o QR code aponta).
        Não é preciso internet, só estarem todos na mesma rede.
      </p>

      {ON_ANDROID ? <AndroidSteps /> : <PcSteps />}
    </div>
  )
}

function PcSteps() {
  return (
    <>
      <Step n={1} title="Mesma rede Wi-Fi">
        <p>O PC e os telemóveis têm de estar ligados à <b>mesma</b> rede. Os dados móveis (4G/5G) não servem: no telemóvel, liga o Wi-Fi.</p>
      </Step>

      <Step n={2} title="Wi-Fi de convidados não deixa">
        <p>Muitas redes de convidados (igrejas, escolas, hotéis) isolam os aparelhos uns dos outros. Nesse caso os telemóveis veem a internet mas não veem o PC.</p>
        <p>Solução: usa o <b>Hotspot móvel</b> do PC (passo 4), um telemóvel como hotspot, ou um router próprio.</p>
      </Step>

      <Step n={3} title="Firewall do Windows">
        <p>Se, na primeira vez, a janela da Firewall foi fechada ou recusada, os telemóveis ficam bloqueados.</p>
        <p>Abre <b>Segurança do Windows → Firewall e proteção de rede → Permitir uma aplicação através da firewall</b>, procura <b>Vana Local</b> e marca <b>Privada</b>.</p>
        <p>Confirma também que a rede Wi-Fi está como <b>Privada</b> (Definições → Rede e Internet → Wi-Fi → a tua rede → Tipo de perfil de rede).</p>
      </Step>

      <Step n={4} title="Hotspot móvel do PC (sem router)">
        <p>Definições do Windows → <b>Rede e Internet → Hotspot móvel</b> → ligar. Os telemóveis ligam-se à rede do PC com o nome e a palavra-passe que aparecem lá.</p>
        <p>Depois, em <Link to="/definicoes" className="underline font-semibold">Definições</Link>, escolhe a rede <b>192.168.137.1</b> (a app costuma escolhê-la sozinha).</p>
      </Step>

      <Step n={5} title="Várias placas de rede">
        <p>Se o PC tem cabo e Wi-Fi, ou programas como VirtualBox/VPN, o QR pode estar a apontar para a placa errada. Escolhe a certa em <Link to="/definicoes" className="underline font-semibold">Definições</Link>.</p>
      </Step>
    </>
  )
}

function AndroidSteps() {
  return (
    <>
      <Step n={1} title="Mesma rede Wi-Fi">
        <p>Este telemóvel e os outros têm de estar na <b>mesma</b> rede. Os dados móveis (4G/5G) não servem: nos outros telemóveis, liga o Wi-Fi.</p>
        <p>Se um telemóvel avisar que a rede não tem internet, escolhe <b>continuar ligado</b>.</p>
      </Step>

      <Step n={2} title="Sem router: o hotspot deste telemóvel">
        <p>Liga o hotspot nas definições do telemóvel e liga os outros telemóveis a essa rede.</p>
        <p>O hotspot aceita um número limitado de aparelhos. Para grupos maiores, usa um router: não precisa de internet.</p>
      </Step>

      <Step n={3} title="Wi-Fi de convidados não deixa">
        <p>Muitas redes de convidados (igrejas, escolas, hotéis) isolam os aparelhos uns dos outros. Usa o hotspot (passo 2) ou um router próprio.</p>
      </Step>

      <Step n={4} title="Mudaste de rede?">
        <p>Se o QR estiver a apontar para a rede errada, escolhe a certa em <Link to="/definicoes" className="underline font-semibold">Definições</Link>.</p>
      </Step>

      <Step n={5} title="O jogo para quando o ecrã apaga">
        <p>A notificação <b>Vana Local está ligado</b> tem de estar visível. Se o jogo parar na mesma, põe a app <b>Sem restrições</b> nas definições de bateria do telemóvel.</p>
      </Step>

      <h2 className="text-2xl font-black text-gray-900 pt-4">Mostrar o jogo numa TV ou projetor</h2>
      <Step n={1} title="Liga o ecrã a este telemóvel">
        <p>Por cabo (USB-C para HDMI, se o telemóvel o permitir) ou sem fios (<b>Smart View</b>, <b>Transmitir</b>…).</p>
      </Step>
      <Step n={2} title="Abre a sala">
        <p>A apresentação aparece no ecrã ligado e este telemóvel fica com o comando do jogo. Podes ligar o ecrã antes ou depois de abrir a sala.</p>
        <p>Sem ecrã ligado, toca em <b>Ver apresentação</b> para a veres aqui.</p>
      </Step>
    </>
  )
}
