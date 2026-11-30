import { useEffect, useRef } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, keymap, drawSelection, highlightActiveLine, highlightActiveLineGutter, lineNumbers, placeholder, dropCursor, rectangularSelection, crosshairCursor } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { HighlightStyle, syntaxHighlighting, syntaxTree, indentOnInput, bracketMatching, foldGutter, foldKeymap } from '@codemirror/language'
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { followNoteLink, isNoteLink, noteLinkCompletions } from '@/lib/noteLinks'
import { noteLinkHover } from '@/lib/noteHover'
import { setCursor, setSelectionText } from '@/lib/noteStats'
import { livePreview } from '@/lib/livePreview'
import { outliner } from '@/lib/outliner'
import { htmlToMarkdown } from '@/lib/pasteHtml'
import { dateCompletions, dueCompletions, dueDateHighlight } from '@/lib/dueDates'
import { editorSpot, saveEditorSpot } from '@/lib/viewMemory'
import { emojiCompletions, fenceLanguageCompletions, slashCompletions } from '@/lib/completions'
import { formatToolbar, toggleWrap } from '@/lib/formatToolbar'
import { writingKeymap } from '@/lib/editorKeys'
import { tsvToTable } from '@/lib/tableConvert'
import { attachFiles, fileIdFromUrl, openAttachment } from '@/lib/attachments'
import { timestampHover } from '@/lib/timestampHover'
import { filePathLinks } from '@/lib/filePaths'
import { secretGuard } from '@/lib/secrets'
import { openLockDialog } from './LockViews'
import { extraSlashItems } from '@/lib/completions'
import { setActiveEditor } from '@/lib/editorCommands'
import { listRenumber } from '@/lib/listRenumber'
import { tableAutoFormat, tableKeymap, tableToolbar } from '@/lib/tableTools'
import { imageToolbar } from '@/lib/imageTools'
import { alertBlocks, noWrapBlocks, strikeDoneTasks } from '@/lib/editorDecorations'
import { useEditorPrefs } from '@/lib/editorPrefs'
import { liveTranslate, useLiveTranslate } from '@/lib/liveTranslate'
import { vimMode } from '@/lib/vimMode'
import { ruler } from '@/lib/ruler'
import { typewriter } from '@/lib/typewriter'
import { linkCompact } from '@/lib/linkCompact'
import { openDuePicker } from './DuePicker'
import { useStore } from '@/lib/store'
import type { EditorPrefs } from '@/lib/editorPrefs'

/** Các phần của editor đổi được khi người dùng đổi tùy chọn */
function gutterExt(p: EditorPrefs): Extension {
  return p.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
}
function wrapExt(p: EditorPrefs): Extension {
  if (p.wrap === 'none') return []
  return p.wrap === 'prose' ? [EditorView.lineWrapping, noWrapBlocks] : EditorView.lineWrapping
}
function spellExt(p: EditorPrefs): Extension {
  return EditorView.contentAttributes.of({ spellcheck: p.spellcheck ? 'true' : 'false', autocorrect: 'off', autocapitalize: 'off' })
}
function strikeExt(p: EditorPrefs): Extension {
  return p.strikeDone ? strikeDoneTasks : []
}

/** Vị trí pos có nằm trong khối code hay code trong dòng không */
function inCode(view: EditorView, pos: number): boolean {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(view.state).resolveInner(pos, -1); node; node = node.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode|CodeText)$/.test(node.name)) return true
  }
  return false
}

/** Nội dung dán có khối (heading, danh sách, bảng, code, trích dẫn, nhiều đoạn) chứ không chỉ chữ trong dòng */
const isBlockMarkdown = (md: string): boolean => md.includes('\n') || /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/.test(md)

/**
 * Dán khối vào giữa một dòng có chữ: tách thành đoạn riêng, có dòng trống trước và sau,
 * để heading/danh sách/bảng không dính vào câu đang viết. Chữ trong dòng thì chèn nguyên.
 */
function blockAware(view: EditorView, from: number, to: number, md: string): { insert: string; anchor: number } {
  if (!isBlockMarkdown(md)) return { insert: md, anchor: from + md.length }
  const doc = view.state.doc
  const startLine = doc.lineAt(from)
  const endLine = doc.lineAt(to)
  const before = startLine.text.slice(0, from - startLine.from)
  const after = endLine.text.slice(to - endLine.from)
  // Phía trước: chữ trên cùng dòng → xuống 2 dòng; đầu dòng nhưng dòng trên có chữ → thêm 1 dòng trống
  let prefix = ''
  if (before.trim()) prefix = '\n\n'
  else if (startLine.number > 1 && doc.line(startLine.number - 1).text.trim()) prefix = '\n'
  // Phía sau: chữ còn lại trên dòng → xuống 2 dòng; cuối dòng nhưng dòng dưới có chữ → thêm 1 dòng trống
  let suffix = ''
  if (after.trim()) suffix = '\n\n'
  else if (endLine.number < doc.lines && doc.line(endLine.number + 1).text.trim()) suffix = '\n'
  const insert = prefix + md + suffix
  return { insert, anchor: from + prefix.length + md.length }
}

/** Dán chữ thuần trong clipboard vào chỗ đang chọn */
async function pastePlain(view: EditorView): Promise<void> {
  const text = (await window.inknote?.readClipboardText()) ?? (await navigator.clipboard.readText().catch(() => ''))
  if (!text || !view.dom.isConnected) return
  const { from, to } = view.state.selection.main
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.paste', scrollIntoView: true })
}

/** Dán một URL vào chỗ trống: biến thành link Markdown theo tùy chọn. */
function pasteUrl(view: EditorView, url: string): boolean {
  const mode = useEditorPrefs.getState().pasteLink
  if (mode === 'plain') return false
  const pos = view.state.selection.main.head
  const before = view.state.sliceDoc(Math.max(0, pos - 2), pos)
  // Đang trong cú pháp link/ảnh hay <…>, hoặc trong code: giữ nguyên URL
  if (/\]\($|\($|<$|`$/.test(before) || inCodeAt(view, pos)) return false
  const insert = mode === 'url' ? `[${url}](${url})` : url
  view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, userEvent: 'input.paste' })
  if (mode === 'title' && window.inknote) {
    void window.inknote.web.title(url).then((title) => {
      // Chỉ thay khi URL vẫn còn nguyên ở chỗ vừa dán
      if (!title || !view.dom.isConnected || view.state.sliceDoc(pos, pos + url.length) !== url) return
      const label = title.replace(/([[\]\\])/g, '\\$1')
      const link = `[${label}](${url})`
      const head = view.state.selection.main.head
      view.dispatch({
        changes: { from: pos, to: pos + url.length, insert: link },
        selection: head === pos + url.length ? { anchor: pos + link.length } : undefined,
        userEvent: 'input.paste'
      })
    })
  }
  return true
}

function inCodeAt(view: EditorView, pos: number): boolean {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(view.state).resolveInner(pos, -1); node; node = node.parent) {
    if (['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText'].includes(node.name)) return true
  }
  return false
}

/** Chèn đoạn Markdown của file vào vị trí `pos` (sau khi lưu xong). */
async function insertFiles(view: EditorView, files: File[], pos: number, replaceTo = pos): Promise<void> {
  const text = await attachFiles(files)
  if (!text || !view.dom.isConnected) return
  const len = view.state.doc.length
  const from = Math.min(pos, len)
  const to = Math.min(Math.max(replaceTo, from), len)
  // Ảnh đứng riêng một dòng cho dễ nhìn
  const before = from > 0 && view.state.sliceDoc(from - 1, from) !== '\n' ? '\n' : ''
  const insert = before + text
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input' })
  view.focus()
}

// Slash command "/file": mở hộp chọn file
if (!extraSlashItems.some((i) => i.label === 'Insert File…')) {
  extraSlashItems.push({
    label: 'Insert File…',
    detail: 'image, PDF…',
    keywords: 'image picture photo attachment upload pdf file',
    run: (view, _c, from, to) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.onchange = () => {
        const files = [...(input.files ?? [])]
        if (files.length) void insertFiles(view, files, from, to)
      }
      input.click()
    }
  })
}
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { tags as t } from '@lezer/highlight'

// Màu lấy từ CSS variables nên tự đổi theo chế độ sáng/tối.
const highlight = HighlightStyle.define([
  { tag: t.heading, color: 'var(--syn-heading)', fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--ink-3)' },
  { tag: [t.link, t.url], color: 'var(--syn-link)' },
  { tag: t.monospace, color: 'var(--syn-string)' },
  { tag: t.quote, color: 'var(--ink-2)', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], color: 'var(--syn-mark)' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--ink-3)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-function)' },
  { tag: [t.typeName, t.className, t.tagName], color: 'var(--syn-type)' },
  { tag: [t.attributeName, t.propertyName], color: 'var(--syn-attr)' }
])

interface Props {
  value: string
  readOnly?: boolean
  onChange: (value: string) => void
  /** Id ghi chú: để nhớ con trỏ và vị trí cuộn khi chuyển qua lại */
  docId?: string
  /** Chế độ Live: ẩn ký hiệu Markdown ngoài dòng đang sửa */
  live?: boolean
}

export function MarkdownEditor({ value, readOnly = false, onChange, docId, live = false }: Props): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const readOnlyConf = useRef(new Compartment())
  const liveConf = useRef(new Compartment())
  const translateConf = useRef(new Compartment())
  const vimConf = useRef(new Compartment())
  const rulerConf = useRef(new Compartment())
  const typewriterConf = useRef(new Compartment())
  const linkConf = useRef(new Compartment())
  const prefConf = useRef({ gutter: new Compartment(), wrap: new Compartment(), spell: new Compartment(), strike: new Compartment() })
  const prefs = useEditorPrefs()
  onChangeRef.current = onChange

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          // Vim phải đứng trước các keymap khác để giành phím ở chế độ normal
          vimConf.current.of(useEditorPrefs.getState().vim ? vimMode : []),
          rulerConf.current.of(ruler(useEditorPrefs.getState().ruler)),
          typewriterConf.current.of(typewriter(useEditorPrefs.getState().typewriter, useEditorPrefs.getState().dim)),
          linkConf.current.of(useEditorPrefs.getState().compactLinks ? linkCompact : []),
          history(),
          prefConf.current.gutter.of(gutterExt(useEditorPrefs.getState())),
          // Nút gập ở lề trái: gập một mục (heading) hoặc một khối code
          foldGutter({
            markerDOM: (open) => {
              const el = document.createElement('span')
              el.className = open ? 'cm-fold-marker open' : 'cm-fold-marker'
              el.textContent = '›'
              return el
            }
          }),
          drawSelection(),
          // Đa con trỏ: Cmd+click thêm con trỏ, Alt+kéo chọn vùng chữ nhật
          EditorState.allowMultipleSelections.of(true),
          rectangularSelection(),
          crosshairCursor(),
          listRenumber,
          dropCursor(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion({
            override: [noteLinkCompletions, dueCompletions, dateCompletions, slashCompletions, fenceLanguageCompletions, emojiCompletions],
            icons: false,
            defaultKeymap: false
          }),
          highlightActiveLine(),
          formatToolbar(),
          tableToolbar(),
          tableAutoFormat,
          imageToolbar(),
          noteLinkHover,
          timestampHover,
          filePathLinks,
          outliner,
          secretGuard(() => {
            if (docId && useStore.getState().notes[docId]) openLockDialog(docId)
          }),
          dueDateHighlight,
          highlightSelectionMatches(),
          search({ top: true }),
          prefConf.current.wrap.of(wrapExt(useEditorPrefs.getState())),
          prefConf.current.strike.of(strikeExt(useEditorPrefs.getState())),
          alertBlocks,
          EditorState.tabSize.of(2),
          markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false }),
          syntaxHighlighting(highlight),
          placeholder('Start writing…'),
          keymap.of([
            // ⌘⇧V / Ctrl+Shift+V: dán chữ thuần, bỏ mọi định dạng
            { key: 'Mod-Shift-v', preventDefault: true, run: (v) => (void pastePlain(v), true) },
            { key: 'Mod-b', run: toggleWrap('**') },
            { key: 'Mod-i', run: toggleWrap('*') },
            ...writingKeymap,
            ...completionKeymap,
            // Trong bảng: Tab/⇧Tab/Enter đi giữa các ô (trước phím Tab thụt lề, Enter tiếp danh sách)
            ...tableKeymap,
            ...foldKeymap,
            ...markdownKeymap,
            ...closeBracketsKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
            indentWithTab
          ]),
          readOnlyConf.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          liveConf.current.of(live ? livePreview : []),
          translateConf.current.of(useLiveTranslate.getState().on && !readOnly && !(docId && useStore.getState().notes[docId]?.locked) ? liveTranslate : []),
          prefConf.current.spell.of(spellExt(useEditorPrefs.getState())),
          // Dán một URL lên chữ đang chọn thì biến chữ đó thành link Markdown
          EditorView.domEventHandlers({
            // Cmd/Ctrl+click vào link tới ghi chú khác thì mở ghi chú đó
            mousedown(event, view) {
              // Bấm vào ngày hạn của task: mở lịch để đổi ngày giờ
              const due = (event.target as HTMLElement | null)?.closest?.('.cm-due')
              if (due && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !view.state.readOnly) {
                event.preventDefault()
                openDuePicker(view, view.posAtDOM(due))
                return true
              }
              if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return false
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos === null) return false
              const line = view.state.doc.lineAt(pos)
              const re = /\]\(((?:inknote|nibmark):\/\/(?:note|file)\/[A-Za-z0-9_-]+)\)/g
              for (const m of line.text.matchAll(re)) {
                const start = line.from + line.text.lastIndexOf('[', m.index)
                const end = line.from + m.index + m[0].length
                if (pos >= start && pos <= end) {
                  event.preventDefault()
                  const fileId = fileIdFromUrl(m[1])
                  if (fileId) void openAttachment(fileId)
                  else if (isNoteLink(m[1])) followNoteLink(m[1])
                  return true
                }
              }
              return false
            },
            drop(event, view) {
              const files = [...(event.dataTransfer?.files ?? [])]
              if (!files.length) return false
              event.preventDefault()
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
              void insertFiles(view, files, pos)
              return true
            },
            paste(event, view) {
              const files = [...(event.clipboardData?.files ?? [])]
              if (files.length) {
                event.preventDefault()
                const { from, to } = view.state.selection.main
                void insertFiles(view, files, from, to)
                return true
              }
              const text = event.clipboardData?.getData('text/plain').trim() ?? ''
              const { main } = view.state.selection
              if (view.state.selection.ranges.length > 1) return false
              // Ô copy từ Excel / Google Sheets / Numbers (chữ có tab): dán thành bảng Markdown
              const table = inCode(view, main.from) ? null : tsvToTable(event.clipboardData?.getData('text/plain') ?? '')
              if (table) {
                event.preventDefault()
                const { insert, anchor } = blockAware(view, main.from, main.to, table)
                view.dispatch({ changes: { from: main.from, to: main.to, insert }, selection: { anchor }, userEvent: 'input.paste', scrollIntoView: true })
                return true
              }
              if (!/^https?:\/\/\S+$/.test(text)) {
                // Văn bản có định dạng (web, Google Docs, Notion…): dán thành Markdown,
                // trừ khi đang ở trong khối code hay code trong dòng
                const html = event.clipboardData?.getData('text/html') ?? ''
                if (!html || inCode(view, main.from)) return false
                const markdown = htmlToMarkdown(html, event.clipboardData?.getData('text/plain') ?? '')
                if (!markdown) return false
                event.preventDefault()
                const { insert, anchor } = blockAware(view, main.from, main.to, markdown)
                view.dispatch({
                  changes: { from: main.from, to: main.to, insert },
                  selection: { anchor },
                  userEvent: 'input.paste',
                  scrollIntoView: true
                })
                return true
              }
              if (main.empty) {
                if (!pasteUrl(view, text)) return false
                // Đã tự chèn: chặn thao tác dán mặc định để URL không bị chèn lần nữa
                event.preventDefault()
                return true
              }
              const selected = view.state.sliceDoc(main.from, main.to)
              if (selected.includes('\n') || /^https?:\/\//.test(selected.trim())) return false
              const insert = `[${selected}](${text})`
              view.dispatch({
                changes: { from: main.from, to: main.to, insert },
                selection: { anchor: main.from + insert.length },
                userEvent: 'input.paste'
              })
              event.preventDefault()
              return true
            }
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString())
            if (update.selectionSet || update.docChanged) {
              const { state } = update
              setSelectionText(state.selection.ranges.filter((r) => !r.empty).map((r) => state.sliceDoc(r.from, r.to)).join('\n'))
              const head = state.selection.main.head
              const line = state.doc.lineAt(head)
              setCursor({ line: line.number, col: head - line.from + 1 })
            }
          })
        ]
      })
    })
    viewRef.current = view
    // Editor đang dùng (cho lệnh trong command palette…): editor được focus gần nhất.
    // Editor ở khung ghi chú thứ hai chỉ thành "đang dùng" khi được focus.
    if (!hostRef.current?.closest('.side-pane, .hover-editor')) setActiveEditor(view)
    view.contentDOM.addEventListener('focus', () => setActiveEditor(view))
    // Quay lại ghi chú đã xem trong phiên này: về đúng con trỏ và chỗ đang đọc
    const spot = docId ? editorSpot(docId) : undefined
    if (spot) {
      const max = view.state.doc.length
      view.dispatch({ selection: { anchor: Math.min(spot.anchor, max), head: Math.min(spot.head, max) } })
      requestAnimationFrame(() => {
        if (view.dom.isConnected) view.scrollDOM.scrollTop = spot.scrollTop
      })
    }
    // Ghi vị trí cuộn mỗi lần cuộn: lúc gỡ editor, phần tử đã rời trang nên không đọc lại được
    let lastScroll = spot?.scrollTop ?? 0
    const onScroll = (): void => {
      lastScroll = view.scrollDOM.scrollTop
    }
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      view.scrollDOM.removeEventListener('scroll', onScroll)
      if (docId) {
        const { anchor, head } = view.state.selection.main
        saveEditorSpot(docId, { anchor, head, scrollTop: lastScroll })
      }
      setActiveEditor(null, view)
      setSelectionText('')
      setCursor(null)
      view.destroy()
      viewRef.current = null
    }
    // Chỉ tạo editor một lần; component được remount theo từng ghi chú (key = id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Nội dung đổi từ bên ngoài (ví dụ tick checkbox trong preview)
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
    }
  }, [value])

  // Nhảy tới heading được chọn trong command palette
  useEffect(() => {
    const onGoto = (e: Event): void => {
      const view = viewRef.current
      const { line, focusEditor = true, noteId } = (e as CustomEvent<{ line: number; focusEditor?: boolean; noteId?: string | null }>).detail
      if (!view || line + 1 > view.state.doc.lines) return
      if (noteId && docId && noteId !== docId) return
      const pos = view.state.doc.line(line + 1).from
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 40 }) })
      if (focusEditor) view.focus()
    }
    window.addEventListener('inknote-goto', onGoto)
    return () => window.removeEventListener('inknote-goto', onGoto)
  }, [])

  // Đổi tùy chọn editor: cấu hình lại ngay, không cần mở lại ghi chú
  useEffect(() => {
    const c = prefConf.current
    viewRef.current?.dispatch({
      effects: [
        c.gutter.reconfigure(gutterExt(prefs)),
        c.wrap.reconfigure(wrapExt(prefs)),
        c.spell.reconfigure(spellExt(prefs)),
        c.strike.reconfigure(strikeExt(prefs)),
        vimConf.current.reconfigure(prefs.vim ? vimMode : []),
        rulerConf.current.reconfigure(ruler(prefs.ruler)),
        typewriterConf.current.reconfigure(typewriter(prefs.typewriter, prefs.dim)),
        linkConf.current.reconfigure(prefs.compactLinks ? linkCompact : [])
      ]
    })
  }, [prefs])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: liveConf.current.reconfigure(live ? livePreview : []) })
  }, [live])

  // Dịch khi đang gõ: bật/tắt không cần dựng lại editor
  const translating = useLiveTranslate((s) => s.on)
  // Ghi chú có khoá: không gửi nội dung đi dịch
  const lockedNote = useStore((s) => !!(docId && s.notes[docId]?.locked))
  useEffect(() => {
    viewRef.current?.dispatch({ effects: translateConf.current.reconfigure(translating && !readOnly && !lockedNote ? liveTranslate : []) })
  }, [translating, readOnly, lockedNote])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: readOnlyConf.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)])
    })
  }, [readOnly])

  return <div className={`editor-host${prefs.readableWidth ? ' readable' : ''}${prefs.wrap === 'none' ? ' nowrap' : ''}`} ref={hostRef} />
}
