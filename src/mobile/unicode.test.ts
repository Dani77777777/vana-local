import { expect, test } from 'bun:test'
import { latinDecompositions, makeUnicode } from './unicode'

const { normalize, compare } = makeUnicode(latinDecompositions())
const words = ['Água', 'ação', 'Coração', 'pão', 'PÃES', 'São João', 'àéîõüç', 'ǘ', 'Nguyễn', 'sem acentos', '1ª fila 🎉', '']

test('normalize dá o mesmo que o motor com ICU', () => {
  for (const w of words) {
    for (const form of ['NFD', 'NFC'] as const) {
      expect(normalize(w, form)).toBe(w.normalize(form))
      expect(normalize(w.normalize('NFD'), form)).toBe(w.normalize(form))
    }
  }
})

test('os nomes ficam pela mesma ordem que no PC', () => {
  const names = ['Zé', 'álvaro', 'Ana', 'Ângela', 'bruno', 'Inês', 'Ivo', 'Érica', 'Eduardo']
  expect([...names].sort(compare)).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-PT')))
})

test('as datas ISO continuam por ordem', () => {
  expect(compare('2026-12-22T10:00:00.000Z', '2026-12-22T10:00:00.001Z')).toBe(-1)
  expect(compare('2026-12-22T10:00:00.000Z', '2026-12-22T10:00:00.000Z')).toBe(0)
})
