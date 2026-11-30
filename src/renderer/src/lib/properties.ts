import yaml from 'js-yaml'

// Properties: thuộc tính có kiểu của ghi chú, lưu thành front matter YAML ở đầu nội dung
// (giống Obsidian), nên backup, lịch sử, xuất file, MCP… đều mang theo mà không cần gì thêm.
//
//   ---
//   due: 2026-12-10
//   client: Laboro
//   priority: 2
//   done: false
//   people: [An, Bình]
//   ---

// Dấu --- đóng phải nằm riêng một dòng
export const FRONT_MATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

export type PropType = 'text' | 'number' | 'checkbox' | 'date' | 'datetime' | 'list'
export type PropValue = string | number | boolean | string[] | null
export type Props = Record<string, PropValue>

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/

/** Khối front matter ở đầu nội dung: phần YAML, độ dài (ký tự) và số dòng */
// Ghi chú mở đầu bằng đường kẻ ngang (---) rồi có thêm một --- ở dưới không phải là Properties:
// chỉ tính khi phần giữa đọc được thành YAML dạng khoá: giá trị (hoặc rỗng).
let cacheKey = ''
let cacheVal: { yaml: string; length: number; lines: number } | null = null
export function frontMatterOf(body: string): { yaml: string; length: number; lines: number } | null {
  const m = FRONT_MATTER.exec(body)
  if (!m) return null
  if (m[0] === cacheKey) return cacheVal
  const yamlText = m[1] ?? ''
  let ok = false
  try {
    const data = yaml.load(yamlText)
    ok = data === null || data === undefined || (typeof data === 'object' && !Array.isArray(data) && !(data instanceof Date))
  } catch {
    ok = false
  }
  cacheKey = m[0]
  cacheVal = ok ? { yaml: yamlText, length: m[0].length, lines: m[0].replace(/\r?\n$/, '').split('\n').length } : null
  return cacheVal
}

const pad = (n: number): string => String(n).padStart(2, '0')
const dateText = (d: Date): string => {
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  return d.getUTCHours() || d.getUTCMinutes() ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day
}

function clean(v: unknown): PropValue {
  if (v === null || v === undefined) return null
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  // js-yaml đọc 2026-12-10 thành Date: giữ lại dạng chữ
  if (v instanceof Date) return dateText(v)
  if (Array.isArray(v)) return v.map((x) => (x instanceof Date ? dateText(x) : typeof x === 'object' && x ? JSON.stringify(x) : String(x)))
  return JSON.stringify(v)
}

/** Đọc thuộc tính; YAML hỏng hoặc không phải dạng khoá: giá trị thì trả về null */
export function readProps(body: string): Props | null {
  const fm = frontMatterOf(body)
  if (!fm) return {}
  try {
    const data = yaml.load(fm.yaml)
    if (data === null || data === undefined) return {}
    if (typeof data !== 'object' || Array.isArray(data)) return null
    const out: Props = {}
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) out[k] = clean(v)
    return out
  } catch {
    return null
  }
}

export function typeOf(v: PropValue): PropType {
  if (Array.isArray(v)) return 'list'
  if (typeof v === 'boolean') return 'checkbox'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'string' && DATE.test(v)) return 'date'
  if (typeof v === 'string' && DATETIME.test(v)) return 'datetime'
  return 'text'
}

/** Đổi giá trị sang kiểu khác (khi người dùng chọn kiểu mới) */
export function convert(v: PropValue, to: PropType): PropValue {
  const text = Array.isArray(v) ? v.join(', ') : v === null ? '' : String(v)
  switch (to) {
    case 'list':
      return Array.isArray(v) ? v : text ? text.split(',').map((x) => x.trim()).filter(Boolean) : []
    case 'checkbox':
      return v === true || text === 'true' || text === 'yes'
    case 'number': {
      const n = Number(text)
      return text && Number.isFinite(n) ? n : null
    }
    case 'date':
      return DATE.test(text.slice(0, 10)) ? text.slice(0, 10) : ''
    case 'datetime':
      return DATE.test(text.slice(0, 10)) ? `${text.slice(0, 10)} ${DATETIME.test(text) ? text.slice(11, 16) : '09:00'}` : ''
    default:
      return text
  }
}

function dump(props: Props): string {
  const lines: string[] = []
  for (const [key, v] of Object.entries(props)) {
    const k = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]*$/u.test(key) && !/ $/.test(key) ? key : JSON.stringify(key)
    if (Array.isArray(v)) {
      lines.push(v.length ? `${k}:\n${v.map((x) => `  - ${scalar(x)}`).join('\n')}` : `${k}: []`)
    } else lines.push(`${k}: ${v === null ? '' : typeof v === 'string' ? scalar(v) : String(v)}`)
  }
  return lines.join('\n')
}

/** Chuỗi YAML: để trơn khi an toàn (kể cả ngày), không thì đặt trong ngoặc kép */
function scalar(s: string): string {
  if (s === '') return '""'
  if (DATE.test(s) || DATETIME.test(s)) return s
  const plain = yaml.dump(s, { lineWidth: -1 }).trimEnd()
  return plain
}

/** Ghi lại thuộc tính vào nội dung (thay khối front matter cũ; không còn thuộc tính nào thì bỏ khối) */
export function writeProps(body: string, props: Props): string {
  const fm = frontMatterOf(body)
  const rest = fm ? body.slice(fm.length) : body
  if (!Object.keys(props).length) return rest.replace(/^\n/, '')
  return `---\n${dump(props)}\n---\n${fm ? rest : rest ? `\n${rest}` : ''}`
}

/** Đổi một thuộc tính (value === undefined: xoá thuộc tính) */
export function setProp(body: string, key: string, value: PropValue | undefined, rename?: string): string | null {
  const props = readProps(body)
  if (!props) return null
  const next: Props = {}
  let placed = false
  for (const [k, v] of Object.entries(props)) {
    if (k === key) {
      placed = true
      if (value !== undefined) next[rename ?? k] = value
    } else next[k] = v
  }
  if (!placed && value !== undefined) next[rename ?? key] = value
  return writeProps(body, next)
}

/** Nội dung để hiển thị: thay khối front matter bằng các dòng trống (giữ đúng số dòng cho data-source-line) */
export function blankFrontMatter(body: string): string {
  const fm = frontMatterOf(body)
  return fm ? '\n'.repeat(fm.lines) + body.slice(fm.length) : body
}

/** Giá trị dạng chữ để hiện trong bảng / so sánh */
export function propText(v: PropValue | undefined): string {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.join(', ')
  return String(v)
}

/** Tên gọi khác của ghi chú (thuộc tính `aliases` hoặc `alias`: danh sách hoặc chữ, phân cách bằng dấu phẩy) */
export function aliasesOf(body: string): string[] {
  if (!body.startsWith('---')) return []
  const p = readProps(body)
  if (!p) return []
  const v = p.aliases ?? p.alias ?? p.Aliases
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))]
}
