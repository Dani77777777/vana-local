/**
 * Ponte entre a janela da app e o processo principal. Os telemóveis abrem as mesmas
 * páginas num browser normal, onde `window.vanaHost` não existe.
 */
import { contextBridge, ipcRenderer } from 'electron'

const secret = ipcRenderer.sendSync('host:secret') as string | null

if (secret) {
  contextBridge.exposeInMainWorld('vanaHost', {
    secret,
    openControl: (roomId: string, token: string) => ipcRenderer.invoke('host:openControl', roomId, token),
    toggleFullscreen: () => ipcRenderer.invoke('host:toggleFullscreen'),
    saveFile: (defaultName: string, content: string) => ipcRenderer.invoke('host:saveFile', defaultName, content),
    openFile: () => ipcRenderer.invoke('host:openFile'),
    checkUpdates: () => ipcRenderer.invoke('host:checkUpdates'),
    installUpdate: () => ipcRenderer.invoke('host:installUpdate'),
    news: () => ipcRenderer.invoke('host:news'),
    newsSeen: () => ipcRenderer.invoke('host:newsSeen'),
  })
}
