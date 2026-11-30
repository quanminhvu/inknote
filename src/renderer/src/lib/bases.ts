import yaml from 'js-yaml'
import type { Book, Note, Tag } from './types'
import { matchesQuery, parseQuery } from './search'
import { propText, readProps, type PropValue, type Props } from './properties'
import { evalFormula, parseFormula, type FValue } from './formula'

// Bases: xem một nhóm ghi chú như cơ sở dữ liệu (bảng / thẻ), mỗi cột là một thuộc tính.
// Viết trong ghi chú bằng khối:
//
//   ```base
//   from: book:Laboro -status:completed project=Laboro priority>=2
//         (cú pháp tìm kiếm của Inknote, cộng điều kiện theo thuộc tính; bỏ trống = mọi ghi chú)
//   view: table                            # table | cards
//   columns: [status, due, client, priority]
//   sort: due                              # thêm dấu - ở đầu để xếp giảm dần
//   limit: 100
//   formulas:                              # cột công thức (lib/formula.ts), dùng tên trong columns
//     late: due < today() && !done
//     cost: hours * rate
//   ```

export interface BaseSpec {
  from: string
  view: 'table' | 'cards'
  columns: string[] | null
  sort: { key: string; desc: boolean } | null
  limit: number
  /** Cột công thức: tên → biểu thức (lib/formula.ts) */
  formulas: Record<string, string>
}

/** Cột có sẵn (không phải thuộc tính trong front matter) */
export const BUILTIN = ['title', 'notebook', 'status', 'tags', 'tasks', 'updated', 'created'] as const
export type Builtin = (typeof BUILTIN)[number]
export const isBuiltin = (k: string): k is Builtin => (BUILTIN as readonly string[]).includes(k)

export function parseBase(src: string): BaseSpec | string {
  // Dòng `from:` đọc thô (câu tìm thường có dấu : và ngoặc kép, YAML không đọc được)
  let from = ''
  src = src.replace(/^from:[ \t]*(.*)$/m, (_all, v: string) => {
    from = v.trim().replace(/[ \t]+#.*$/, '')
    const q = /^(['"])(.*)\1$/.exec(from)
    if (q) from = q[2]
    return ''
  })
  let data: unknown
  try {
    data = src.trim() ? yaml.load(src) : {}
  } catch (err) {
    return `Can’t read this base: ${(err as Error).message.split('\n')[0]}`
  }
  if (data === null || data === undefined) data = {}
  if (typeof data !== 'object' || Array.isArray(data)) return 'A base is a list of settings like “from: tag:project”.'
  const d = data as Record<string, unknown>
  const cols = Array.isArray(d.columns) ? d.columns.map(String).filter(Boolean) : typeof d.columns === 'string' ? d.columns.split(',').map((x) => x.trim()).filter(Boolean) : null
  const sortRaw = typeof d.sort === 'string' ? d.sort.trim() : ''
  return {
    from,
    view: d.view === 'cards' ? 'cards' : 'table',
    columns: cols && cols.length ? cols : null,
    sort: sortRaw ? { key: sortRaw.replace(/^-/, ''), desc: sortRaw.startsWith('-') } : null,
    limit: typeof d.limit === 'number' && d.limit > 0 ? Math.min(1000, Math.floor(d.limit)) : 200,
    formulas:
      d.formulas && typeof d.formulas === 'object' && !Array.isArray(d.formulas)
        ? Object.fromEntries(Object.entries(d.formulas as Record<string, unknown>).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => [k, String(v)]))
        : {}
  }
}

export interface BaseRow {
  note: Note
  props: Props
}

/** Ghi chú khớp với `from` (bỏ Trash, ghi chú có khoá đang đóng và chính ghi chú chứa base) */
interface PropCond {
  key: string
  op: '=' | '!=' | '>' | '<' | '>=' | '<='
  value: string
}
// Điều kiện theo thuộc tính: project=Laboro  priority>=2  done=true  client!=""  due<2026-12-31
const COND = /(?<=^|\s)([\p{L}\p{N}_-]+)(!=|>=|<=|=|>|<)("[^"]*"|\S*)/gu

function splitConds(from: string): { query: string; conds: PropCond[] } {
  const conds: PropCond[] = []
  const query = from.replace(COND, (_all, key: string, op: PropCond['op'], raw: string) => {
    conds.push({ key, op, value: raw.replace(/^"(.*)"$/, '$1') })
    return ' '
  })
  return { query, conds }
}

function condMatches(props: Props, c: PropCond): boolean {
  const v = props[c.key]
  const text = propText(v)
  const has = v !== undefined && v !== null && text !== ''
  if (c.value === '') return c.op === '=' ? !has : c.op === '!=' ? has : false
  if (!has) return c.op === '!='
  const num = Number(c.value)
  const cmp = typeof v === 'number' && Number.isFinite(num) ? v - num : text.localeCompare(c.value, undefined, { numeric: true, sensitivity: 'base' })
  switch (c.op) {
    case '=':
      return Array.isArray(v) ? v.some((x) => x.toLowerCase() === c.value.toLowerCase()) : cmp === 0
    case '!=':
      return Array.isArray(v) ? !v.some((x) => x.toLowerCase() === c.value.toLowerCase()) : cmp !== 0
    case '>':
      return cmp > 0
    case '<':
      return cmp < 0
    case '>=':
      return cmp >= 0
    case '<=':
      return cmp <= 0
  }
}

export function baseRows(spec: BaseSpec, notes: Record<string, Note>, books: Record<string, Book>, tags: Record<string, Tag>, selfId?: string): BaseRow[] {
  const { query, conds } = splitConds(spec.from)
  const terms = parseQuery(query)
  const out: BaseRow[] = []
  for (const note of Object.values(notes)) {
    if (note.trashed || note._id === selfId || (note.locked && !note.body)) continue
    if (terms.length && !matchesQuery(note, terms, { books, tags })) continue
    const props = readProps(note.body) ?? {}
    if (!conds.every((c) => condMatches(props, c))) continue
    out.push({ note, props })
  }
  return out
}

/** Cột tự chọn khi base không ghi `columns`: các thuộc tính hay gặp nhất, rồi status */
export function autoColumns(rows: BaseRow[]): string[] {
  const count = new Map<string, number>()
  for (const r of rows) for (const k of Object.keys(r.props)) count.set(k, (count.get(k) ?? 0) + 1)
  const props = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k)
  return ['status', ...props.filter((k) => k !== 'status' && k !== 'title'), 'updated']
}

/** Giá trị để sắp xếp / so sánh */
export function sortValue(row: BaseRow, key: string, books: Record<string, Book>, statusLabel: (id: string) => string): string | number {
  switch (key) {
    case 'title':
      return (row.note.title || 'Untitled').toLowerCase()
    case 'notebook':
      return (books[row.note.bookId]?.name ?? '').toLowerCase()
    case 'status':
      return statusLabel(row.note.status).toLowerCase()
    case 'updated':
      return row.note.updatedAt
    case 'created':
      return row.note.createdAt
    case 'tags':
      return row.note.tags.length
    case 'tasks': {
      const t = taskCount(row.note.body)
      return t.total ? t.done / t.total : -1
    }
    default: {
      const v: PropValue | undefined = row.props[key]
      if (typeof v === 'number') return v
      if (typeof v === 'boolean') return v ? 1 : 0
      return propText(v).toLowerCase()
    }
  }
}

export function sortRows(rows: BaseRow[], sort: { key: string; desc: boolean } | null, books: Record<string, Book>, statusLabel: (id: string) => string, formula?: (row: BaseRow, key: string) => string | number | undefined): BaseRow[] {
  if (!sort) return [...rows].sort((a, b) => b.note.updatedAt - a.note.updatedAt)
  // Cột công thức: `formula` trả về giá trị để sắp xếp; undefined = không phải cột công thức
  const value = (r: BaseRow): string | number => formula?.(r, sort.key) ?? sortValue(r, sort.key, books, statusLabel)
  return [...rows].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    // Ô trống luôn nằm cuối
    if (x === '' && y !== '') return 1
    if (y === '' && x !== '') return -1
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
    return sort.desc ? -c : c
  })
}

export function taskCount(body: string): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const m of body.matchAll(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/gm)) {
    total++
    if (m[1] !== ' ') done++
  }
  return { done, total }
}

/** Khối base mẫu để chèn */
export function baseTemplate(from: string): string {
  return '```base\nfrom: ' + from + '\nview: table\n# columns: [status, due, client]\n# sort: -updated\n```\n'
}

// ── Cột công thức ──

type Parsed = ReturnType<typeof parseFormula>
const parsedCache = new Map<string, Parsed | Error>()
export function compileFormula(src: string): Parsed | Error {
  let p = parsedCache.get(src)
  if (!p) {
    try {
      p = parseFormula(src)
    } catch (err) {
      p = err as Error
    }
    if (parsedCache.size > 500) parsedCache.clear()
    parsedCache.set(src, p)
  }
  return p
}

const dayOf = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Giá trị của một tên trong công thức: cột có sẵn, hoặc thuộc tính của ghi chú */
export function formulaGetter(row: BaseRow, books: Record<string, Book>, tags: Record<string, Tag>, statusLabel: (id: string) => string): (name: string) => FValue {
  return (name) => {
    switch (name) {
      case 'title':
        return row.note.title || 'Untitled'
      case 'notebook':
        return books[row.note.bookId]?.name ?? ''
      case 'status':
        return statusLabel(row.note.status)
      case 'tags':
        return row.note.tags.map((id) => tags[id]?.name).filter((x): x is string => !!x)
      case 'updated':
        return dayOf(row.note.updatedAt)
      case 'created':
        return dayOf(row.note.createdAt)
      case 'tasksDone':
        return taskCount(row.note.body).done
      case 'tasksTotal':
        return taskCount(row.note.body).total
    }
    if (name in row.props) return row.props[name] ?? null
    const key = Object.keys(row.props).find((k) => k.toLowerCase() === name.toLowerCase())
    return key ? (row.props[key] ?? null) : null
  }
}

/** Tính công thức cho một dòng; lỗi thì trả về Error */
export function runFormula(src: string, row: BaseRow, books: Record<string, Book>, tags: Record<string, Tag>, statusLabel: (id: string) => string): FValue | Error {
  const f = compileFormula(src)
  if (f instanceof Error) return f
  try {
    return evalFormula(f, formulaGetter(row, books, tags, statusLabel))
  } catch (err) {
    return err as Error
  }
}
