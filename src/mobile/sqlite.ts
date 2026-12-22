/**
 * Substituto do `better-sqlite3` no telemóvel (o módulo nativo não existe para Android).
 *
 * Usa o SQLite em WebAssembly com acesso a ficheiros e expõe só a parte da API do
 * better-sqlite3 que a app usa. O build do Android troca um pelo outro (scripts/android.mjs),
 * por isso `src/main/db.ts` e o resto do código ficam iguais nas duas plataformas.
 */
import fs from 'node:fs'
import { Database as WasmDatabase } from 'node-sqlite3-wasm'

type Params = Parameters<WasmDatabase['run']>[1]

/** `run(a, b)` → posições; `run({ id })` → `@id` (só os nomes usados no SQL, como no better-sqlite3). */
export function toParams(sql: string, args: unknown[]): Params {
  if (args.length === 0) return undefined
  const first = args[0]
  if (args.length === 1 && first !== null && typeof first === 'object' && !Array.isArray(first) && !(first instanceof Uint8Array)) {
    const values = first as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [, name] of sql.matchAll(/@([A-Za-z_]\w*)/g)) {
      if (!(name in values)) throw new RangeError(`Missing named parameter "${name}"`)
      out[`@${name}`] = values[name]
    }
    return out as Params
  }
  return args as Params
}

export default class Database {
  private db: WasmDatabase

  constructor(file: string) {
    // O bloqueio desta versão do SQLite é uma pasta `<bd>.lock`. Se o Android matar a app a meio
    // de uma escrita, a pasta fica lá e a BD nunca mais abria. Só o processo do servidor usa
    // este ficheiro, por isso um bloqueio que já exista no arranque é sempre um resto.
    fs.rmSync(`${file}.lock`, { recursive: true, force: true })
    this.db = new WasmDatabase(file)
  }

  prepare(sql: string) {
    return {
      run: (...args: unknown[]) => this.db.run(sql, toParams(sql, args)),
      get: (...args: unknown[]) => this.db.get(sql, toParams(sql, args)) ?? undefined,
      all: (...args: unknown[]) => this.db.all(sql, toParams(sql, args)),
    }
  }

  exec(sql: string) {
    this.db.exec(sql)
    return this
  }

  pragma(source: string, opts?: { simple?: boolean }) {
    const rows = this.db.all(`PRAGMA ${source}`) as Record<string, unknown>[]
    return opts?.simple ? Object.values(rows[0] ?? {})[0] : rows
  }

  transaction<A extends unknown[], R>(fn: (...args: A) => R) {
    return (...args: A): R => {
      if (this.db.inTransaction) return fn(...args)
      this.db.exec('BEGIN')
      try {
        const out = fn(...args)
        this.db.exec('COMMIT')
        return out
      } catch (e) {
        if (this.db.inTransaction) this.db.exec('ROLLBACK')
        throw e
      }
    }
  }

  close() {
    this.db.close()
  }
}
