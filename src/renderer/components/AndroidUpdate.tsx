import { hostBridge } from '../lib/host'

/** No Android a app não se instala sozinha: abre o APK no browser e o sistema pede autorização. */
export function AndroidUpdate({ version, url, roomOpen }: { version: string; url: string; roomOpen: boolean }) {
  return (
    <div className="space-y-2">
      <button
        disabled={roomOpen}
        onClick={() => hostBridge()?.openExternal?.(url)}
        className="text-sm font-bold px-4 py-2 rounded-xl bg-blue-700 text-white disabled:opacity-50"
      >
        Descarregar a versão {version}
      </button>
      <p className="text-xs text-gray-500">
        {roomOpen
          ? 'Fecha primeiro a sala: instalar desliga o jogo.'
          : 'Abre no browser. Quando acabar, toca no ficheiro para instalar por cima. O teu conteúdo e a conta ficam.'}
      </p>
    </div>
  )
}
