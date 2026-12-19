/**
 * Ligação aos menus do PC. Só a janela da app tem `window.vanaHost` (com a chave do
 * anfitrião); os telemóveis abrem as mesmas páginas num browser normal, sem ela.
 */

export interface VanaHostBridge {
  secret: string
  openControl(roomId: string, token: string): Promise<boolean>
  toggleFullscreen(): Promise<void>
  saveFile(defaultName: string, content: string): Promise<{ ok: boolean; path?: string }>
  openFile(): Promise<string | null>
  checkUpdates(): Promise<void>
  installUpdate(): Promise<{ ok: boolean; error?: string }>
  news(): Promise<{ version: string; notes: string } | null>
  newsSeen(): Promise<void>
}

declare global {
  interface Window {
    vanaHost?: VanaHostBridge
  }
}

export function hostBridge(): VanaHostBridge | null {
  return typeof window !== 'undefined' ? window.vanaHost ?? null : null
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
