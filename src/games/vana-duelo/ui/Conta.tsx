/**
 * Entrar numa sala: com uma conta deste aparelho (e o PIN), a ligar uma conta nova ou sem conta.
 *
 * Ligar a conta começa no telemóvel do próprio jogador: o hub abre-se noutro separador e, ao voltar,
 * isto continua sozinho. O pedido fica guardado porque o telemóvel pode fechar esta página entretanto.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { ArrowLeft, ChevronRight, ExternalLink, Loader2, UserPlus, WifiOff } from 'lucide-react'
import { useRoom } from '@app/renderer/lib/room'
import { hostBridge } from '@app/renderer/lib/host'
import { HOST_DEVICE, HOST_FROM_AFAR } from '@app/shared/device'
import { SECTION_LABELS } from '@app/shared/utils/permissions'
import type { ContaNaLista, EstadoLigacao } from '@app/shared/duelo'
import { LOGO, fundo } from './partes'

const PEDIDO = 'vana_duelo_pedido'
/** O código dura 10 minutos; passado este tempo já não interessa continuar. */
const PEDIDO_MS = 20 * 60 * 1000
const guardarPedido = (id: string | null) => { try { if (id) localStorage.setItem(PEDIDO, `${Date.now()} ${id}`); else localStorage.removeItem(PEDIDO) } catch { /* sem armazenamento: só não sobrevive a recarregar */ } }
const lerPedido = () => {
  try {
    const [quando, id] = (localStorage.getItem(PEDIDO) ?? '').split(' ')
    return id && Date.now() - Number(quando) < PEDIDO_MS ? id : null
  } catch { return null }
}

const SEM_JOGO = 'Sem ligação ao jogo. Confirma que estás na mesma rede Wi-Fi.'
/** Onde é precisa a internet: no aparelho do anfitrião não há outro. */
const ondeInternet = () => (hostBridge() ? `neste ${HOST_DEVICE}` : `no ${HOST_FROM_AFAR} e neste telemóvel`)

const campo = 'w-full bg-white text-slate-950 rounded-2xl px-5 py-4 text-xl font-bold focus:outline-4 focus:outline-orange-400'
const principal = 'w-full flex items-center justify-center gap-2 bg-orange-400 text-slate-950 font-black text-xl py-4 px-4 rounded-2xl disabled:bg-white/15 disabled:text-white/70'
const secundario = 'w-full flex items-center justify-center gap-2 bg-white/15 text-white font-bold text-lg py-3.5 px-4 rounded-2xl disabled:text-white/60'

/** Uma pergunta ao servidor da app sobre contas. Lança com a mensagem a mostrar. */
function useContas() {
  const { emit } = useRoom()
  const ref = useRef(emit)
  ref.current = emit
  return useCallback(async <T,>(op: string, extra: Record<string, unknown> = {}, ms = 4000): Promise<T> => {
    let r: { ok: boolean; error?: string; reply?: T }
    try { r = (await ref.current('duel:account', { op, ...extra }, ms)) as typeof r } catch { throw new Error(SEM_JOGO) }
    if (!r.ok) throw new Error(r.error ?? 'Erro')
    return r.reply as T
  }, [])
}

const Erro = ({ children }: { children: string }) => (children ? <p role="alert" className="bg-red-700 text-white rounded-xl px-4 py-3 font-semibold">{children}</p> : null)
const Voltar = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} className="mx-auto flex items-center gap-1.5 text-white underline font-semibold p-2"><ArrowLeft className="w-4 h-4" /> Voltar</button>
)
const detalhe = (c: ContaNaLista) => [c.classe && (SECTION_LABELS[c.classe] ?? c.classe), c.nucleo].filter(Boolean).join(' · ')

/** Tapado como uma palavra-passe, mas sem o telemóvel se oferecer para o guardar. */
function CampoPin({ rotulo, valor, onChange, foco }: { rotulo: string; valor: string; onChange: (v: string) => void; foco?: boolean }) {
  return (
    <label className="block text-left space-y-1.5">
      <span className="text-sm font-bold text-white">{rotulo}</span>
      <input
        value={valor} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="off" autoFocus={foco}
        className={`${campo} text-center text-3xl tracking-[0.5em] [-webkit-text-security:disc]`}
      />
    </label>
  )
}

/** Escreve o PIN da conta escolhida (também serve para a tirar deste aparelho). */
function Pin({ conta, onEntrar, onRemovida, voltar }: { conta: ContaNaLista; onEntrar: (conta: string, pin: string) => Promise<string | null>; onRemovida: () => void; voltar: () => void }) {
  const contas = useContas()
  const [pin, setPin] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const fazer = async (fn: () => Promise<string | null>) => {
    if (ocupado) return
    setOcupado(true)
    setErro('')
    const falhou = await fn().catch((e: Error) => e.message)
    if (falhou) { setErro(falhou); setPin(''); setOcupado(false) }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pin.length === 4) fazer(() => onEntrar(conta.id, pin)) }} className="space-y-4">
      <div>
        <h1 className="text-3xl font-black text-white break-words">{conta.nome}</h1>
        <p className="text-white/85">{detalhe(conta)}</p>
      </div>
      <CampoPin rotulo="O teu PIN" valor={pin} onChange={setPin} foco />
      <Erro>{erro}</Erro>
      <button disabled={ocupado || pin.length !== 4} className={principal}>{ocupado ? 'A confirmar…' : 'Entrar'}</button>
      <p className="text-sm text-white/85">Esqueceste-te do PIN? Volta e carrega em «Ligar uma conta»: escolhes outro.</p>
      <button
        type="button" disabled={ocupado || pin.length !== 4} className="text-sm text-white underline p-2 disabled:text-white/60 disabled:no-underline"
        onClick={() => { if (confirm(`Remover ${conta.nome} deste ${HOST_FROM_AFAR}? Para voltar, é preciso ligar a conta outra vez.`)) fazer(async () => { await contas('remove', { conta: conta.id, pin }); onRemovida(); return null }) }}
      >{pin.length === 4 ? 'Remover esta conta daqui' : 'Para remover esta conta daqui, escreve primeiro o PIN'}</button>
      <Voltar onClick={voltar} />
    </form>
  )
}

/** Este telemóvel chega ao hub? (O do anfitrião pode ter internet e este não, ou ao contrário.) */
function useSemInternet(url: string | null) {
  const [sem, setSem] = useState(false)
  useEffect(() => {
    if (!url) return
    let vivo = true
    const ver = () => fetch(`${new URL(url).origin}/favicon.ico`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(8000) })
      .then(() => { if (vivo) setSem(false) }, () => { if (vivo) setSem(true) })
    ver()
    const t = setInterval(ver, 10_000)
    return () => { vivo = false; clearInterval(t) }
  }, [url])
  return sem
}

/** Código, QR e botão para o hub; depois, o PIN. */
function Ligar({ aparelho, onEntrar, voltar }: { aparelho: string; onEntrar: (conta: string, pin: string) => Promise<string | null>; voltar: () => void }) {
  const contas = useContas()
  const [pedido, setPedido] = useState(lerPedido)
  const [estado, setEstado] = useState<EstadoLigacao | null>(null)
  const [erro, setErro] = useState('')
  const semInternet = useSemInternet(estado?.estado === 'espera' ? estado.url : null)

  const pedir = useCallback(async () => {
    setErro('')
    setEstado(null)
    try {
      const { pedido: id } = await contas<{ pedido: string }>('link', {}, 20_000)
      guardarPedido(id)
      setPedido(id)
    } catch (e) { setErro((e as Error).message) }
  }, [contas])

  const comecou = useRef(false)
  useEffect(() => {
    if (comecou.current || pedido) return
    comecou.current = true
    pedir()
  }, [pedido, pedir])

  const acabou = estado !== null && estado.estado !== 'espera'
  useEffect(() => {
    if (!pedido || acabou) return
    let vivo = true
    let t: ReturnType<typeof setTimeout>
    const ver = async () => {
      // Sem ligação ao jogo (o telemóvel foi ao hub e voltou): a página liga-se outra vez sozinha.
      const e = await contas<EstadoLigacao>('link-status', { pedido }, 20_000).catch(() => null)
      if (!vivo) return
      if (e) { setEstado(e); if (e.estado === 'falhou') { guardarPedido(null); setPedido(null); comecou.current = true } }
      if (!e || e.estado === 'espera') t = setTimeout(ver, e ? 2500 : 1000)
    }
    ver()
    return () => { vivo = false; clearTimeout(t) }
  }, [pedido, acabou, contas])

  const sair = () => { guardarPedido(null); voltar() }

  if (estado?.estado === 'ligada' && pedido) return <NovoPin pedido={pedido} conta={estado.conta} precisaNome={estado.precisaNome} onEntrar={onEntrar} voltar={sair} />

  const falhou = erro || (estado?.estado === 'falhou' ? estado.erro : '')
  if (falhou) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-black text-white">Ligar a tua conta</h1>
        <Erro>{falhou}</Erro>
        <button onClick={pedir} className={principal}>Pedir outro código</button>
        <Voltar onClick={sair} />
      </div>
    )
  }
  if (estado?.estado !== 'espera') return <p className="flex items-center justify-center gap-2 text-white font-bold py-16"><Loader2 className="w-5 h-5 animate-spin" /> A pedir um código ao hub…</p>
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-black text-white">Ligar a tua conta</h1>
      <p className="text-white/90 text-balance">Entra no hub com a conta do teu clube e confirma este código. Depois volta aqui.</p>
      <div className="bg-white text-slate-950 rounded-3xl p-4 space-y-2">
        <p className="text-4xl font-black tracking-widest">{estado.codigo}</p>
        <p className="text-sm font-semibold break-words">{aparelho}</p>
      </div>
      {estado.semNet && <Aviso>O {hostBridge() ? HOST_DEVICE : HOST_FROM_AFAR} está sem internet. Sem ela, a app não consegue saber que confirmaste.</Aviso>}
      {semInternet && !hostBridge() && <Aviso>Este telemóvel está sem internet. Liga os dados móveis, ou lê o código QR com outro telemóvel que tenha.</Aviso>}
      <a
        href={estado.url} target="_blank" rel="noreferrer" className={principal}
        // Na app para Android o separador novo tem de ser no browser do telemóvel.
        onClick={(e) => { const abrir = hostBridge()?.openExternal; if (abrir) { e.preventDefault(); abrir(estado.url) } }}
      >Abrir o hub <ExternalLink className="w-5 h-5" /></a>
      <p className="flex items-center justify-center gap-2 text-white/85 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> À espera que confirmes…</p>
      <details className="text-white/90" open={!!hostBridge()}>
        <summary className="cursor-pointer font-semibold p-2">Confirmar noutro telemóvel</summary>
        <div className="mt-2 inline-block bg-white rounded-2xl p-3"><QRCodeSVG value={estado.url} size={168} /></div>
      </details>
      <Voltar onClick={sair} />
    </div>
  )
}

const Aviso = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="flex items-start gap-2 text-left bg-amber-300 text-amber-950 rounded-2xl px-4 py-3 font-semibold"><WifiOff className="w-5 h-5 flex-shrink-0 mt-0.5" /><span>{children}</span></p>
)

function NovoPin({ pedido, conta, precisaNome, onEntrar, voltar }: { pedido: string; conta: ContaNaLista; precisaNome: boolean; onEntrar: (conta: string, pin: string) => Promise<string | null>; voltar: () => void }) {
  const contas = useContas()
  const [nome, setNome] = useState('')
  const [pin, setPin] = useState('')
  const [outra, setOutra] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [escolhido, setEscolhido] = useState(false)
  const pronto = pin.length === 4 && outra.length === 4 && (!precisaNome || nome.trim().length >= 2)
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        if (ocupado || !pronto) return
        if (pin !== outra) { setErro('Os dois PIN não são iguais.'); setOutra(''); return }
        setOcupado(true)
        setErro('')
        let falhou: string | null
        try {
          if (!escolhido) await contas('pin', { pedido, pin, nome })
          setEscolhido(true)
          guardarPedido(null)
          falhou = await onEntrar(conta.id, pin)
        } catch (x) { falhou = (x as Error).message }
        if (falhou) { setErro(falhou); setOcupado(false) }
      }}
    >
      <div>
        <h1 className="text-3xl font-black text-white">Conta ligada</h1>
        <p className="text-white/85">{precisaNome ? conta.nucleo : `${conta.nome} · ${detalhe(conta)}`}</p>
      </div>
      {precisaNome && (
        <label className="block text-left space-y-1.5">
          <span className="text-sm font-bold text-white">O teu nome curto</span>
          <input value={nome} onChange={(e) => setNome(e.target.value.slice(0, 30))} autoComplete="off" className={campo} />
        </label>
      )}
      <CampoPin rotulo="Escolhe um PIN de 4 algarismos" valor={pin} onChange={setPin} foco={!precisaNome} />
      <CampoPin rotulo="Escreve-o outra vez" valor={outra} onChange={setOutra} />
      <p className="text-sm text-white/90 text-balance">Serve só para entrares nos jogos deste {HOST_FROM_AFAR}. Não uses o PIN do telemóvel nem o do banco.</p>
      <Erro>{erro}</Erro>
      <button disabled={ocupado || !pronto} className={principal}>{ocupado ? 'A entrar…' : 'Guardar e entrar'}</button>
      {escolhido && !ocupado && <Voltar onClick={voltar} />}
    </form>
  )
}

function SemConta({ onEntrar, voltar }: { onEntrar: (nome: string) => Promise<string | null>; voltar?: () => void }) {
  const [nome, setNome] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (ocupado) return
        setOcupado(true)
        setErro('')
        const falhou = await onEntrar(nome)
        if (falhou) { setErro(falhou); setOcupado(false) }
      }}
      className="space-y-4"
    >
      <h1 className="text-3xl font-black text-white">Jogar sem conta</h1>
      <label className="block text-left space-y-1.5">
        <span className="text-sm font-bold text-white">O teu nome</span>
        <input value={nome} onChange={(e) => setNome(e.target.value.slice(0, 30))} autoComplete="off" className={campo} />
      </label>
      <Erro>{erro}</Erro>
      <button disabled={ocupado || nome.trim().length < 2} className={principal}>{ocupado ? 'A entrar…' : 'Entrar'}</button>
      {voltar && <Voltar onClick={voltar} />}
    </form>
  )
}

type Passo = { em: 'lista' } | { em: 'pin'; conta: ContaNaLista } | { em: 'ligar' } | { em: 'sem-conta' }

/** `semConta` só existe para quem ainda não está na sala. */
export function Escolher({ aviso, fechado, comConta, semConta, soSemConta = false, voltar }: {
  aviso?: string
  fechado?: string
  comConta: (conta: string, pin: string) => Promise<string | null>
  semConta?: (nome: string) => Promise<string | null>
  /** Salas antigas, do modo Comunidade. */
  soSemConta?: boolean
  voltar?: () => void
}) {
  const contas = useContas()
  const { status } = useRoom()
  const [lista, setLista] = useState<{ aparelho: string; bloqueado: boolean; contas: ContaNaLista[] } | null>(null)
  // Quem foi ao hub e voltou (ou recarregou a página) continua onde estava.
  const [passo, setPasso] = useState<Passo>(() => (!soSemConta && lerPedido() ? { em: 'ligar' } : { em: 'lista' }))
  const aLista = useCallback(() => setPasso({ em: 'lista' }), [])

  useEffect(() => {
    if (soSemConta || passo.em === 'pin' || status !== 'ok') return
    let vivo = true
    const ler = () => contas<NonNullable<typeof lista>>('list').then((l) => { if (vivo) setLista({ ...l, contas: l.contas.sort((a, b) => a.nome.localeCompare(b.nome)) }) }, () => {})
    ler()
    // Alguém pode ligar uma conta noutro telemóvel enquanto este escolhe.
    const t = setInterval(ler, 5000)
    return () => { vivo = false; clearInterval(t) }
  }, [contas, passo.em, soSemConta, status])

  let corpo: React.ReactNode
  if (fechado && passo.em !== 'ligar') {
    corpo = <><h1 className="text-4xl font-black text-white">VanaDuelo</h1><p className="text-white/90">{fechado}</p></>
  } else if (semConta && (soSemConta || passo.em === 'sem-conta')) {
    corpo = <SemConta onEntrar={semConta} voltar={soSemConta ? undefined : aLista} />
  } else if (passo.em === 'pin') {
    corpo = <Pin conta={passo.conta} onEntrar={comConta} onRemovida={aLista} voltar={aLista} />
  } else if (passo.em === 'ligar') {
    corpo = <Ligar aparelho={lista?.aparelho ?? ''} onEntrar={comConta} voltar={aLista} />
  } else {
    corpo = (
      <>
        <h1 className="text-3xl font-black text-white">Quem és tu?</h1>
        {!lista ? <p className="text-white/85">A carregar…</p> : (
          <>
            {lista.contas.length > 0 && (
              <ul className="space-y-2 text-left">
                {lista.contas.map((c) => (
                  <li key={c.id}>
                    <button onClick={() => setPasso(c.temPin ? { em: 'pin', conta: c } : { em: 'ligar' })} className="w-full flex items-center gap-3 rounded-2xl bg-white text-slate-950 px-4 py-3">
                      <span className="flex-1 min-w-0 text-left">
                        <span className="block truncate font-black text-lg">{c.nome}</span>
                        <span className="block text-sm text-slate-600">{detalhe(c)}{!c.temPin && ' · falta o PIN: liga outra vez'}</span>
                      </span>
                      <ChevronRight className="w-5 h-5 flex-shrink-0" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {lista.bloqueado
              ? <p className="text-amber-200 font-semibold">Este {HOST_FROM_AFAR} foi bloqueado no hub: aqui só dá para jogar sem conta.</p>
              : <button onClick={() => setPasso({ em: 'ligar' })} className={principal}><UserPlus className="w-6 h-6" /> {lista.contas.length ? 'Ligar uma conta' : 'Ligar a minha conta'}</button>}
          </>
        )}
        {semConta && <button onClick={() => setPasso({ em: 'sem-conta' })} className={secundario}>Jogar sem conta</button>}
        <p className="text-sm text-white/80 text-balance">Com a conta do teu clube, os jogos podem valer XP e Gold. Ligar a conta precisa de internet {ondeInternet()}; jogar não.</p>
      </>
    )
  }
  return (
    <div className={`min-h-[100dvh] ${fundo} flex justify-center p-5`}>
      <div className="w-full max-w-sm my-auto space-y-4 text-center">
        <img src={LOGO} alt="" className="w-20 h-20 mx-auto" />
        {aviso && <p className="text-amber-200 font-semibold">{aviso}</p>}
        {corpo}
        {voltar && (passo.em === 'lista' || !!fechado) && <Voltar onClick={voltar} />}
      </div>
    </div>
  )
}
