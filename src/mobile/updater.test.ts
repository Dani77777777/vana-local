import { expect, test } from 'bun:test'
import { newerApk } from './updater'

const base = 'https://github.com/Dani77777777/vana-local/releases/download/v1.2.0/'
const release = (tag: string, name: string, url = base + name) => ({ tag_name: tag, assets: [{ name: 'latest.yml', browser_download_url: base }, { name, browser_download_url: url }] })

test('só avisa de uma versão mais nova que traga o APK', () => {
  const r = release('v1.2.0', 'Vana-Local-1.2.0.apk')
  expect(newerApk(r, '1.0.1')).toEqual({ version: '1.2.0', url: `${base}Vana-Local-1.2.0.apk` })
  expect(newerApk(r, '1.2.0')).toBeNull()
  expect(newerApk(r, '1.10.0')).toBeNull()
  expect(newerApk(release('v1.2.0', 'Vana-Local-Setup-1.2.0.exe'), '1.0.1')).toBeNull()
})

test('recusa endereços de fora do repositório e respostas estranhas', () => {
  expect(newerApk(release('v1.2.0', 'Vana-Local-1.2.0.apk', 'https://exemplo.pt/x.apk'), '1.0.1')).toBeNull()
  expect(newerApk({ message: 'Not Found' }, '1.0.1')).toBeNull()
  expect(newerApk(null, '1.0.1')).toBeNull()
})
