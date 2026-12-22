import { HOST_FROM_AFAR } from '@app/shared/device'
import { useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { RoomProvider, useRoom } from '../lib/room'
import { UI_MODULES } from '@app/games/registry.ui'

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-slate-900 via-blue-900 to-indigo-950 flex flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-2xl font-black text-white">{title}</p>
      <p className="text-sky-200 text-sm max-w-xs">{text}</p>
    </div>
  )
}

/** O comando de uma sala (dentro de um RoomProvider com o papel "control"). */
export function ControlRoom() {
  const { msg, status, socket } = useRoom()

  // Avisos do servidor para o anfitrião (ex.: "X saiu da sala").
  useEffect(() => {
    if (!socket) return
    const onToast = (t: { message: string; description?: string; icon?: string }) =>
      toast(t.message, { description: t.description, icon: t.icon })
    socket.on('room:toast', onToast)
    return () => { socket.off('room:toast', onToast) }
  }, [socket])

  if (status === 'forbidden') return <Message title="Código do comando inválido" text={`Lê outra vez o QR «Comando do anfitrião» no ecrã do ${HOST_FROM_AFAR}.`} />
  if (status === 'not-found' || status === 'closed') return <Message title="A sala foi fechada" text={`Abre uma sala nova no ${HOST_FROM_AFAR} e lê o QR do comando.`} />
  if (!msg) return <Message title="A ligar…" text={`Confirma que este telemóvel está na mesma rede Wi-Fi que o ${HOST_FROM_AFAR}.`} />

  const mod = UI_MODULES[msg.gameId]
  if (!mod) return <Message title="Jogo indisponível" text="" />

  return (
    <>
      <mod.Control />
      {msg.controlActive === false && (
        <div className="fixed bottom-24 inset-x-3 z-[2147482500] max-w-md mx-auto bg-amber-400 text-amber-950 rounded-2xl px-4 py-3 shadow-2xl flex items-center gap-3">
          <p className="text-sm font-bold flex-1">Outro ecrã tem o comando. Este fica só a ver.</p>
          <button onClick={() => socket?.emit('control:claim')} className="bg-amber-950 text-amber-100 text-xs font-black px-3 py-2 rounded-xl">
            Tomar o comando
          </button>
        </div>
      )}
      {status === 'offline' && (
        <div className="fixed top-10 inset-x-3 z-[2147482500] max-w-md mx-auto bg-black/80 text-white text-sm font-semibold rounded-2xl px-4 py-2.5 text-center">
          Sem ligação ao {HOST_FROM_AFAR}… o jogo continua sozinho. A tentar outra vez.
        </div>
      )}
    </>
  )
}

export function ControlPage() {
  const [params] = useSearchParams()
  const roomId = params.get('room') ?? ''
  const token = params.get('token') ?? ''
  const auth = useMemo(() => (roomId && token ? { role: 'control' as const, roomId, token } : null), [roomId, token])
  if (!auth) return <Message title="Falta o código do comando" text={`Lê o QR «Comando do anfitrião» no ecrã do ${HOST_FROM_AFAR}.`} />
  return (
    <RoomProvider auth={auth}>
      <ControlRoom />
    </RoomProvider>
  )
}
