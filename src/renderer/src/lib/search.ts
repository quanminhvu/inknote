import { getStatuses } from './statuses'
import type { Book, Note, NoteStatus, Tag } from './types'
import { readProps } from './properties'

// Cú pháp tìm kiếm:
//   từ khóa            tìm trong tiêu đề và nội dung
//   "cụm từ chính xác"
//   title:x  body:x    giới hạn theo trường
//   book:x  tag:x  status:x
//   -x                 loại trừ (dùng được với mọi dạng ở trên)

type Field = 'any' | 'title' | 'body' | 'book' | 'tag' | 'status' | 'line' | 'section' | 'task' | 'task-todo' | 'task-done' | 'regex' | 'prop'

interface Term {
  field: Field
  value: string
  negate: boolean
  /** line: / section: / task…: — các từ phải cùng nằm trong một dòng / một mục / một task */
  words?: string[]
  regex?: RegExp
  /** [key] hoặc [key:value] */
  key?: string
}

export interface SearchContext {
  books: Record<string, Book>
  tags: Record<string, Tag>
}

const FIELDS = ['book', 'tag', 'status', 'title', 'body', 'line', 'section', 'task', 'task-todo', 'task-done']

/**
 * Cú pháp thêm (giống Obsidian):
 *   line:(a b)      a và b cùng một dòng        section:(a b)  cùng một mục (giữa hai heading)
 *   task:x          trong một task              task-todo:x / task-done:x  task chưa xong / đã xong
 *   /regex/         biểu thức chính quy (không phân biệt hoa thường)
 *   [due]           có thuộc tính due           [client:laboro]  thuộc tính chứa “laboro”
 */
export function parseQuery(query: string): Term[] {
  const terms: Term[] = []
  let i = 0
  const q = query
  while (i < q.length) {
    if (/\s/.test(q[i])) {
      i++
      continue
    }
    let negate = false
    if (q[i] === '-' && i + 1 < q.length && !/\s/.test(q[i + 1])) {
      negate = true
      i++
    }
    // /regex/
    if (q[i] === '/') {
      const end = q.indexOf('/', i + 1)
      // Chỉ là regex khi dấu / đóng đứng cuối từ (để "/api/users" vẫn là chữ thường)
      if (end > i + 1 && (end + 1 >= q.length || /\s/.test(q[end + 1]))) {
        try {
          terms.push({ field: 'regex', value: q.slice(i + 1, end), negate, regex: new RegExp(q.slice(i + 1, end), 'im') })
        } catch {
          // regex sai: coi như chữ thường
          terms.push({ field: 'any', value: q.slice(i, end + 1).toLowerCase(), negate })
        }
        i = end + 1
        continue
      }
    }
    // [key] / [key:value]
    if (q[i] === '[') {
      const end = q.indexOf(']', i + 1)
      if (end > i + 1) {
        const inner = q.slice(i + 1, end)
        const c = inner.indexOf(':')
        const key = (c < 0 ? inner : inner.slice(0, c)).trim()
        const value = c < 0 ? '' : inner.slice(c + 1).trim().replace(/^"(.*)"$/, '$1').toLowerCase()
        if (key) terms.push({ field: 'prop', key, value, negate })
        i = end + 1
        continue
      }
    }
    // field:… với giá trị "…", (…), hoặc một từ
    const fm = /^([a-z-]+):/i.exec(q.slice(i))
    let field: Field = 'any'
    if (fm && FIELDS.includes(fm[1].toLowerCase())) {
      field = fm[1].toLowerCase() as Field
      i += fm[0].length
    }
    let raw = ''
    if (q[i] === '"') {
      const end = q.indexOf('"', i + 1)
      raw = end < 0 ? q.slice(i + 1) : q.slice(i + 1, end)
      i = end < 0 ? q.length : end + 1
    } else if (q[i] === '(' && (field === 'line' || field === 'section' || field.startsWith('task'))) {
      const end = q.indexOf(')', i + 1)
      raw = end < 0 ? q.slice(i + 1) : q.slice(i + 1, end)
      i = end < 0 ? q.length : end + 1
    } else {
      const m = /^\S+/.exec(q.slice(i))
      raw = m ? m[0] : ''
      i += raw.length
    }
    const value = raw.toLowerCase().trim()
    if (!value) continue
    const grouped = field === 'line' || field === 'section' || field.startsWith('task')
    terms.push({ field, value, negate, ...(grouped ? { words: value.split(/\s+/).filter(Boolean) } : {}) })
  }
  return terms
}

const normalizeStatus = (s: string): string => s.toLowerCase().replace(/[\s_-]/g, '')

function statusMatches(status: NoteStatus, value: string): boolean {
  return normalizeStatus(status) === normalizeStatus(value) ||
    getStatuses().some((s) => s.id === status && normalizeStatus(s.label) === normalizeStatus(value))
}

const TASK = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/

function sectionsOf(body: string): string[] {
  const out: string[] = []
  let cur: string[] = []
  for (const line of body.split('\n')) {
    if (/^#{1,6}\s/.test(line) && cur.length) {
      out.push(cur.join('\n'))
      cur = []
    }
    cur.push(line)
  }
  out.push(cur.join('\n'))
  return out
}

function termMatches(note: Note, term: Term, ctx: SearchContext): boolean {
  const all = (text: string): boolean => term.words!.every((w) => text.includes(w))
  switch (term.field) {
    case 'title':
      return note.title.toLowerCase().includes(term.value)
    case 'body':
      return note.body.toLowerCase().includes(term.value)
    case 'book':
      return (ctx.books[note.bookId]?.name ?? '').toLowerCase().includes(term.value)
    case 'tag':
      return note.tags.some((id) => (ctx.tags[id]?.name ?? '').toLowerCase() === term.value)
    case 'status':
      return statusMatches(note.status, term.value)
    case 'line':
      return note.body.toLowerCase().split('\n').some(all)
    case 'section':
      return sectionsOf(note.body.toLowerCase()).some(all)
    case 'task':
    case 'task-todo':
    case 'task-done':
      return note.body.split('\n').some((l) => {
        const m = TASK.exec(l)
        if (!m) return false
        const done = m[1] !== ' '
        if ((term.field === 'task-todo' && done) || (term.field === 'task-done' && !done)) return false
        return all(m[2].toLowerCase())
      })
    case 'regex':
      return term.regex!.test(note.title) || term.regex!.test(note.body)
    case 'prop': {
      const props = note.body.startsWith('---') ? readProps(note.body) : null
      if (!props) return false
      const key = Object.keys(props).find((k) => k.toLowerCase() === term.key!.toLowerCase())
      if (!key) return false
      const v = props[key]
      if (!term.value) return v !== null && v !== '' && !(Array.isArray(v) && !v.length)
      return (Array.isArray(v) ? v.join(' ') : String(v ?? '')).toLowerCase().includes(term.value)
    }
    default:
      return note.title.toLowerCase().includes(term.value) || note.body.toLowerCase().includes(term.value)
  }
}

export function matchesQuery(note: Note, terms: Term[], ctx: SearchContext): boolean {
  return terms.every((term) => termMatches(note, term, ctx) !== term.negate)
}

/** Các từ khóa dương dùng để tô sáng kết quả trong danh sách. */
export function highlightWords(terms: Term[]): string[] {
  return terms.flatMap((t) => (t.negate ? [] : t.field === 'any' || t.field === 'title' || t.field === 'body' ? [t.value] : t.words ?? []))
}
