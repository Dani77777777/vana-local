import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from './sqlite'
import { getSetting, migrate, setSetting, type DB } from '../main/db'
import { CommunityContent } from '../main/content'

const dirs: string[] = []
function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vana-mobile-'))
  dirs.push(dir)
  return path.join(dir, 'teste.db')
}
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

test('as migrações e as definições da app funcionam e ficam no ficheiro', () => {
  const file = tempFile()
  const a = new Database(file)
  migrate(a as unknown as DB)
  setSetting(a as unknown as DB, 'x', { n: 1 })
  a.close()
  const b = new Database(file)
  migrate(b as unknown as DB)
  expect(b.pragma('user_version', { simple: true })).toBeGreaterThan(0)
  expect(getSetting<unknown>(b as unknown as DB, 'x', null)).toEqual({ n: 1 })
  expect(getSetting(b as unknown as DB, 'não existe', 'omissão')).toBe('omissão')
  b.close()
})

test('conteúdo da comunidade: parâmetros com nome, com campos a mais', () => {
  const db = new Database(tempFile())
  migrate(db as unknown as DB)
  const content = new CommunityContent(db as unknown as DB)
  const { id } = content.createQuest({ title: 'Ação', description: '', theme: 'normal' })
  expect(content.getQuest(id)?.title).toBe('Ação')
  expect(content.listQuests()).toHaveLength(1)
  expect(content.getQuest('nada')).toBeFalsy()
  db.close()
})

test('uma transação que falha não deixa nada gravado', () => {
  const db = new Database(tempFile())
  db.exec('CREATE TABLE t (n INTEGER)')
  expect(() => db.transaction(() => {
    db.prepare('INSERT INTO t VALUES (?)').run(1)
    throw new Error('falhou')
  })()).toThrow('falhou')
  expect(db.prepare('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 0 })
  db.close()
})

test('abre mesmo com um bloqueio deixado por um fecho à força', () => {
  const file = tempFile()
  const a = new Database(file)
  a.exec('CREATE TABLE t (n INTEGER)')
  a.close()
  fs.mkdirSync(`${file}.lock`)
  const b = new Database(file)
  b.prepare('INSERT INTO t VALUES (?)').run(7)
  expect(b.prepare('SELECT n FROM t').all()).toEqual([{ n: 7 }])
  b.close()
})
