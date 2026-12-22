/**
 * Ligação aos menus do PC. Só a janela da app tem `window.vanaHost` (com a chave do
 * anfitrião); os telemóveis abrem as mesmas páginas num browser normal, sem ela.
 */

export interface VanaHostBridge {
  /** Só na app para Android. */
  platform?: 'android'
  secret: string
  /** Só no PC: no Android a sala já abre no comando. */
  openControl?(roomId: string, token: string): Promise<boolean>
  /** Só no Android: a apresentação num ecrã ligado ao telemóvel. */
  screen?: {
    showRoom(roomId: string): void
    roomClosed(roomId: string): void
    connected(): boolean
  }
  /** Só no Android: no PC é o servidor que abre o site no browser. */
  openExternal?(url: string): void
  toggleFullscreen(): Promise<void>
  saveFile(defaultName: string, content: string): Promise<{ ok: boolean; path?: string }>
  openFile(): Promise<string | null>
  checkUpdates(): Promise<void>
  installUpdate(): Promise<{ ok: boolean; error?: string }>
  news(): Promise<{ version: string; notes: string } | null>
  newsSeen(): Promise<void>
}

/**
 * Métodos do MainActivity.Bridge (Java); as respostas dos ficheiros vêm por __vanaReply.
 * No ecrã externo (ExternalScreen.java) só existem `secret` e `roomClosed`.
 */
interface VanaAndroid {
  secret(): string
  showRoom(roomId: string): void
  roomClosed(roomId: string): void
  hasScreen(): boolean
  openExternal(url: string): void
  toggleFullscreen(): void
  saveFile(request: string, defaultName: string, content: string): void
  openFile(request: string): void
}

declare global {
  interface Window {
    vanaHost?: VanaHostBridge
    VanaAndroid?: VanaAndroid
    __vanaReply?: (request: string, value: string | null) => void
  }
}

/** Na app para Android a janela é um WebView: em vez do preload do Electron há o objeto `VanaAndroid`. */
function androidBridge(): VanaHostBridge | undefined {
  const native = window.VanaAndroid
  if (!native) return undefined
  const waiting = new Map<string, (value: string | null) => void>()
  let next = 0
  window.__vanaReply = (request, value) => {
    waiting.get(request)?.(value)
    waiting.delete(request)
  }
  const ask = (send: (request: string) => void) => new Promise<string | null>((resolve) => {
    const request = String(++next)
    waiting.set(request, resolve)
    send(request)
  })
  return {
    platform: 'android',
    secret: native.secret(),
    screen: {
      showRoom: (roomId) => native.showRoom(roomId),
      roomClosed: (roomId) => native.roomClosed(roomId),
      connected: () => native.hasScreen(),
    },
    openExternal: (url) => native.openExternal(url),
    toggleFullscreen: async () => native.toggleFullscreen(),
    saveFile: async (name, content) => ({ ok: (await ask((r) => native.saveFile(r, name, content))) !== null }),
    openFile: () => ask((r) => native.openFile(r)),
    checkUpdates: async () => { await hostApi('POST', '/updates/check') },
    installUpdate: async () => ({ ok: false }),
    news: async () => null,
    newsSeen: async () => {},
  }
}

export function hostBridge(): VanaHostBridge | null {
  if (typeof window === 'undefined') return null
  window.vanaHost ??= androidBridge()
  return window.vanaHost ?? null
}

export async function hostApi<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const bridge = hostBridge()
  if (!bridge) throw new Error('Só a janela da app pode fazer isto.')
  const res = await fetch(`/api/host${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-vana-host': bridge.secret },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Erro')
  return data as T
}

/** Converte um FormData (dos formulários copiados do site) num objeto simples. */
export function formToObject(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {}
  fd.forEach((v, k) => { out[k] = String(v) })
  return out
}
