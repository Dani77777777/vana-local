/**
 * Rede local: escolher a placa de rede ativa (para o QR dos jogadores) e uma porta livre.
 */
import os from 'node:os'
import net from 'node:net'

export interface LanInterface {
  name: string
  address: string
  /** Pontuação da escolha automática (maior = mais provável de ser a rede dos telemóveis). */
  score: number
  hint: string
}

const VIRTUAL = /(vethernet|virtualbox|vmware|hyper-v|wsl|docker|vbox|loopback|tailscale|zerotier|hamachi|radmin|bluetooth|npcap|tap-|tun)/i

/** Android: placas do hotspot (Samsung: swlan0; outros: ap0, softap0) e dos dados móveis. */
const ANDROID_HOTSPOT = /^(?:swlan|ap_br|ap|softap)\d/
const ANDROID_MOBILE_DATA = /^(?:rmnet|ccmni|pdp|v4-rmnet)/

function isPrivate(ip: string) {
  return /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
}

export function listInterfaces(): LanInterface[] {
  const out: LanInterface[] = []
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      if (a.address.startsWith('169.254.')) continue // sem DHCP
      let score = 0
      let hint = ''
      if (VIRTUAL.test(name)) { score -= 50; hint = 'virtual' }
      // Rede "host-only" do VirtualBox (aparece no Windows como "Ethernet N").
      if (a.address.startsWith('192.168.56.')) { score -= 50; hint = 'virtual' }
      if (isPrivate(a.address)) score += 10
      // "Hotspot móvel" do Windows: os telemóveis ligam-se ao PC e o PC é 192.168.137.1.
      if (a.address.startsWith('192.168.137.')) { score += 40; hint = 'Hotspot móvel do Windows' }
      if (ANDROID_HOTSPOT.test(name)) { score += 40; hint = 'Hotspot do telemóvel' }
      if (ANDROID_MOBILE_DATA.test(name)) { score -= 50; hint = 'dados móveis' }
      if (/wi-?fi|wlan|wireless/i.test(name)) { score += 20; hint ||= 'Wi-Fi' }
      if (/ethernet|eth|lan/i.test(name) && !VIRTUAL.test(name)) { score += 15; hint ||= 'Cabo' }
      out.push({ name, address: a.address, score, hint })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}

/** Endereço escolhido: o das definições se ainda existir; senão o mais provável. */
export function pickAddress(preferred: string | null): string {
  const all = listInterfaces()
  if (preferred && all.some((i) => i.address === preferred)) return preferred
  return all[0]?.address ?? '127.0.0.1'
}

export function isPortFree(port: number, host = '0.0.0.0'): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(port, host)
  })
}

export async function findFreePort(start: number): Promise<number> {
  for (let p = start; p < start + 50; p++) {
    if (await isPortFree(p)) return p
  }
  throw new Error('Não há nenhuma porta livre entre ' + start + ' e ' + (start + 49))
}

/** O pedido veio deste PC? (os menus e a apresentação só abrem na janela da app) */
export function isLoopback(addr: string | undefined): boolean {
  if (!addr) return false
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}
