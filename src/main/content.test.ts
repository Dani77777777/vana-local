import { describe, expect, test } from 'bun:test'
import { sanitizeQuestion, sanitizeVerse } from './content'

describe('perguntas da comunidade', () => {
  const base = { question_text: ' Quem construiu a arca? ', option_a: 'Noé', option_b: 'Moisés', option_c: 'David', option_d: 'Paulo', correct_option: 'a' }

  test('normaliza os campos como o formulário do site', () => {
    const q = sanitizeQuestion({ ...base, time_seconds: '30', points_multiplier: '2' }, 3)
    expect(q.question_text).toBe('Quem construiu a arca?')
    expect(q.correct_option).toBe('A')
    expect(q.time_seconds).toBe(30)
    expect(q.points_multiplier).toBe(2)
    expect(q.question_order).toBe(3)
    expect(q.explanation).toBeNull()
  })

  test('valores por omissão e limites (tempo 20 s, ×1; nunca acima de ×3)', () => {
    const q = sanitizeQuestion({ ...base, points_multiplier: '9', time_seconds: 'x' }, 0)
    expect(q.time_seconds).toBe(20)
    expect(q.points_multiplier).toBe(3)
  })

  test('recusa perguntas vazias ou com opções em falta', () => {
    expect(() => sanitizeQuestion({ ...base, question_text: '   ' }, 0)).toThrow()
    expect(() => sanitizeQuestion({ ...base, option_d: '' }, 0)).toThrow()
  })

  test('um ficheiro importado com "oficial": true continua a ser só uma pergunta normal', () => {
    const q = sanitizeQuestion({ ...base, oficial: true, id: 'abc' } as Record<string, unknown>, 0)
    expect(JSON.stringify(q)).not.toContain('oficial')
    expect(q.id).not.toBe('abc')
  })
})

describe('versículos da comunidade (VanaEspada)', () => {
  // O SQLite do Bun tem a mesma API que o better-sqlite3 usa aqui (prepare/run/all/transaction).
  async function content() {
    const { Database } = await import('bun:sqlite')
    const { CommunityContent } = await import('./content')
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE community_verses (id TEXT PRIMARY KEY, book_id INTEGER NOT NULL, chapter INTEGER NOT NULL, verse_start INTEGER NOT NULL,
      verse_end INTEGER NOT NULL, excerpt TEXT, translation TEXT, difficulty TEXT NOT NULL DEFAULT 'medium', tags TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`)
    return new CommunityContent(db as never)
  }
  const jo = { bookId: 43, chapter: 3, verseStart: 16, verseEnd: 16, excerpt: ' Porque Deus amou o mundo ', translation: 'Almeida', difficulty: 'easy', tags: ['amor', ' '] }

  test('valida como o upsertVerse do site', () => {
    expect(sanitizeVerse(jo)).toMatchObject({ book_id: 43, chapter: 3, verse_start: 16, excerpt: 'Porque Deus amou o mundo', tags: ['amor'] })
    expect(() => sanitizeVerse({ ...jo, bookId: 99 })).toThrow('Livro inválido')
    expect(() => sanitizeVerse({ ...jo, chapter: 22 })).toThrow('João só tem 21 capítulos')
    expect(() => sanitizeVerse({ ...jo, verseEnd: 10 })).toThrow('anterior')
    expect(sanitizeVerse({ ...jo, difficulty: 'impossível' }).difficulty).toBe('medium')
  })

  test('criar, editar, desligar, apagar e .vana de ida e volta', async () => {
    const c = await content()
    c.upsertVerse(jo)
    const [v] = c.listVerses()
    c.upsertVerse({ ...jo, id: v.id, excerpt: 'Porque Deus amou o mundo de tal maneira' })
    c.setVerseActive(v.id, false)
    expect(c.listVerses()[0]).toMatchObject({ excerpt: 'Porque Deus amou o mundo de tal maneira', active: false })
    const file = c.exportVerses()
    expect(file.tipo).toBe('verses')
    expect(JSON.stringify(file)).not.toContain(v.id)
    c.deleteVerse(v.id)
    expect(c.listVerses()).toHaveLength(0)
    const res = c.importFile(JSON.stringify(file))
    expect(res).toEqual({ imported: 1, titles: ['João 3:16'] })
    expect(c.listVerses()[0]).toMatchObject({ book_id: 43, active: true })
  })
})
