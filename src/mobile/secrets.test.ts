import { expect, test } from 'bun:test'
import { makeSecrets } from './secrets'

const a = makeSecrets('ab'.repeat(32))

test('decifra o que cifrou, com acentos, e nunca repete o resultado', async () => {
  const text = JSON.stringify({ nome: 'Inês', chave: 'x'.repeat(5000) })
  const one = await a.encrypt(text)
  expect(await a.decrypt(one)).toBe(text)
  expect((await a.encrypt(text)).equals(one)).toBe(false)
  expect(one.includes(Buffer.from('Inês'))).toBe(false)
})

test('recusa dados alterados, cortados ou de outra chave', async () => {
  const data = await a.encrypt('segredo')
  const changed = Buffer.from(data)
  changed[changed.length - 1] ^= 1
  await expect(a.decrypt(changed)).rejects.toThrow()
  await expect(a.decrypt(data.subarray(0, 10))).rejects.toThrow()
  await expect(makeSecrets('cd'.repeat(32)).decrypt(data)).rejects.toThrow()
  expect(() => makeSecrets('curta')).toThrow()
  await expect(makeSecrets('').encrypt('x')).rejects.toThrow('chaves')
})
