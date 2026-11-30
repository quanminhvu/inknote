import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import { fuzzyMatch } from './fuzzy'
import type { FuzzyMatch } from './fuzzy'
import { useStore } from './store'
import type { Note } from './types'
import { relativeTime } from './util'
import { targetLine } from './blocks'
import { aliasesOf } from './properties'

// Liên kết nội bộ dạng [Tiêu đề](inknote://note/<hex>). Id trong DB là "note:<hex>",
// nhưng dấu ":" không hợp trong URL nên chỉ giữ phần sau.
// Ghi chú cũ (từ thời app tên Nibmark) có thể còn link nibmark://note/…: vẫn đọc được.
export const NOTE_LINK_PREFIX = 'inknote://note/'
const LEGACY_NOTE_LINK_PREFIX = 'nibmark://note/'

/** Link tới ghi chú khác (kể cả dạng cũ nibmark://) */
export const isNoteLink = (url: string): boolean => url.startsWith(NOTE_LINK_PREFIX) || url.startsWith(LEGACY_NOTE_LINK_PREFIX)

export const noteLinkUrl = (noteId: string): string => NOTE_LINK_PREFIX + noteId.slice('note:'.length)

export function noteIdFromUrl(url: string): string | null {
  const prefix = url.startsWith(NOTE_LINK_PREFIX) ? NOTE_LINK_PREFIX : url.startsWith(LEGACY_NOTE_LINK_PREFIX) ? LEGACY_NOTE_LINK_PREFIX : null
  if (!prefix) return null
  const hex = url.slice(prefix.length).replace(/[/?#].*$/, '')
  return /^[A-Za-z0-9_-]{1,64}$/.test(hex) ? `note:${hex}` : null
}

/** Chữ hiển thị của link: thoát ngoặc vuông để không làm vỡ cú pháp Markdown */
const linkText = (title: string): string => (title.trim() || 'Untitled').replace(/([[\]\\])/g, '\\$1')

function insertLink(view: EditorView, from: number, to: number, noteId: string, title: string): void {
  // closeBrackets đã tự chèn "]]" sau con trỏ khi gõ "[["; xóa luôn phần đó
  let end = to
  const after = view.state.sliceDoc(to, to + 2)
  if (after === ']]') end += 2
  else if (after.startsWith(']')) end += 1
  const insert = `[${linkText(title)}](${noteLinkUrl(noteId)})`
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length },
    userEvent: 'input.complete'
  })
}

/**
 * Nguồn gợi ý cho CodeMirror: kích hoạt khi gõ "[[".
 * Tự lọc và xếp hạng (filter: false) để ghi chú có sẵn luôn đứng trước,
 * còn lựa chọn "Create note" luôn nằm cuối.
 */
export function noteLinkCompletions(context: CompletionContext): CompletionResult | null {
  const match = context.matchBefore(/\[\[[^[\]\n]*$/)
  if (!match) return null
  const query = match.text.slice(2)
  const trimmed = query.trim()
  const s = useStore.getState()
  const currentId = s.selectedNoteId

  // Khớp theo tiêu đề, hoặc theo tên gọi khác (aliases) nếu khớp tốt hơn
  const ranked = Object.values(s.notes)
    .filter((n) => !n.trashed && n._id !== currentId)
    .map((n) => {
      if (!trimmed) return { note: n, m: { score: 0, indices: [] } as FuzzyMatch, alias: undefined as string | undefined }
      let best: { m: FuzzyMatch | null; alias?: string } = { m: fuzzyMatch(trimmed, n.title || 'Untitled') }
      for (const a of aliasesOf(n.body)) {
        const m = fuzzyMatch(trimmed, a)
        if (m && (!best.m || m.score > best.m.score)) best = { m, alias: a }
      }
      return { note: n, m: best.m, alias: best.alias }
    })
    .filter((x): x is { note: Note; m: FuzzyMatch; alias: string | undefined } => !!x.m)
    .sort((a, b) => b.m.score - a.m.score || b.note.updatedAt - a.note.updatedAt)
    .slice(0, 50)

  const options: Completion[] = ranked.map(({ note, alias }) => ({
    label: alias ? `${alias} → ${note.title || 'Untitled'}` : note.title || 'Untitled',
    detail: `${s.books[note.bookId]?.name ?? ''} · ${relativeTime(note.updatedAt)}`,
    type: 'text',
    // Chọn theo tên gọi khác: chữ của link là tên đó
    apply: (view, _completion, from, to) => insertLink(view, from - 2, to, note._id, alias ?? note.title)
  }))

  const exists = Object.values(s.notes).some((n) => !n.trashed && (n.title.trim().toLowerCase() === trimmed.toLowerCase() || aliasesOf(n.body).some((a) => a.toLowerCase() === trimmed.toLowerCase())))
  if (trimmed && !exists) {
    options.push({
      label: `Create note “${trimmed}”`,
      detail: 'new',
      type: 'keyword',
      apply: (view, _completion, from, to) => {
        const id = useStore.getState().createNoteSilently(trimmed)
        insertLink(view, from - 2, to, id, trimmed)
      }
    })
  }
  if (!options.length) return null

  // from đặt ngay sau "[["; khi chọn thì lùi lại 2 ký tự để thay cả hai dấu ngoặc.
  // Không đặt validFor: danh sách phụ thuộc chữ đang gõ nên phải tính lại mỗi lần.
  return { from: match.from + 2, options, filter: false }
}

/** Mở ghi chú mà link trỏ tới. Trả về false nếu ghi chú không còn. */
export function followNoteLink(url: string): boolean {
  const id = noteIdFromUrl(url)
  if (!id) return false
  const s = useStore.getState()
  if (s.openNote(id)) {
    // Link tới một đoạn (#^id) hoặc heading (#Tên): nhảy tới đó sau khi ghi chú mở
    if (url.includes('#')) {
      setTimeout(() => {
        const line = targetLine(useStore.getState().notes[id]?.body ?? '', url)
        if (line >= 0) window.dispatchEvent(new CustomEvent('inknote-goto', { detail: { line, index: -1, focusEditor: false, noteId: id } }))
      }, 250)
    }
    return true
  }
  s.showNotice('That note no longer exists.', 'error')
  return true
}
