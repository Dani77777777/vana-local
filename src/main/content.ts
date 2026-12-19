/**
 * Conteúdo da comunidade (criado na app). Fica SEMPRE Comunidade, mesmo com a app
 * ativada; só passa a oficial se for aprovado no site e voltar no pacote oficial.
 *
 * As operações das quests seguem as server actions do site
 * (desbravadores-abrantes/lib/actions/vana-quest.ts @ aca118e): criar, renomear,
 * duplicar "(cópia)", apagar, perguntas por ordem, reordenar.
 */
import { randomUUID } from 'node:crypto'
import type { DB } from './db'
import type { CommunityQuest, CommunityQuestion, VanaFile } from '../shared/types'
import { normalizeThemeId } from '../games/vana-quest/theme-ids'
import { getBook, isValidChapter } from '../shared/utils/bible-books'
import { isValidVerse } from '../shared/utils/vana-espada'
import type { EspadaDifficulty } from '../shared/site-types/vana-espada'

/** Versículo do banco da comunidade (as colunas de vanaespada_verses do site). */
export interface CommunityVerse {
  id: string
  book_id: number
  chapter: number
  verse_start: number
  verse_end: number
  excerpt: string | null
  translation: string | null
  difficulty: EspadaDifficulty
  tags: string[]
  active: boolean
}
type VerseRow = Omit<CommunityVerse, 'tags' | 'active'> & { tags: string; active: number }
const toVerse = (r: VerseRow): CommunityVerse => {
  let tags: string[] = []
  try { tags = JSON.parse(r.tags) } catch { /* vazio */ }
  return { ...r, tags, active: !!r.active }
}

/**
 * Valida um versículo como o upsertVerse do site (desbravadores-abrantes/lib/actions/vana-espada.ts @ aca118e).
 * `input` vem no formato do VerseBankClient (camelCase).
 */
export function sanitizeVerse(input: Record<string, unknown>): Omit<CommunityVerse, 'id' | 'active'> {
  const book = getBook(Number(input.bookId))
  if (!book) throw new Error('Livro inválido.')
  const chapter = Number(input.chapter)
  if (!isValidChapter(book.id, chapter)) throw new Error(`${book.name} só tem ${book.chapters} capítulo${book.chapters === 1 ? '' : 's'}.`)
  const verseStart = Number(input.verseStart)
  const verseEnd = Number(input.verseEnd)
  if (!isValidVerse(verseStart) || !isValidVerse(verseEnd)) throw new Error('Versículo inválido.')
  if (verseEnd < verseStart) throw new Error('O versículo final não pode ser anterior ao inicial.')
  const difficulty = (['easy', 'medium', 'hard'] as const).includes(input.difficulty as EspadaDifficulty) ? input.difficulty as EspadaDifficulty : 'medium'
  return {
    book_id: book.id,
    chapter,
    verse_start: verseStart,
    verse_end: verseEnd,
    excerpt: text(input.excerpt, 600) || null,
    translation: text(input.translation, 60) || null,
    difficulty,
    tags: (Array.isArray(input.tags) ? input.tags : []).map((t) => text(t, 40)).filter(Boolean).slice(0, 20),
  }
}

interface QuestRow {
  id: string
  title: string
  description: string | null
  theme: string
  questions: string
  created_at: string
  updated_at: string
}

const now = () => new Date().toISOString()
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function rowToQuest(r: QuestRow): CommunityQuest {
  let questions: CommunityQuestion[] = []
  try { questions = JSON.parse(r.questions) } catch { /* fica vazio */ }
  questions.sort((a, b) => a.question_order - b.question_order)
  return { id: r.id, title: r.title, description: r.description, theme: normalizeThemeId(r.theme), created_at: r.created_at, updated_at: r.updated_at, questions }
}

/** Valida e normaliza os campos de uma pergunta (os mesmos que o QuestionForm do site envia). */
export function sanitizeQuestion(input: Record<string, unknown>, order: number, id?: string): CommunityQuestion {
  const correct = String(input.correct_option ?? '').toUpperCase()
  const time = parseInt(String(input.time_seconds ?? ''), 10) || 20
  const mult = parseInt(String(input.points_multiplier ?? ''), 10) || 1
  const q: CommunityQuestion = {
    id: id ?? randomUUID(),
    question_text: text(input.question_text, 300),
    option_a: text(input.option_a, 120),
    option_b: text(input.option_b, 120),
    option_c: text(input.option_c, 120),
    option_d: text(input.option_d, 120),
    correct_option: (['A', 'B', 'C', 'D'].includes(correct) ? correct : 'A') as CommunityQuestion['correct_option'],
    explanation: text(input.explanation, 500) || null,
    time_seconds: Math.min(120, Math.max(5, time)),
    points_multiplier: Math.min(3, Math.max(1, mult)),
    question_order: order,
  }
  if (!q.question_text) throw new Error('A pergunta não pode ficar vazia')
  if (!q.option_a || !q.option_b || !q.option_c || !q.option_d) throw new Error('Preenche as quatro opções')
  return q
}

export class CommunityContent {
  constructor(private db: DB) {}

  listQuests(): CommunityQuest[] {
    const rows = this.db.prepare('SELECT * FROM community_quests ORDER BY created_at DESC').all() as QuestRow[]
    return rows.map(rowToQuest)
  }

  getQuest(id: string): CommunityQuest | null {
    const row = this.db.prepare('SELECT * FROM community_quests WHERE id = ?').get(id) as QuestRow | undefined
    return row ? rowToQuest(row) : null
  }

  private save(q: CommunityQuest) {
    const questions = q.questions.map((x, i) => ({ ...x, question_order: i }))
    this.db.prepare(`
      INSERT INTO community_quests (id, title, description, theme, questions, created_at, updated_at)
      VALUES (@id, @title, @description, @theme, @questions, @created_at, @updated_at)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, theme = excluded.theme,
        questions = excluded.questions, updated_at = excluded.updated_at
    `).run({ ...q, theme: normalizeThemeId(q.theme), questions: JSON.stringify(questions), updated_at: now() })
  }

  private mustGet(id: string): CommunityQuest {
    const q = this.getQuest(id)
    if (!q) throw new Error('VanaQuest não encontrado')
    return q
  }

  createQuest(input: { title?: unknown; description?: unknown; theme?: unknown }): CommunityQuest {
    const title = text(input.title, 120)
    if (!title) throw new Error('O título não pode ficar vazio')
    const q: CommunityQuest = {
      id: randomUUID(),
      title,
      description: text(input.description, 500) || null,
      theme: normalizeThemeId(input.theme),
      created_at: now(),
      updated_at: now(),
      questions: [],
    }
    this.save(q)
    return q
  }

  updateQuest(id: string, input: { title?: unknown; description?: unknown; theme?: unknown }) {
    const q = this.mustGet(id)
    const title = text(input.title, 120)
    if (!title) throw new Error('O título não pode ficar vazio')
    q.title = title
    q.description = text(input.description, 500) || null
    // Só muda o tema se o formulário o enviar
    if (input.theme !== undefined) q.theme = normalizeThemeId(input.theme)
    this.save(q)
  }

  duplicateQuest(id: string): string {
    const original = this.mustGet(id)
    const copy: CommunityQuest = {
      ...original,
      id: randomUUID(),
      title: `${original.title} (cópia)`,
      created_at: now(),
      questions: original.questions.map((x) => ({ ...x, id: randomUUID() })),
    }
    this.save(copy)
    return copy.id
  }

  deleteQuest(id: string) {
    this.db.prepare('DELETE FROM community_quests WHERE id = ?').run(id)
  }

  addQuestion(questId: string, input: Record<string, unknown>) {
    const q = this.mustGet(questId)
    if (q.questions.length >= 100) throw new Error('Máximo de 100 perguntas por quest')
    q.questions.push(sanitizeQuestion(input, q.questions.length))
    this.save(q)
  }

  updateQuestion(questId: string, questionId: string, input: Record<string, unknown>) {
    const q = this.mustGet(questId)
    const i = q.questions.findIndex((x) => x.id === questionId)
    if (i === -1) throw new Error('Pergunta não encontrada')
    q.questions[i] = sanitizeQuestion(input, q.questions[i].question_order, questionId)
    this.save(q)
  }

  deleteQuestion(questId: string, questionId: string) {
    const q = this.mustGet(questId)
    q.questions = q.questions.filter((x) => x.id !== questionId)
    this.save(q)
  }

  reorderQuestions(questId: string, orderedIds: string[]) {
    const q = this.mustGet(questId)
    const pos = new Map(orderedIds.map((id, i) => [id, i]))
    q.questions.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9))
    this.save(q)
  }

  // ── Versículos (VanaEspada) ──────────────────────────────────────────

  listVerses(): CommunityVerse[] {
    return (this.db.prepare('SELECT * FROM community_verses ORDER BY book_id, chapter, verse_start').all() as VerseRow[]).map(toVerse)
  }

  upsertVerse(input: Record<string, unknown>): { ok: true } {
    const v = sanitizeVerse(input)
    const id = typeof input.id === 'string' && input.id ? input.id : null
    if (id) {
      const r = this.db.prepare(`UPDATE community_verses SET book_id = ?, chapter = ?, verse_start = ?, verse_end = ?, excerpt = ?, translation = ?, difficulty = ?, tags = ? WHERE id = ?`)
        .run(v.book_id, v.chapter, v.verse_start, v.verse_end, v.excerpt, v.translation, v.difficulty, JSON.stringify(v.tags), id)
      if (r.changes === 0) throw new Error('Versículo não encontrado')
    } else {
      this.db.prepare(`INSERT INTO community_verses (id, book_id, chapter, verse_start, verse_end, excerpt, translation, difficulty, tags, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`)
        .run(randomUUID(), v.book_id, v.chapter, v.verse_start, v.verse_end, v.excerpt, v.translation, v.difficulty, JSON.stringify(v.tags), now())
    }
    return { ok: true }
  }

  setVerseActive(id: string, active: boolean) {
    this.db.prepare('UPDATE community_verses SET active = ? WHERE id = ?').run(active ? 1 : 0, id)
  }

  deleteVerse(id: string) {
    this.db.prepare('DELETE FROM community_verses WHERE id = ?').run(id)
  }

  // ── Banco de palavras (VanaWords) ────────────────────────────────────
  // As operações de desbravadores-abrantes/lib/actions/vana-words.ts @ aca118e
  // (addWordToBank, addWordsToBank, deleteWordFromBank). Palavras únicas, sem diferenciar maiúsculas.

  listWords(): { id: string; word: string; created_at: string }[] {
    return this.db.prepare('SELECT id, word, created_at FROM community_words ORDER BY word COLLATE NOCASE').all() as { id: string; word: string; created_at: string }[]
  }

  addWord(word: unknown): { error?: string } {
    const clean = text(word, 40)
    if (!clean) return { error: 'Palavra vazia.' }
    const r = this.db.prepare('INSERT OR IGNORE INTO community_words (id, word, created_at) VALUES (?, ?, ?)').run(randomUUID(), clean, now())
    return r.changes === 0 ? { error: `"${clean}" já existe no banco.` } : {}
  }

  addWords(words: unknown[]): { added: number; skipped: number; error?: string } {
    const cleaned = [...new Set(words.map((w) => text(w, 40)).filter(Boolean))].slice(0, 2000)
    if (!cleaned.length) return { added: 0, skipped: 0, error: 'Nenhuma palavra válida.' }
    let added = 0
    const stmt = this.db.prepare('INSERT OR IGNORE INTO community_words (id, word, created_at) VALUES (?, ?, ?)')
    this.db.transaction(() => { for (const w of cleaned) added += stmt.run(randomUUID(), w, now()).changes })()
    return { added, skipped: cleaned.length - added }
  }

  deleteWord(id: string) {
    this.db.prepare('DELETE FROM community_words WHERE id = ?').run(id)
  }

  exportWords(): VanaFile {
    return { formato: 'vana-local', versao: 1, tipo: 'word-bank', conteudo: this.listWords().map((w) => w.word) }
  }

  // ── Ficheiros .vana ──────────────────────────────────────────────────

  /** Exporta os versículos (todos, ou os ids pedidos). */
  exportVerses(ids?: string[]): VanaFile {
    const all = this.listVerses().filter((v) => !ids?.length || ids.includes(v.id))
    return {
      formato: 'vana-local', versao: 1, tipo: 'verses',
      conteudo: all.map(({ id: _id, active: _a, ...v }) => v),
    }
  }

  exportQuests(ids: string[]): VanaFile {
    const quests = ids.map((id) => this.mustGet(id)).map((q) => ({
      title: q.title,
      description: q.description,
      theme: q.theme,
      questions: q.questions.map(({ id: _id, question_order: _o, ...rest }) => rest),
    }))
    return { formato: 'vana-local', versao: 1, tipo: 'quests', conteudo: quests }
  }

  /** Importa um ficheiro .vana. O que vem de fora é SEMPRE Comunidade (ids novos, nada de "oficial"). */
  importFile(raw: string): { imported: number; titles: string[] } {
    let file: VanaFile
    try { file = JSON.parse(raw) } catch { throw new Error('O ficheiro não é um .vana válido.') }
    if (!file || file.formato !== 'vana-local') throw new Error('O ficheiro não é um .vana válido.')
    if (file.tipo === 'verses') return this.importVerses(file)
    if (file.tipo === 'word-bank') {
      if (!Array.isArray(file.conteudo) || file.conteudo.length === 0) throw new Error('O ficheiro não tem palavras.')
      const r = this.addWords(file.conteudo as unknown[])
      return { imported: r.added, titles: [] }
    }
    if (file.tipo !== 'quests') throw new Error('Este tipo de conteúdo ainda não é suportado nesta versão da app.')
    if (!Array.isArray(file.conteudo) || file.conteudo.length === 0) throw new Error('O ficheiro não tem quests.')
    if (file.conteudo.length > 50) throw new Error('O ficheiro tem demasiadas quests (máximo 50).')

    const titles: string[] = []
    this.db.transaction(() => {
      for (const item of file.conteudo as Record<string, unknown>[]) {
        const quest = this.createQuest({ title: item.title, description: item.description, theme: item.theme })
        const qs = Array.isArray(item.questions) ? (item.questions as Record<string, unknown>[]).slice(0, 100) : []
        quest.questions = qs.map((x, i) => sanitizeQuestion(x, i))
        this.save(quest)
        titles.push(quest.title)
      }
    })()
    return { imported: titles.length, titles }
  }

  private importVerses(file: VanaFile): { imported: number; titles: string[] } {
    if (!Array.isArray(file.conteudo) || file.conteudo.length === 0) throw new Error('O ficheiro não tem versículos.')
    if (file.conteudo.length > 1000) throw new Error('O ficheiro tem demasiados versículos (máximo 1000).')
    const titles: string[] = []
    this.db.transaction(() => {
      for (const item of file.conteudo as Record<string, unknown>[]) {
        // No ficheiro vêm em snake_case (como na tabela); o upsert recebe camelCase.
        this.upsertVerse({
          bookId: item.book_id, chapter: item.chapter, verseStart: item.verse_start, verseEnd: item.verse_end,
          excerpt: item.excerpt, translation: item.translation, difficulty: item.difficulty, tags: item.tags,
        })
        const book = getBook(Number(item.book_id))
        titles.push(`${book?.name ?? '?'} ${item.chapter}:${item.verse_start}`)
      }
    })()
    return { imported: titles.length, titles }
  }
}
