/**
 * Cifra das chaves e do pacote oficial no Android (no PC é o safeStorage do Windows).
 *
 * A chave de dados é criada pelo Java e fica guardada cifrada pelo Android Keystore, que nunca a
 * deixa sair do aparelho (DataKey.java). Aqui só existe em memória. AES-256-GCM: um ficheiro
 * alterado não se decifra.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Secrets } from '../main/official'

const VERSION = 1
const IV = 12
const TAG = 16

export function makeSecrets(keyHex: string): Secrets {
  if (!keyHex) {
    // O Keystore não respondeu: joga-se na mesma em modo Comunidade e nada do que está guardado se perde.
    const unavailable = async (): Promise<never> => {
      throw new Error('O telemóvel não deu acesso às chaves da app. Reinicia o telemóvel e tenta outra vez.')
    }
    return { encrypt: unavailable, decrypt: unavailable }
  }
  if (!/^[0-9a-f]{64}$/.test(keyHex)) throw new Error('Chave de dados inválida')
  const key = Buffer.from(keyHex, 'hex')
  return {
    encrypt: async (text) => {
      const iv = randomBytes(IV)
      const c = createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
      return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), body])
    },
    decrypt: async (data) => {
      if (data[0] !== VERSION || data.length < 1 + IV + TAG) throw new Error('Dados cifrados desconhecidos')
      const d = createDecipheriv('aes-256-gcm', key, data.subarray(1, 1 + IV), { authTagLength: TAG })
      d.setAuthTag(data.subarray(1 + IV, 1 + IV + TAG))
      return Buffer.concat([d.update(data.subarray(1 + IV + TAG)), d.final()]).toString('utf8')
    },
  }
}
