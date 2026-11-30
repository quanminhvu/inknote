import { foldService } from '@codemirror/language'
import { EditorSelection, Prec, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'

// Danh sách kiểu Outliner:
//   ⌘⇧↑ / ⌘⇧↓  (Ctrl+Shift+↑/↓): chuyển cả mục danh sách cùng các mục con lên / xuống, qua mục cùng cấp
//   Gập / mở một mục có mục con bằng mũi tên ở lề (như gập heading)

const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s/

const indentOf = (text: string): number => text.match(/^\s*/)![0].replace(/\t/g, '    ').length

/** Dòng cuối (số dòng) của mục danh sách bắt đầu ở `line`: gồm mọi dòng thụt sâu hơn ngay sau nó */
function subtreeEnd(state: EditorState, line: number): number {
  const base = indentOf(state.doc.line(line).text)
  let end = line
  for (let n = line + 1; n <= state.doc.lines; n++) {
    const text = state.doc.line(n).text
    if (!text.trim()) {
      // Dòng trống: chỉ thuộc mục nếu dòng có chữ kế tiếp vẫn thụt sâu hơn
      let k = n + 1
      while (k <= state.doc.lines && !state.doc.line(k).text.trim()) k++
      if (k <= state.doc.lines && indentOf(state.doc.line(k).text) > base) continue
      break
    }
    if (indentOf(text) <= base) break
    end = n
  }
  return end
}

/** Mục danh sách chứa dòng `line` (dòng đầu của mục gần nhất có thụt ≤ dòng đó) */
function itemStart(state: EditorState, line: number): number | null {
  const text = state.doc.line(line).text
  if (ITEM.test(text)) return line
  const ind = indentOf(text)
  for (let n = line - 1; n >= 1; n--) {
    const t = state.doc.line(n).text
    if (!t.trim()) continue
    if (ITEM.test(t) && indentOf(t) < ind) return n
    if (indentOf(t) < ind || !ITEM.test(t)) return null
  }
  return null
}

function moveItem(dir: -1 | 1) {
  return (view: EditorView): boolean => {
    const { state } = view
    const head = state.doc.lineAt(state.selection.main.head).number
    const start = itemStart(state, head)
    if (start === null) return false
    const end = subtreeEnd(state, start)
    const base = indentOf(state.doc.line(start).text)
    // Mục cùng cấp liền trước / liền sau
    let other: [number, number] | null = null
    if (dir === -1) {
      for (let n = start - 1; n >= 1; n--) {
        const t = state.doc.line(n).text
        if (!t.trim()) continue
        const ind = indentOf(t)
        if (ind > base) continue // mục con của mục liền trước
        if (ind === base && ITEM.test(t)) other = [n, subtreeEnd(state, n)]
        break
      }
    } else {
      const n = end + 1
      if (n <= state.doc.lines) {
        let k = n
        while (k <= state.doc.lines && !state.doc.line(k).text.trim()) k++
        if (k <= state.doc.lines && ITEM.test(state.doc.line(k).text) && indentOf(state.doc.line(k).text) === base) other = [k, subtreeEnd(state, k)]
      }
    }
    if (!other) return true // ở đầu / cuối danh sách: không làm gì (và không để phím chọn tới đầu tài liệu)
    const [a1, a2] = dir === -1 ? other : [start, end]
    const [b1, b2] = dir === -1 ? [start, end] : other
    const from = state.doc.line(a1).from
    const to = state.doc.line(b2).to
    const first = state.sliceDoc(state.doc.line(a1).from, state.doc.line(a2).to)
    const gap = state.sliceDoc(state.doc.line(a2).to, state.doc.line(b1).from)
    const second = state.sliceDoc(state.doc.line(b1).from, state.doc.line(b2).to)
    const insert = second + gap + first
    // Giữ con trỏ ở cùng chỗ trong mục đang chuyển
    const offset = state.selection.main.head - state.doc.line(start).from
    const newStart = dir === -1 ? from : from + second.length + gap.length
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(newStart + offset),
      scrollIntoView: true,
      userEvent: 'move.line'
    })
    return true
  }
}

const listFold = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart)
  if (!ITEM.test(line.text)) return null
  const end = subtreeEnd(state, line.number)
  if (end === line.number) return null
  return { from: line.to, to: state.doc.line(end).to }
})

export const outliner: Extension = [
  listFold,
  Prec.high(
    keymap.of([
      { key: 'Mod-Shift-ArrowUp', run: moveItem(-1) },
      { key: 'Mod-Shift-ArrowDown', run: moveItem(1) }
    ])
  )
]
