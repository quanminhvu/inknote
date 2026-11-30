import { create } from 'zustand'
import { db, putDoc, removeDoc } from './db'
import type { Bookmark } from './types'
import { useStore } from './store'
import { gotoHeading, headingsOf } from './outline'
import { openGraph } from './graph'

// Bookmarks: ghim ghi chú, một heading trong ghi chú, hoặc một câu tìm kiếm lên sidebar.
// Lưu trong cơ sở dữ liệu như ghi chú (có trong backup), thứ tự theo `order`.

export const useBookmarks = create<{ items: Record<string, Bookmark> }>(() => ({ items: {} }))

let started = false
/** Nạp bookmarks và theo dõi thay đổi (gọi một lần lúc mở app) */
export async function loadBookmarks(): Promise<void> {
  if (started) return
  started = true
  const res = await db.allDocs({ include_docs: true, startkey: 'bookmark:', endkey: 'bookmark:￿' })
  const items: Record<string, Bookmark> = {}
  for (const row of res.rows) if (row.doc?.type === 'bookmark') items[row.id] = strip(row.doc as Bookmark)
  useBookmarks.setState({ items })
  db.changes({ since: 'now', live: true, include_docs: true }).on('change', (c) => {
    if (!c.id.startsWith('bookmark:')) return
    useBookmarks.setState((s) => {
      const items = { ...s.items }
      if (c.deleted || !c.doc) delete items[c.id]
      else items[c.id] = strip(c.doc as Bookmark)
      return { items }
    })
  })
}

const strip = (d: Bookmark & { _rev?: string }): Bookmark => {
  const { _rev: _r, ...rest } = d
  return rest
}

export const sortedBookmarks = (items: Record<string, Bookmark>): Bookmark[] => Object.values(items).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)

function put(b: Bookmark): void {
  useBookmarks.setState((s) => ({ items: { ...s.items, [b._id]: b } }))
  void putDoc(b)
}

function find(kind: Bookmark['kind'], target: string, heading?: string): Bookmark | undefined {
  return Object.values(useBookmarks.getState().items).find((b) => b.kind === kind && b.target === target && (b.heading ?? '') === (heading ?? ''))
}

export const isBookmarked = (kind: Bookmark['kind'], target: string, heading?: string): boolean => !!find(kind, target, heading)

export function addBookmark(kind: Bookmark['kind'], target: string, label: string, heading?: string): void {
  const s = useStore.getState()
  if (find(kind, target, heading)) {
    s.showNotice('Already in Bookmarks.')
    return
  }
  const now = Date.now()
  const last = sortedBookmarks(useBookmarks.getState().items).at(-1)
  put({
    _id: `bookmark:${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    type: 'bookmark',
    kind,
    target,
    ...(heading ? { heading } : {}),
    label: label.trim() || 'Untitled',
    order: (last?.order ?? 0) + 1,
    createdAt: now,
    updatedAt: now
  })
  s.showNotice(`Added “${label.trim() || 'Untitled'}” to Bookmarks.`)
}

/** Bật/tắt bookmark cho ghi chú */
export function toggleNoteBookmark(noteId: string): void {
  const b = find('note', noteId)
  if (b) removeBookmark(b._id)
  else addBookmark('note', noteId, useStore.getState().notes[noteId]?.title || 'Untitled')
}

export function removeBookmark(id: string): void {
  useBookmarks.setState((s) => {
    const items = { ...s.items }
    delete items[id]
    return { items }
  })
  void removeDoc(id)
}

/** Đưa bookmark vào nhóm (null = bỏ khỏi nhóm) */
export function setBookmarkGroup(id: string, group: string | null): void {
  const b = useBookmarks.getState().items[id]
  if (!b) return
  const { group: _old, ...rest } = b
  put({ ...rest, ...(group?.trim() ? { group: group.trim().slice(0, 80) } : {}), updatedAt: Date.now() })
}

/** Đổi tên nhóm (newName rỗng = bỏ nhóm, các bookmark ra ngoài) */
export function renameBookmarkGroup(name: string, newName: string | null): void {
  for (const b of Object.values(useBookmarks.getState().items)) if (b.group === name) setBookmarkGroup(b._id, newName)
}

export const bookmarkGroups = (items: Record<string, Bookmark>): string[] => [...new Set(sortedBookmarks(items).map((b) => b.group).filter((g): g is string => !!g))]

export function renameBookmark(id: string, label: string): void {
  const b = useBookmarks.getState().items[id]
  if (b && label.trim()) put({ ...b, label: label.trim(), updatedAt: Date.now() })
}

/** Đặt bookmark `id` ngay trước/sau bookmark `targetId` */
export function placeBookmark(id: string, targetId: string, where: 'before' | 'after'): void {
  if (id === targetId) return
  const list = sortedBookmarks(useBookmarks.getState().items).filter((b) => b._id !== id)
  const at = list.findIndex((b) => b._id === targetId)
  const moving = useBookmarks.getState().items[id]
  if (at < 0 || !moving) return
  list.splice(where === 'before' ? at : at + 1, 0, moving)
  const now = Date.now()
  list.forEach((b, i) => {
    if (b.order !== i + 1) put({ ...b, order: i + 1, updatedAt: now })
  })
}

/** Mở bookmark: ghi chú, nhảy tới heading, hoặc chạy lại câu tìm */
export function openBookmark(b: Bookmark): void {
  const s = useStore.getState()
  if (b.kind === 'graph') {
    if (b.target && !s.notes[b.target]) {
      s.showNotice('The note at the center of this graph is no longer here.', 'error')
      return
    }
    openGraph(b.target ? 'local' : 'all', b.target || null)
    return
  }
  if (b.kind === 'search') {
    s.select({ kind: 'all' })
    s.setQuery(b.target)
    return
  }
  const note = s.notes[b.target]
  if (!note || note.trashed) {
    s.showNotice('This note is no longer here. It may be in the Trash.', 'error')
    return
  }
  s.openNote(b.target)
  if (b.kind === 'heading' && b.heading) {
    // Tìm lại heading theo chữ (dòng có thể đã đổi)
    setTimeout(() => {
      const list = headingsOf(useStore.getState().notes[b.target]?.body ?? '')
      const i = list.findIndex((h) => h.text === b.heading)
      if (i >= 0) gotoHeading(list[i].line, i, false)
    }, 250)
  }
}

/** Mở một ghi chú bất kỳ (không tính Trash, ghi chú đang mở) */
export function openRandomNote(): void {
  const s = useStore.getState()
  const pool = Object.values(s.notes).filter((n) => !n.trashed && n._id !== s.selectedNoteId)
  if (!pool.length) {
    s.showNotice('No other notes yet.')
    return
  }
  s.openNote(pool[Math.floor(Math.random() * pool.length)]._id)
}
