/**
 * SQLite local: conteúdo da comunidade, definições e estado das salas (para
 * sobreviver a um fecho inesperado a meio do jogo).
 *
 * Esquema versionado com `PRAGMA user_version`: cada migração corre uma vez, no
 * arranque. Depois de uma atualização da app, as migrações novas correm no
 * arranque seguinte sem tocar nos dados que já lá estão.
 */
import Database from 'better-sqlite3'

export type DB = Database.Database

const MIGRATIONS: string[] = [
  // v1 — Fase 1
  `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS community_quests (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    theme TEXT NOT NULL DEFAULT 'normal',
    questions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    pin TEXT NOT NULL,
    control_token TEXT NOT NULL,
    state TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS rooms_status ON rooms(status);
  `,
  // v2 — Fase 3: fila dos resultados dos jogos oficiais (lotes assinados pela chave do PC)
  `
  CREATE TABLE IF NOT EXISTS results_queue (
    id TEXT PRIMARY KEY,               -- = local_session_id
    game_id TEXT NOT NULL,
    title TEXT NOT NULL,
    site TEXT NOT NULL,
    device_id TEXT NOT NULL,
    played_at TEXT NOT NULL,
    envelope TEXT NOT NULL,            -- { dados, assinatura } tal como vai para o site
    status TEXT NOT NULL DEFAULT 'pending',  -- pending | rejected
    reason TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS results_queue_status ON results_queue(status, next_attempt_at);
  `,
  // v3 — Fase 5: banco de versículos da comunidade (VanaEspada), as colunas de vanaespada_verses do site
  `
  CREATE TABLE IF NOT EXISTS community_verses (
    id TEXT PRIMARY KEY,
    book_id INTEGER NOT NULL,
    chapter INTEGER NOT NULL,
    verse_start INTEGER NOT NULL,
    verse_end INTEGER NOT NULL,
    excerpt TEXT,
    translation TEXT,
    difficulty TEXT NOT NULL DEFAULT 'medium',
    tags TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  `,
  // v4 — Fase 5: banco de palavras da comunidade (VanaWords), como vanawords_word_bank do site
  `
  CREATE TABLE IF NOT EXISTS community_words (
    id TEXT PRIMARY KEY,
    word TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL
  );
  `,
  // v5 — modo Evento: a fila guarda também os jogos dos eventos nacionais (enviados ao hub)
  `
  ALTER TABLE results_queue ADD COLUMN mode TEXT NOT NULL DEFAULT 'official';
  `,
]

export function openDatabase(file: string): DB {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

export function migrate(db: DB) {
  const current = db.pragma('user_version', { simple: true }) as number
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v])
      db.pragma(`user_version = ${v + 1}`)
    })()
  }
}

/** Garante que tudo o que está no WAL fica no ficheiro principal (antes de instalar uma atualização). */
export function checkpoint(db: DB) {
  try { db.pragma('wal_checkpoint(TRUNCATE)') } catch { /* ignora */ }
}

// ── Definições ────────────────────────────────────────────────────────

export function getSetting<T>(db: DB, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return fallback
  try { return JSON.parse(row.value) as T } catch { return fallback }
}

export function setSetting(db: DB, key: string, value: unknown) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value))
}
