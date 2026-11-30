import { useStore } from './store'
import type { Book, Note } from './types'

// Đồng bộ ghi chú với một thư mục file .md (Preferences → Backup → Sync to a Folder).
// Renderer tính danh sách file nên có; main (src/main/mirror.ts) ghi file, phát hiện file bị sửa /
// thêm / xoá bên ngoài và báo lại để áp vào app. Ghi chú có khoá và ghi chú trong Trash không được ghi ra.

const BAD = /[\\/:*?"<>|\u0000-\u001f]/g
/** Tên file / thư mục an toàn trên macOS, Windows, Linux */
export function safeSegment(name: string): string {
  const s = name.replace(BAD, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 120)
  return s || 'Untitled'
}

function bookPath(books: Record<string, Book>, id: string): string[] {
  const out: string[] = []
  let cur: Book | undefined = books[id]
  for (let i = 0; cur && i < 20; i++) {
    out.unshift(safeSegment(cur.name))
    cur = cur.parentId ? books[cur.parentId] : undefined
  }
  return out
}

/** File nên có cho mỗi ghi chú: <Notebook>/<Notebook con>/<Tiêu đề>.md (trùng tên thì thêm số) */
export function desiredFiles(notes: Record<string, Note>, books: Record<string, Book>): { id: string; rel: string; content: string; updatedAt: number }[] {
  const list = Object.values(notes)
    .filter((n) => !n.trashed && !n.locked)
    .sort((a, b) => a.createdAt - b.createdAt)
  const used = new Set<string>()
  return list.map((n) => {
    const dir = bookPath(books, n.bookId).join('/')
    const stem = `${dir ? `${dir}/` : ''}${safeSegment(n.title || 'Untitled')}`
    let rel = `${stem}.md`
    for (let i = 2; used.has(rel.toLowerCase()); i++) rel = `${stem} ${i}.md`
    used.add(rel.toLowerCase())
    return { id: n._id, rel, content: n.body, updatedAt: n.updatedAt }
  })
}

/** Notebook theo đường dẫn thư mục (tạo nếu chưa có) */
function bookForPath(parts: string[]): string {
  const s = useStore.getState()
  if (!parts.length) return s.bookForNewNote()
  let parent: string | null = null
  for (const part of parts) {
    const books = Object.values(useStore.getState().books)
    const found = books.find((b) => b.parentId === parent && safeSegment(b.name).toLowerCase() === part.toLowerCase())
    parent = found ? found._id : useStore.getState().createBook(part, parent)
  }
  return parent!
}

let running = false
let again = false
let lastError = ''

/** Một lượt đồng bộ (không chạy chồng lên nhau) */
export async function syncMirrorNow(): Promise<void> {
  const api = window.inknote?.mirror
  if (!api) return
  if (running) {
    again = true
    return
  }
  running = true
  try {
    const s = useStore.getState()
    s.flush()
    const res = await api.sync(desiredFiles(s.notes, s.books))
    if ('error' in res) {
      if (res.error !== 'off' && res.error !== lastError) s.showNotice(`Folder sync: ${res.error}`, 'error')
      lastError = res.error
      return
    }
    lastError = ''
    // Nhiều file biến mất cùng lúc (iCloud dọn bớt file, git checkout, ổ đĩa chưa gắn…): không đưa
    // các ghi chú đó vào Trash; lượt sau sẽ ghi lại file từ app.
    const gone = res.events.filter((e) => e.kind === 'deleted').length
    const massDelete = gone > 5
    if (massDelete) s.showNotice(`${gone} files are missing from the sync folder. Their notes were kept and the files will be written again.`, 'error')
    for (const ev of res.events) {
      const st = useStore.getState()
      if (ev.kind === 'changed') {
        if (st.notes[ev.id] && st.notes[ev.id].body !== ev.content) st.updateNote(ev.id, { body: ev.content })
      } else if (ev.kind === 'deleted') {
        if (massDelete) continue
        if (st.notes[ev.id] && !st.notes[ev.id].trashed) st.trashNote(ev.id)
      } else {
        // File mới: ghi chú mới, tiêu đề = tên file, notebook = thư mục
        const parts = ev.rel.split('/')
        const file = parts.pop()!
        const bookId = bookForPath(parts)
        const id = st.createNoteSilently(file.replace(/\.md$/i, ''))
        useStore.getState().updateNote(id, { body: ev.content, bookId })
        const note = useStore.getState().notes[id]
        if (note) await api.adopt(id, ev.rel, ev.content, note.updatedAt)
      }
    }
  } finally {
    running = false
    if (again) {
      again = false
      void syncMirrorNow()
    }
  }
}

let timer: ReturnType<typeof setTimeout> | null = null
let started = false
/** Bắt đầu đồng bộ nếu đã chọn thư mục: lúc mở app, sau mỗi thay đổi, và đều đặn để thấy sửa bên ngoài */
export async function startMirror(): Promise<void> {
  if (started || !window.inknote?.mirror) return
  const settings = await window.inknote.settings.get()
  started = true
  let enabled = !!settings.mirrorDir
  window.addEventListener('inknote-mirror-changed', (e) => {
    enabled = !!(e as CustomEvent<string | null>).detail
    if (enabled) void syncMirrorNow()
  })
  if (enabled) void syncMirrorNow()
  useStore.subscribe((s, prev) => {
    if (!enabled || (s.notes === prev.notes && s.books === prev.books)) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void syncMirrorNow(), 1500)
  })
  setInterval(() => {
    if (enabled && document.visibilityState === 'visible') void syncMirrorNow()
  }, 5000)
  // Quay lại app (sau khi sửa file ở nơi khác): đồng bộ ngay
  window.addEventListener('focus', () => enabled && void syncMirrorNow())
}
