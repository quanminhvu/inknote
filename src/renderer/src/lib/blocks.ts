import type { EditorView } from '@codemirror/view'
import { useStore } from './store'
import { headingsOf, plainHeading } from './outline'
import { NOTE_LINK_PREFIX, noteIdFromUrl } from './noteLinks'
import { frontMatterOf } from './properties'

// Trỏ tới từng đoạn (block) như Obsidian: cuối đoạn có mã ` ^abc123`, link tới nó là
//   [Tiêu đề › đoạn](inknote://note/<hex>#^abc123)
// và nhúng đoạn đó vào ghi chú khác (hiện nội dung ngay trong bản xem):
//   ![Tiêu đề](inknote://note/<hex>#^abc123)
// Cũng nhúng được cả ghi chú (không có #…) hoặc một mục theo heading (#Tên heading).

export const BLOCK_ID = /[ \t]\^([A-Za-z0-9-]{1,32})[ \t]*$/

/** Phần sau dấu # của link ghi chú: { block } (^id), { heading } (chữ), hoặc rỗng */
export function fragmentOf(url: string): { block?: string; heading?: string } {
  const i = url.indexOf('#')
  if (i < 0) return {}
  const frag = decodeURIComponent(url.slice(i + 1))
  if (frag.startsWith('^')) return { block: frag.slice(1) }
  return frag ? { heading: frag } : {}
}

/** Dòng (tính từ 0) chứa mã ^id */
export function blockLine(body: string, id: string): number {
  const lines = body.split('\n')
  return lines.findIndex((l) => BLOCK_ID.exec(l)?.[1] === id)
}

const LIST_OR_HEADING = /^\s*(?:(?:[-*+]|\d+[.)])\s|#{1,6}\s|>)/

/** Nội dung của đoạn ^id: một mục danh sách / heading / dòng trích dẫn, hoặc cả đoạn văn chứa nó */
export function blockText(body: string, id: string): string | null {
  const lines = body.split('\n')
  const at = lines.findIndex((l) => BLOCK_ID.exec(l)?.[1] === id)
  if (at < 0) return null
  const strip = (l: string): string => l.replace(BLOCK_ID, '')
  if (LIST_OR_HEADING.test(lines[at])) return strip(lines[at]).replace(/^\s+/, '')
  let start = at
  while (start > 0 && lines[start - 1].trim() && !LIST_OR_HEADING.test(lines[start - 1])) start--
  return lines.slice(start, at + 1).map(strip).join('\n')
}

/** Một mục theo heading: từ heading tới heading kế tiếp cùng cấp hoặc cao hơn */
export function sectionText(body: string, heading: string): string | null {
  const list = headingsOf(body)
  const want = heading.toLowerCase()
  const i = list.findIndex((h) => plainHeading(h.text).toLowerCase() === want || h.text.toLowerCase() === want)
  if (i < 0) return null
  const end = list.slice(i + 1).find((h) => h.level <= list[i].level)
  const lines = body.split('\n')
  return lines.slice(list[i].line, end ? end.line : lines.length).join('\n')
}

/** Nội dung để nhúng từ một link ghi chú (cả ghi chú, một mục, hoặc một đoạn) */
export function embedSource(url: string): { noteId: string; title: string; text: string } | { error: string } {
  const id = noteIdFromUrl(url)
  if (!id) return { error: 'Not a note link.' }
  const note = useStore.getState().notes[id]
  if (!note || note.trashed) return { error: 'This note no longer exists.' }
  if (note.locked && !note.body) return { error: `“${note.title || 'Untitled'}” is locked.` }
  const frag = fragmentOf(url)
  const fm = frontMatterOf(note.body)
  const body = fm ? note.body.slice(fm.length) : note.body
  const text = frag.block ? blockText(body, frag.block) : frag.heading ? sectionText(body, frag.heading) : body
  if (text === null) return { error: frag.block ? 'That block is no longer in the note.' : 'That heading is no longer in the note.' }
  return { noteId: id, title: note.title || 'Untitled', text }
}

/** Dòng cần nhảy tới cho link có #^id hoặc #heading (hoặc -1) */
export function targetLine(body: string, url: string): number {
  const frag = fragmentOf(url)
  if (frag.block) return blockLine(body, frag.block)
  if (frag.heading) {
    const want = frag.heading.toLowerCase()
    return headingsOf(body).find((h) => plainHeading(h.text).toLowerCase() === want)?.line ?? -1
  }
  return -1
}

const newBlockId = (): string => Math.random().toString(36).slice(2, 8)

/**
 * Đoạn ở con trỏ: thêm mã ^id nếu chưa có (cuối đoạn), trả về link tới đoạn.
 * `embed` = trả về cú pháp nhúng ![…](…).
 */
export function linkToBlockAt(view: EditorView, noteId: string, embed = false): string | null {
  const state = view.state
  let line = state.doc.lineAt(state.selection.main.head)
  if (!line.text.trim()) return null
  // Đoạn văn: mã nằm ở dòng cuối của đoạn; mục danh sách / heading: chính dòng đó
  if (!LIST_OR_HEADING.test(line.text)) {
    while (line.number < state.doc.lines) {
      const next = state.doc.line(line.number + 1)
      if (!next.text.trim() || LIST_OR_HEADING.test(next.text) || /^\s*(```|~~~)/.test(next.text)) break
      line = next
    }
  }
  let id = BLOCK_ID.exec(line.text)?.[1]
  if (!id) {
    id = newBlockId()
    view.dispatch({ changes: { from: line.to, insert: ` ^${id}` } })
  }
  const note = useStore.getState().notes[noteId]
  const title = (note?.title || 'Untitled').replace(/([[\]\\])/g, '\\$1')
  const url = `${NOTE_LINK_PREFIX}${noteId.slice('note:'.length)}#^${id}`
  return embed ? `![${title}](${url})` : `[${title} ›](${url})`
}
