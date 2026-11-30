import { useStore } from './store'
import { getActiveEditor } from './editorCommands'
import { NOTE_LINK_PREFIX, noteLinkUrl } from './noteLinks'
import { frontMatterOf, readProps, writeProps } from './properties'

// Gộp và tách ghi chú (giống Note composer của Obsidian).

const notice = (text: string, tone: 'info' | 'error' = 'info'): void => useStore.getState().showNotice(text, tone)
const linkText = (t: string): string => (t.trim() || 'Untitled').replace(/([[\]\\])/g, '\\$1')

/** Tách đoạn đang chọn thành ghi chú mới (cùng notebook), để lại link ở chỗ cũ */
export function extractSelection(): void {
  const s = useStore.getState()
  const view = getActiveEditor()
  const noteId = s.selectedNoteId
  if (!view || view.state.readOnly || !noteId) return notice('Select some text in Write or Live view first.')
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to).trim()
  if (!text) return notice('Select the text to move into a new note first.')
  const source = s.notes[noteId]
  // Tiêu đề: heading đầu tiên của đoạn chọn, không thì dòng đầu (rút gọn)
  const lines = text.split('\n')
  const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[0])
  const title = (heading ? heading[1] : lines[0].replace(/^[-*+>\s]+|\[[ xX]\]\s*/g, '')).replace(/[*_`~]/g, '').trim().slice(0, 80) || 'Untitled'
  const body = heading ? lines.slice(1).join('\n').replace(/^\n+/, '') : text
  const id = s.createNoteSilently(title)
  useStore.getState().updateNote(id, { body, bookId: source?.bookId ?? useStore.getState().bookForNewNote(), tags: source?.tags ?? [] })
  const link = `[${linkText(title)}](${noteLinkUrl(id)})`
  view.dispatch({ changes: { from, to, insert: heading ? `${lines[0].match(/^#+/)![0]} ${link}` : link }, selection: { anchor: from + link.length }, userEvent: 'input' })
  notice(`Moved to a new note “${title}”. A link to it was left here.`)
}

/**
 * Gộp các ghi chú vào ghi chú đầu tiên: nội dung nối vào cuối (mỗi ghi chú một mục có tiêu đề),
 * link trỏ tới các ghi chú bị gộp được đổi sang ghi chú đích, rồi các ghi chú đó vào Trash.
 */
export function mergeNotes(ids: string[]): void {
  const s = useStore.getState()
  const notes = ids.map((id) => s.notes[id]).filter((n) => n && !n.trashed)
  if (notes.length < 2) return notice('Select two or more notes in the list (⌘-click), then merge.')
  if (notes.some((n) => n.locked)) return notice('Unlock the notes before merging. Locked notes can’t be merged.', 'error')
  // Ghi chú đích: ghi chú được tạo sớm nhất
  const [target, ...rest] = [...notes].sort((a, b) => a.createdAt - b.createdAt)
  if (!window.confirm(`Merge ${rest.length} ${rest.length === 1 ? 'note' : 'notes'} into “${target.title || 'Untitled'}”? They will be moved to the Trash, and links to them will point to “${target.title || 'Untitled'}”.`)) return

  let body = target.body.replace(/\s+$/, '')
  const props = readProps(target.body) ?? {}
  const tags = new Set(target.tags)
  for (const n of rest) {
    // Thuộc tính: giữ của ghi chú đích, thêm những thuộc tính nó chưa có
    const fm = frontMatterOf(n.body)
    const extra = readProps(n.body) ?? {}
    for (const [k, v] of Object.entries(extra)) if (!(k in props)) props[k] = v
    const content = (fm ? n.body.slice(fm.length) : n.body).replace(/^\n+/, '').replace(/\s+$/, '')
    body += `\n\n## ${n.title || 'Untitled'}\n\n${content}`
    n.tags.forEach((t) => tags.add(t))
  }
  if (Object.keys(props).length) body = writeProps(body, props)
  useStore.getState().updateNote(target._id, { body: body + '\n', tags: [...tags] })

  // Đổi link: inknote://note/<cũ>… → inknote://note/<đích>… (giữ #^đoạn / #heading)
  const map = new Map(rest.map((n) => [n._id.slice(5), target._id.slice(5)]))
  const pattern = new RegExp(`(${NOTE_LINK_PREFIX.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}|nibmark://note/)(${[...map.keys()].join('|')})(?=[#)\\s?]|$)`, 'g')
  for (const n of Object.values(useStore.getState().notes)) {
    if (n.trashed || (n.locked && !n.body) || !pattern.test(n.body)) continue
    pattern.lastIndex = 0
    useStore.getState().updateNote(n._id, { body: n.body.replace(pattern, (_m, _p, hex: string) => NOTE_LINK_PREFIX + map.get(hex)) })
  }
  rest.forEach((n) => useStore.getState().trashNote(n._id))
  useStore.getState().setMulti([])
  useStore.getState().openNote(target._id)
  notice(`Merged into “${target.title || 'Untitled'}”.`)
}
