// Công thức cho cột của Base (không dùng eval: tự đọc và tính biểu thức).
//
//   price * qty                          số học: + - * / %
//   due < today()                        so sánh: == != < > <= >=  (ngày dạng 2026-12-10 so như ngày)
//   if(done, "✓", daysUntil(due) + " days")
//   priority >= 2 && !done               và / hoặc / phủ định: && || !
//   "Hi " + client                       nối chữ
//   round(hours / 8, 1)   min(a, b)   max(a, b)   abs(x)   len(tags)
//   lower(x)  upper(x)  contains(people, "An")  daysUntil(due)  daysSince(created)  today()  now()
//
// Tên trong công thức là tên thuộc tính của ghi chú, hoặc cột có sẵn: title, notebook, status, tags,
// updated, created, tasksDone, tasksTotal. Tên có dấu cách: viết trong ngoặc `[due date]`.

export type FValue = string | number | boolean | null | string[]

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string }

function lex(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(src.slice(i))!
      out.push({ t: 'num', v: Number(m[0]) })
      i += m[0].length
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      let s = ''
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) j++
        s += src[j++]
      }
      if (j >= src.length) throw new Error('A text in quotes is not closed')
      out.push({ t: 'str', v: s })
      i = j + 1
      continue
    }
    if (c === '[') {
      const j = src.indexOf(']', i)
      if (j < 0) throw new Error('A [name] is not closed')
      out.push({ t: 'id', v: src.slice(i + 1, j).trim() })
      i = j + 1
      continue
    }
    const id = /^[\p{L}_][\p{L}\p{N}_-]*/u.exec(src.slice(i))
    if (id) {
      out.push({ t: 'id', v: id[0] })
      i += id[0].length
      continue
    }
    const op = /^(==|!=|<=|>=|&&|\|\||[-+*/%<>!(),])/.exec(src.slice(i))
    if (!op) throw new Error(`Unexpected “${c}”`)
    out.push({ t: 'op', v: op[0] })
    i += op[0].length
  }
  return out
}

type Node =
  | { k: 'lit'; v: FValue }
  | { k: 'var'; name: string }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] }

const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 }

export function parseFormula(src: string): Node {
  const toks = lex(src)
  let p = 0
  const peek = (): Tok | undefined => toks[p]
  const isOp = (v: string): boolean => peek()?.t === 'op' && peek()!.v === v
  const expect = (v: string): void => {
    if (!isOp(v)) throw new Error(`Expected “${v}”`)
    p++
  }
  const primary = (): Node => {
    const t = toks[p++]
    if (!t) throw new Error('The formula ends too early')
    if (t.t === 'num' || t.t === 'str') return { k: 'lit', v: t.v }
    if (t.t === 'op' && (t.v === '-' || t.v === '!')) return { k: 'un', op: t.v, a: unary() }
    if (t.t === 'op' && t.v === '(') {
      const e = expr(0)
      expect(')')
      return e
    }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true' }
      if (t.v === 'null') return { k: 'lit', v: null }
      if (isOp('(')) {
        p++
        const args: Node[] = []
        if (!isOp(')')) {
          do args.push(expr(0))
          while (isOp(',') && ++p)
        }
        expect(')')
        return { k: 'call', fn: t.v.toLowerCase(), args }
      }
      return { k: 'var', name: t.v }
    }
    throw new Error(`Unexpected “${t.v}”`)
  }
  const unary = (): Node => primary()
  const expr = (min: number): Node => {
    let left = unary()
    for (;;) {
      const t = peek()
      if (t?.t !== 'op' || !(t.v in PREC) || PREC[t.v] < min) return left
      p++
      const right = expr(PREC[t.v] + 1)
      left = { k: 'bin', op: t.v, a: left, b: right }
    }
  }
  const out = expr(0)
  if (p < toks.length) throw new Error(`Unexpected “${(toks[p] as { v: unknown }).v}”`)
  return out
}

const DATE = /^\d{4}-\d{2}-\d{2}/
const DAY = 86_400_000
const toTime = (v: FValue): number | null => (typeof v === 'string' && DATE.test(v) ? new Date(v.length === 10 ? `${v}T00:00` : v.replace(' ', 'T')).getTime() : typeof v === 'number' ? v : null)
const truthy = (v: FValue): boolean => (Array.isArray(v) ? v.length > 0 : !!v)
const num = (v: FValue): number => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : Array.isArray(v) ? v.length : Number(v ?? 0))
const text = (v: FValue): string => (v === null ? '' : Array.isArray(v) ? v.join(', ') : String(v))
const pad = (n: number): string => String(n).padStart(2, '0')
const dayText = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const startOfToday = (): number => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function compare(a: FValue, b: FValue): number {
  const ta = toTime(a)
  const tb = toTime(b)
  if (typeof a === 'string' && typeof b === 'string' && ta !== null && tb !== null) return ta - tb
  if (typeof a === 'number' || typeof b === 'number') return num(a) - num(b)
  return text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: 'base' })
}

export function evalFormula(node: Node, get: (name: string) => FValue): FValue {
  const ev = (n: Node): FValue => evalFormula(n, get)
  switch (node.k) {
    case 'lit':
      return node.v
    case 'var':
      return get(node.name)
    case 'un':
      return node.op === '!' ? !truthy(ev(node.a)) : -num(ev(node.a))
    case 'bin': {
      if (node.op === '&&') return truthy(ev(node.a)) && truthy(ev(node.b))
      if (node.op === '||') return truthy(ev(node.a)) || truthy(ev(node.b))
      const a = ev(node.a)
      const b = ev(node.b)
      switch (node.op) {
        case '+':
          return typeof a === 'number' && typeof b === 'number' ? a + b : a === null && typeof b === 'number' ? b : typeof a === 'number' && b === null ? a : text(a) + text(b)
        case '-':
          return num(a) - num(b)
        case '*':
          return num(a) * num(b)
        case '/':
          return num(b) === 0 ? null : num(a) / num(b)
        case '%':
          return num(b) === 0 ? null : num(a) % num(b)
        case '==':
          return a === null || b === null ? a === b : compare(a, b) === 0
        case '!=':
          return a === null || b === null ? a !== b : compare(a, b) !== 0
        case '<':
          return a !== null && b !== null && compare(a, b) < 0
        case '>':
          return a !== null && b !== null && compare(a, b) > 0
        case '<=':
          return a !== null && b !== null && compare(a, b) <= 0
        default:
          return a !== null && b !== null && compare(a, b) >= 0
      }
    }
    case 'call': {
      const args = node.fn === 'if' ? [] : node.args.map(ev)
      const [x, y] = args
      switch (node.fn) {
        case 'if':
          return truthy(ev(node.args[0])) ? (node.args[1] ? ev(node.args[1]) : true) : node.args[2] ? ev(node.args[2]) : null
        case 'round': {
          const f = 10 ** Math.max(0, Math.min(10, num(y ?? 0)))
          return Math.round(num(x) * f) / f
        }
        case 'min':
          return args.length ? Math.min(...args.map(num)) : null
        case 'max':
          return args.length ? Math.max(...args.map(num)) : null
        case 'abs':
          return Math.abs(num(x))
        case 'len':
          return Array.isArray(x) ? x.length : text(x).length
        case 'lower':
          return text(x).toLowerCase()
        case 'upper':
          return text(x).toUpperCase()
        case 'contains':
          return Array.isArray(x) ? x.some((i) => i.toLowerCase() === text(y).toLowerCase()) : text(x).toLowerCase().includes(text(y).toLowerCase())
        case 'today':
          return dayText(Date.now())
        case 'now': {
          const d = new Date()
          return `${dayText(d.getTime())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
        }
        case 'daysuntil': {
          const t = toTime(x)
          return t === null ? null : Math.round((new Date(dayText(t) + 'T00:00').getTime() - startOfToday()) / DAY)
        }
        case 'dayssince': {
          const t = toTime(x)
          return t === null ? null : Math.round((startOfToday() - new Date(dayText(t) + 'T00:00').getTime()) / DAY)
        }
        default:
          throw new Error(`Unknown function ${node.fn}()`)
      }
    }
  }
}

/** Kết quả để hiện trong ô */
export function formulaText(v: FValue): string {
  if (v === null) return ''
  if (typeof v === 'boolean') return v ? '✓' : ''
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)
  return text(v)
}
