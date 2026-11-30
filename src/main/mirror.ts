import { createHash } from 'crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'path'

// Đồng bộ ghi chú với một thư mục file .md (như kho của Obsidian), hai chiều:
//   app → thư mục: mỗi ghi chú một file <Notebook>/<Notebook con>/<Tiêu đề>.md
//   thư mục → app: sửa file bên ngoài (VS Code, Obsidian, git pull…) thì ghi chú cập nhật;
//                  thêm file .md mới thì có ghi chú mới; xoá file thì ghi chú vào Trash.
// An toàn:
//   - Không bao giờ xoá file: ghi chú bị bỏ (Trash, xoá, khoá) thì file được chuyển vào .trash/
//   - Ghi chú có khoá không bao giờ được ghi ra (renderer không gửi chúng)
//   - Mọi đường dẫn phải nằm trong thư mục đã chọn; bỏ qua symlink, thư mục ẩn, file > 5 MB
//   - Manifest (.inknote-mirror.json) nhớ nội dung đã ghi, để lần ghi của chính app không bị
//     coi là sửa từ bên ngoài. Hai bên cùng sửa: giữ bản trong app, bản bên ngoài lưu thành
//     "<tên> (conflict <thời gian>).md" bên cạnh.

export interface DesiredNote {
  id: string
  /** Đường dẫn tương đối, dùng "/" */
  rel: string
  content: string
  updatedAt: number
}

export type MirrorEvent =
  | { kind: 'changed'; id: string; content: string }
  | { kind: 'deleted'; id: string }
  | { kind: 'created'; rel: string; content: string }

interface Entry {
  rel: string
  hash: string
  /** updatedAt của ghi chú lúc ghi file */
  noteAt: number
}
interface Manifest {
  v: 1
  notes: Record<string, Entry>
}

const MANIFEST = '.inknote-mirror.json'
const MAX = 5 * 1024 * 1024
const hash = (s: string): string => createHash('sha1').update(s).digest('hex')

function inside(base: string, rel: string): string | null {
  const full = resolve(base, rel)
  const root = resolve(base)
  return full.startsWith(root + sep) ? full : null
}

function loadManifest(base: string): Manifest {
  try {
    const m = JSON.parse(readFileSync(join(base, MANIFEST), 'utf8')) as Manifest
    if (m && m.v === 1 && m.notes && typeof m.notes === 'object') return m
  } catch {
    // chưa có hoặc hỏng: bắt đầu lại
  }
  return { v: 1, notes: {} }
}
function saveManifest(base: string, m: Manifest): void {
  const tmp = join(base, `${MANIFEST}.tmp`)
  writeFileSync(tmp, JSON.stringify(m), 'utf8')
  renameSync(tmp, join(base, MANIFEST))
}

function readText(full: string): string | null {
  try {
    const st = lstatSync(full)
    if (!st.isFile() || st.size > MAX) return null
    return readFileSync(full, 'utf8')
  } catch {
    return null
  }
}

function writeText(full: string, content: string): void {
  mkdirSync(dirname(full), { recursive: true })
  const tmp = `${full}.inknote-tmp`
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, full)
}

/** Chuyển file vào .trash/ (giữ cây thư mục; trùng tên thì thêm thời gian) */
function toTrash(base: string, rel: string): void {
  const from = inside(base, rel)
  if (!from || !existsSync(from)) return
  let to = inside(base, join('.trash', rel))
  if (!to) return
  if (existsSync(to)) to = to.replace(/\.md$/i, ` ${Date.now()}.md`)
  mkdirSync(dirname(to), { recursive: true })
  renameSync(from, to)
}

/** Mọi file .md trong thư mục (bỏ thư mục ẩn như .trash, .git, .obsidian; bỏ symlink) */
function listMarkdown(base: string): string[] {
  const out: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 12) return
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (name.startsWith('.') || name === 'node_modules') continue
      const full = join(dir, name)
      let st
      try {
        st = lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) walk(full, depth + 1)
      else if (st.isFile() && extname(name).toLowerCase() === '.md' && !name.endsWith('.inknote-tmp')) out.push(relative(base, full).split(sep).join('/'))
    }
  }
  walk(base, 0)
  return out
}

/**
 * Một lượt đồng bộ. `desired`: các ghi chú nên có trong thư mục (renderer đã bỏ ghi chú khoá / Trash).
 * Trả về những gì đổi từ bên ngoài để renderer áp vào app.
 */
export function syncMirror(base: string, desired: DesiredNote[]): MirrorEvent[] {
  if (!existsSync(base) || !statSync(base).isDirectory()) throw new Error('The sync folder is missing.')
  const m = loadManifest(base)
  const events: MirrorEvent[] = []
  const want = new Map(desired.filter((d) => inside(base, d.rel)).map((d) => [d.id, d]))
  const taken = new Set<string>()

  // 1. Ghi chú đã có file: xem file có bị sửa / xoá bên ngoài không, rồi ghi bản mới của app
  for (const [id, entry] of Object.entries(m.notes)) {
    const full = inside(base, entry.rel)
    const d = want.get(id)
    const onDisk = full ? readText(full) : null
    if (onDisk === null) {
      // File không còn: ghi chú vẫn còn trong app mà chưa sửa gì từ lần ghi trước → vào Trash
      if (d && d.updatedAt <= entry.noteAt) {
        events.push({ kind: 'deleted', id })
        want.delete(id)
      }
      delete m.notes[id]
      continue
    }
    const external = hash(onDisk) !== entry.hash
    if (!d) {
      // Ghi chú bị bỏ trong app (Trash, xoá, khoá): chuyển file vào .trash (không xoá)
      if (!external) toTrash(base, entry.rel)
      delete m.notes[id]
      continue
    }
    const appChanged = d.updatedAt > entry.noteAt
    if (external && !appChanged) {
      // Chỉ bên ngoài sửa: đưa vào app
      events.push({ kind: 'changed', id, content: onDisk })
      m.notes[id] = { ...entry, hash: hash(onDisk) }
      taken.add(entry.rel.toLowerCase())
      want.delete(id)
      continue
    }
    if (external && appChanged && onDisk !== d.content) {
      // Hai bên cùng sửa: giữ bản của app, lưu bản bên ngoài thành file conflict
      const t = new Date()
      const p2 = (n: number): string => String(n).padStart(2, '0')
      const stamp = `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())} ${p2(t.getHours())}.${p2(t.getMinutes())}`
      const conflict = inside(base, entry.rel.replace(/\.md$/i, ` (conflict ${stamp}).md`))
      if (conflict) writeText(conflict, onDisk)
    }
    // Đổi tên / chuyển notebook: đổi tên file (không để lại file cũ)
    let rel = entry.rel
    if (d.rel !== entry.rel) {
      const to = inside(base, uniqueRel(base, d.rel, taken))
      if (to && full) {
        mkdirSync(dirname(to), { recursive: true })
        renameSync(full, to)
        rel = relative(base, to).split(sep).join('/')
      }
    }
    const target = inside(base, rel)!
    if (hash(d.content) !== hash(readText(target) ?? '')) writeText(target, d.content)
    m.notes[id] = { rel, hash: hash(d.content), noteAt: d.updatedAt }
    taken.add(rel.toLowerCase())
    want.delete(id)
  }

  // 2. File .md mới trong thư mục (chưa thuộc ghi chú nào): báo để renderer tạo ghi chú
  const known = new Set(Object.values(m.notes).map((e) => e.rel.toLowerCase()))
  for (const rel of listMarkdown(base)) {
    if (known.has(rel.toLowerCase()) || /\(conflict \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\)\.md$/.test(rel)) continue
    const content = readText(join(base, rel))
    if (content === null) continue
    // Chính là file của một ghi chú sắp ghi lần đầu (cùng đường dẫn, cùng nội dung): nhận luôn
    const match = [...want.values()].find((d) => d.rel.toLowerCase() === rel.toLowerCase())
    if (match && match.content === content) {
      m.notes[match.id] = { rel, hash: hash(content), noteAt: match.updatedAt }
      want.delete(match.id)
      taken.add(rel.toLowerCase())
      continue
    }
    events.push({ kind: 'created', rel, content })
    taken.add(rel.toLowerCase())
  }

  // 3. Ghi chú chưa có file: ghi lần đầu
  for (const d of want.values()) {
    const rel = uniqueRel(base, d.rel, taken)
    const full = inside(base, rel)
    if (!full) continue
    writeText(full, d.content)
    m.notes[d.id] = { rel, hash: hash(d.content), noteAt: d.updatedAt }
    taken.add(rel.toLowerCase())
  }

  saveManifest(base, m)
  return events
}

/** Ghi chú vừa tạo từ file mới: ghi nhận file đó là của ghi chú này */
export function adoptMirrorFile(base: string, id: string, rel: string, content: string, noteAt: number): void {
  if (!inside(base, rel)) return
  const m = loadManifest(base)
  m.notes[id] = { rel, hash: hash(content), noteAt }
  saveManifest(base, m)
}

/** Đường dẫn chưa ai dùng: "Tên.md", "Tên 2.md"… (không phân biệt hoa thường, như macOS) */
function uniqueRel(_base: string, rel: string, taken: Set<string>): string {
  const ext = extname(rel)
  const stem = rel.slice(0, rel.length - ext.length)
  let out = rel
  let i = 2
  while (taken.has(out.toLowerCase())) out = `${stem} ${i++}${ext}`
  return out
}

export const mirrorTitleOf = (rel: string): string => basename(rel, extname(rel))
