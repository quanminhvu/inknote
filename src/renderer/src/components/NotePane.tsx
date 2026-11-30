import { FilePlus2 } from 'lucide-react'
import { extractSelection } from '@/lib/composer'
import { sourceScrollAnchors } from '@/lib/scrollAnchors'
import { Backlinks } from './Backlinks'
import type { CSSProperties } from 'react'
import { ResizeHandle, usePaneSize } from './ResizeHandle'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { previewSpot, readingLine, saveReadingLine, savePreviewSpot } from '@/lib/viewMemory'
import { getActiveEditor } from '@/lib/editorCommands'
import { syncScroll } from '@/lib/scrollSync'
import { ArrowDownAZ, ArrowLeft, ArrowRight, Binary, Braces, CaseSensitive, Clock, Hash, Quote, Wand2, BookOpen, CalendarClock, Columns2, Dices, EllipsisVertical, Eye, Fingerprint, Images, KeyRound, KeySquare, Languages, LayoutTemplate, Link2, LockOpen, Maximize2, Minimize2, Pause, PenLine, Pencil, PictureInPicture2, Pin, Play, RotateCcw, ScanText, Search, SkipForward, Square, TableOfContents, TextCursorInput, Timer, Trash2 } from 'lucide-react'
import { toggleOutline, useOutline } from '@/lib/outline'
import { HeadingRail, Outline } from './Outline'
import { PropertiesPanel } from './PropertiesPanel'
import { SplitDropZone } from './SidePane'
import { CanvasBoard } from './CanvasBoard'
import { isCanvas } from '@/lib/canvas'
import { NoteTabs } from './NoteTabs'
import { useStore } from '@/lib/store'
import { toggleTask } from '@/lib/markdown'
import type { ViewMode } from '@/lib/types'
import { cx, isMac, relativeTime } from '@/lib/util'
import { noteWindowId } from '@/lib/windowMode'
import type { Book } from '@/lib/types'
import { countWords, useCursor } from '@/lib/noteStats'
import { onBackupStatus } from '@/lib/backup'
import type { BackupStatus } from '@/lib/backup'
import { goBack, goForward, useNav } from '@/lib/navigation'
import { BulkPanel } from './BulkPanel'
import { mi, openMenu, openMenuAt } from './ContextMenu'
import type { MenuItem } from './ContextMenu'
import { openDuePicker } from './DuePicker'
import { EditorView } from '@codemirror/view'
import { canRecognizeText, copyTextFromImage, insertTextFromImage } from '@/lib/ocr'
import { exportImage } from '@/lib/exportHtml'
import { useLiveTranslate } from '@/lib/liveTranslate'
import { lockAll, useLockSession } from '@/lib/noteLock'
import { LockedNote } from './LockViews'
import { focusOnTask, mmss, remainingMs, toggleFocus, useFocusTimer } from '@/lib/focusTimer'
import { insertText, password, randomString, transformSelection, transformsFor, uuid } from '@/lib/textTools'
import type { Transform } from '@/lib/textTools'
import { applyConversion, conversionsFor } from '@/lib/devTools'
import type { Conversion } from '@/lib/devTools'
import { lookUpSelection, pickSelection, searchGoogle, translateSelection } from '@/lib/utilities'
import { MarkdownEditor } from './MarkdownEditor'
import { noteMenu } from './NoteList'
import { Preview } from './Preview'
import { NotebookPicker } from './NotebookPicker'
import { StatusPicker } from './StatusPicker'
import { KanbanBoard } from './KanbanBoard'
import { isKanban } from '@/lib/kanban'
import { TagInput } from './TagInput'

const VIEW_MODES: { mode: ViewMode; label: string; title: string; icon: React.ReactNode }[] = [
  { mode: 'edit', label: 'Write', title: 'Write: plain Markdown', icon: <Pencil size={14} /> },
  { mode: 'live', label: 'Live', title: 'Live: write on the formatted text (Cmd/Ctrl+Shift+L)', icon: <PenLine size={14} /> },
  { mode: 'split', label: 'Split', title: 'Side by side (Cmd/Ctrl+P)', icon: <Columns2 size={14} /> },
  { mode: 'preview', label: 'Read', title: 'Read (Cmd/Ctrl+E)', icon: <Eye size={14} /> }
]


const TRANSFORM_ICONS: Record<Transform, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  jwt: KeySquare,
  'base64-encode': Binary,
  'base64-decode': Binary,
  'url-encode': Link2,
  'url-decode': Link2
}

const CONVERT_ICONS: Record<Conversion['group'], React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  case: CaseSensitive,
  number: Hash,
  time: Clock,
  data: Braces,
  escape: Quote,
  lines: ArrowDownAZ,
  hash: Fingerprint
}

/** Menu con "Convert…": các phép đổi hợp với đoạn chọn, theo nhóm */
function openConvertMenu(x: number, y: number, text: string, readOnly: boolean): void {
  const list = conversionsFor(text).filter((c) => !readOnly || c.run)
  const items: MenuItem[] = []
  let last = ''
  for (const c of list) {
    if (last && c.group !== last) items.push({ separator: true })
    last = c.group
    items.push({ label: c.label, icon: mi(CONVERT_ICONS[c.group]), onClick: () => void applyConversion(c) })
  }
  openMenuAt(x, y, items)
}

/** Ghi chú là một trang HTML đầy đủ (giống plugin html-viewer): hiện như trang web, trong khung cô lập không chạy script */
const isHtmlPage = (body: string): boolean => /^\s*(?:<!doctype html|<html[\s>])/i.test(body)

/** Chuột phải lên chữ đang bôi đen (trong editor hoặc bản xem): dịch, tra từ điển, tìm trên Google */
function selectionMenu(e: React.MouseEvent): void {
  const img = (e.target as HTMLElement).closest('img')
  if (img && canRecognizeText()) {
    // Ảnh trong editor (chế độ Live): chèn được chữ xuống dưới ảnh; ở bản xem thì chép ra
    const view = EditorView.findFromDOM(img)
    const src = img.currentSrc || img.src
    openMenu(e, [
      { label: 'Copy Text from Image', icon: mi(ScanText), onClick: () => void copyTextFromImage(src) },
      ...(view && !view.state.readOnly ? [{ label: 'Insert Text Below Image', icon: mi(TextCursorInput), onClick: () => void insertTextFromImage(view, view.posAtDOM(img), src) }] : [])
    ])
    return
  }
  if ((e.target as HTMLElement).closest('a, img, input, textarea, .cm-live-check')) return
  const picked = pickSelection()
  const inEditor = !!(e.target as HTMLElement).closest('.cm-editor')
  if (!picked || !picked.text.trim()) {
    // Không chọn gì, trong editor: chèn nhanh UUID / mật khẩu / chuỗi ngẫu nhiên
    if (!inEditor) return
    // Chuột phải lên một dòng task: đặt hạn, tập trung cho task đó
    const view = EditorView.findFromDOM(e.target as HTMLElement)
    const at = view?.posAtCoords({ x: e.clientX, y: e.clientY })
    const lineText = view && at != null ? view.state.doc.lineAt(at).text : ''
    const isTask = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/.test(lineText)
    openMenu(e, [
      ...(isTask && view && at != null
        ? [
            { label: 'Set Due Date…', icon: mi(CalendarClock), onClick: () => openDuePicker(view, at) },
            { label: 'Focus on This Task', icon: mi(Timer), onClick: () => void focusOnTask(lineText) },
            { separator: true as const }
          ]
        : []),
      { label: 'Insert UUID', icon: mi(Fingerprint), onClick: () => insertText(uuid(), 'UUID') },
      { label: 'Insert Random Password', icon: mi(KeyRound), onClick: () => insertText(password(), 'Password') },
      { label: 'Insert Random String', icon: mi(Dices), onClick: () => insertText(randomString(), 'Random string') }
    ])
    return
  }
  const transforms = picked.view && !picked.view.state.readOnly ? transformsFor(picked.text) : []
  const short = picked.text.replace(/\s+/g, ' ').trim()
  const quoted = short.length > 24 ? `${short.slice(0, 24)}…` : short
  openMenu(e, [
    { label: 'Translate', icon: mi(Languages), hint: isMac() ? '⌘⇧Y' : 'Ctrl+Shift+Y', onClick: () => translateSelection() },
    { label: `Look Up “${quoted}”`, icon: mi(BookOpen), hint: isMac() ? '⌃⌘D' : undefined, onClick: () => lookUpSelection() },
    { label: `Search with Google`, icon: mi(Search), onClick: () => searchGoogle(picked.text) },
    ...(transforms.length ? [{ separator: true as const }, ...transforms.map((t) => ({ label: t.label, icon: mi(TRANSFORM_ICONS[t.kind]), onClick: () => transformSelection(t.kind) }))] : []),
    ...(picked.view && !picked.view.state.readOnly ? [{ label: 'Extract to New Note', icon: mi(FilePlus2), onClick: () => extractSelection() }] : []),
    ...(picked.view ? [{ label: 'Convert…', icon: mi(Wand2), onClick: () => openConvertMenu(e.clientX, e.clientY, picked.text, !!picked.view?.state.readOnly) }] : []),
    ...(window.inknote ? [{ separator: true as const }, { label: 'Copy Selection as Image', icon: mi(Images), onClick: () => void exportImage('selection', 'copy') }] : [])
  ])
}

export function NotePane(): React.JSX.Element {
  const [split, setSplit] = usePaneSize('nibmark:editor-split', 50)
  useStore((s) => s.statuses)
  const note = useStore((s) => (s.selectedNoteId ? s.notes[s.selectedNoteId] : undefined))
  const books = useStore((s) => s.books)
  const viewMode = useStore((s) => s.viewMode)
  const distractionFree = useStore((s) => s.distractionFree)
  const { updateNote, setViewMode, toggleDistractionFree, restoreNote, deleteNoteForever } = useStore.getState()
  const multiCount = useStore((s) => s.multi.length)

  const bodyRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const outlineOpen = useOutline((s) => s.open)
  // Ghi chú có khoá: số lần đã mở trong phiên này (undefined = đang đóng). Dùng làm key để dựng lại editor sau khi mở
  const revealEpoch = useLockSession((s) => (note ? s.revealed[note._id] : undefined))
  const syncEnabled = !!note && !note.trashed && viewMode === 'split' && !isKanban(note.body) && multiCount <= 1
  useEffect(() => {
    if (!syncEnabled) return
    const editor = bodyRef.current?.querySelector<HTMLElement>('.cm-scroller')
    const preview = bodyRef.current?.querySelector<HTMLElement>('.note-preview')
    if (editor && preview) return syncScroll(editor, preview, () => sourceScrollAnchors(editor, preview))
  }, [note?._id, syncEnabled])

  // Chế độ chỉ xem preview: nhớ vị trí cuộn của từng ghi chú (ghi lại mỗi lần cuộn)
  const noteId = note?._id
  useLayoutEffect(() => {
    if (!noteId || viewMode !== 'preview') return
    const preview = bodyRef.current?.querySelector<HTMLElement>('.note-preview')
    if (!preview) return
    const top = previewSpot(noteId)
    if (top !== undefined) requestAnimationFrame(() => (preview.scrollTop = top))
    // Đoạn đầu tiên đang thấy ở đầu khung đọc (để rời chế độ đọc thì con trỏ nằm đúng chỗ)
    let raf = 0
    const remember = (): void => {
      raf = 0
      const edge = preview.getBoundingClientRect().top + 4
      for (const el of preview.querySelectorAll<HTMLElement>('[data-source-line]')) {
        if (el.getBoundingClientRect().bottom > edge) {
          saveReadingLine(noteId, Number(el.dataset.sourceLine) || 0)
          return
        }
      }
    }
    requestAnimationFrame(() => requestAnimationFrame(remember))
    const onScroll = (): void => {
      savePreviewSpot(noteId, preview.scrollTop)
      if (!raf) raf = requestAnimationFrame(remember)
    }
    preview.addEventListener('scroll', onScroll, { passive: true })
    return () => preview.removeEventListener('scroll', onScroll)
  }, [noteId, viewMode])

  // Rời chế độ đọc sang Write / Live / Split: con trỏ đặt ở đầu đoạn đang đọc, cuộn đoạn đó lên đầu
  const lastMode = useRef(viewMode)
  useEffect(() => {
    const was = lastMode.current
    lastMode.current = viewMode
    if (was !== 'preview' || viewMode === 'preview' || !noteId) return
    const line = readingLine(noteId)
    if (line === undefined) return
    // Chờ editor dựng xong và khôi phục vị trí cũ, rồi mới đặt con trỏ
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const v = getActiveEditor()
        if (!v || !v.dom.isConnected) return
        const l = v.state.doc.line(Math.min(line + 1, v.state.doc.lines))
        v.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'start', yMargin: 24 }) })
        v.focus()
      })
    )
  }, [viewMode, noteId])

  if (multiCount > 1) return <BulkPanel />

  if (!note) {
    return (
      <main className="notepane empty">
        <div className="titlebar-drag notepane-drag" />
        <div className="empty-state">
          <p>No note selected</p>
          <span>Press Cmd/Ctrl+N to create one.</span>
        </div>
      </main>
    )
  }

  const readOnly = note.trashed
  const sealed = !!note.locked && revealEpoch === undefined
  const mode: ViewMode = readOnly ? 'preview' : viewMode
  const kanban = isKanban(note.body)
  const canvas = isCanvas(note.body)

  return (
    <main className="notepane">
      <header className="notepane-header titlebar-drag">
        <button
          className="icon-btn"
          title={distractionFree ? 'Exit distraction-free mode' : 'Distraction-free mode (Cmd/Ctrl+Shift+D)'}
          onClick={toggleDistractionFree}
        >
          {distractionFree ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <NavButtons />
        <span className="flex-1" />
        {!readOnly && (
          <div className="segmented view-switch" role="group" aria-label="View mode">
            {/* Ô đánh dấu trượt sang nút đang chọn */}
            <span className="seg-indicator" aria-hidden="true" style={{ transform: `translateX(${Math.max(0, VIEW_MODES.findIndex((v) => v.mode === mode)) * 38}px)` }} />
            {VIEW_MODES.map((v) => (
              <button key={v.mode} title={v.title} aria-label={v.label} aria-pressed={mode === v.mode} className={cx(mode === v.mode && 'on')} onClick={() => setViewMode(v.mode)}>
                {v.icon}
              </button>
            ))}
          </div>
        )}
        {!readOnly && (
          <button
            className={cx('icon-btn', note.pinned && 'on')}
            title={note.pinned ? 'Unpin from top' : 'Pin to top'}
            onClick={() => updateNote(note._id, { pinned: !note.pinned })}
          >
            <Pin size={15} />
          </button>
        )}
        <button
          className={cx('icon-btn', outlineOpen && 'on')}
          title={outlineOpen ? 'Hide outline (Cmd/Ctrl+Shift+O)' : 'Show outline (Cmd/Ctrl+Shift+O)'}
          aria-pressed={outlineOpen}
          onClick={toggleOutline}
        >
          <TableOfContents size={16} />
        </button>
        {note.locked && !sealed && (
          <button className="icon-btn" title="Lock now (all open locked notes)" aria-label="Lock now" onClick={() => void lockAll().then(() => useStore.getState().showNotice('Locked.'))}>
            <LockOpen size={15} />
          </button>
        )}
        {noteWindowId && <OnTopButton />}
        <button className="icon-btn" title="More actions" onClick={(e) => openMenu(e, noteMenu(note), true)}>
          <EllipsisVertical size={16} />
        </button>
      </header>
      {!distractionFree && <NoteTabs />}

<div className="note-head">
      {readOnly ? (
        <div className="trash-banner">
          <Trash2 size={14} />
          <span>This note is in the Trash.</span>
          <span className="flex-1" />
          <button className="text-btn" onClick={() => restoreNote(note._id)}>
            <RotateCcw size={13} /> Restore
          </button>
          <button
            className="text-btn danger"
            onClick={() => {
              if (window.confirm(`Permanently delete "${note.title || 'Untitled'}"? This cannot be undone.`)) deleteNoteForever(note._id)
            }}
          >
            Delete Permanently
          </button>
        </div>
      ) : (
        <div className="note-meta">
          <NotebookPicker value={books[note.bookId] ? note.bookId : ''} placeholder="No notebook" onPick={(bookId) => updateNote(note._id, { bookId })} />
          <StatusPicker value={note.status} onPick={(status) => updateNote(note._id, { status })} />
          <TagInput noteId={note._id} tagIds={note.tags} />
        </div>
      )}

      <div className="note-title-row">
        <input
          className="note-title"
          title={note.title || 'Untitled'}
          value={note.title}
          placeholder="Untitled"
          readOnly={readOnly}
          spellCheck
          onChange={(e) => updateNote(note._id, { title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'ArrowDown') {
              e.preventDefault()
              document.querySelector<HTMLElement>('.cm-content')?.focus()
            }
          }}
        />
      </div>

      </div>

      {!sealed && !kanban && !canvas && <PropertiesPanel noteId={note._id} body={note.body} readOnly={readOnly} />}

      {!readOnly && !sealed && !note.title && !note.body && (
        <div className="template-hint">
          <button onClick={() => useStore.getState().setPalette('templates')}>
            <LayoutTemplate size={13} /> Choose a template
          </button>
          <span>{isMac() ? '⌘T' : 'Ctrl+T'}</span>
        </div>
      )}

      {sealed ? (
        <LockedNote note={note} />
      ) : (
      <>
      <div className="note-main" ref={mainRef}>
      {canvas ? (
        <CanvasBoard key={note._id} body={note.body} onChange={readOnly ? undefined : (body) => updateNote(note._id, { body })} />
      ) : (
      <div ref={bodyRef} style={{ '--editor-split': `${Math.max(20, Math.min(80, split))}%` } as CSSProperties} className={cx('note-body', `mode-${mode}`)} onContextMenu={selectionMenu}>
        {mode !== 'preview' && (
          <div className="note-editor">
            <MarkdownEditor key={`${note._id}:${revealEpoch ?? 0}`} docId={note._id} value={note.body} live={mode === 'live'} onChange={(body) => {
                // Bỏ qua khi nội dung không đổi (ví dụ editor vừa nhận nội dung từ bên ngoài)
                if (body !== useStore.getState().notes[note._id]?.body) updateNote(note._id, { body })
              }}
            />
          </div>
        )}
        {mode === 'split' && <ResizeHandle className="resize-editor" label="Editor width" value={split} min={20} max={80} reset={50} percent onChange={setSplit} />}
        {(mode === 'split' || mode === 'preview') && (
          <div className={cx('note-preview', kanban && 'is-kanban')}>
            {kanban ? (
              <KanbanBoard source={note.body} onChange={readOnly ? undefined : (body) => updateNote(note._id, { body })} />
            ) : (
              isHtmlPage(note.body) ? (
                <iframe className="html-note" title={note.title || 'HTML page'} sandbox="" srcDoc={note.body} />
              ) : (
              <Preview
                findable
                selfId={note._id}
                source={note.body}
                onToggleTask={readOnly ? undefined : (index) => updateNote(note._id, { body: toggleTask(note.body, index) })}
              />
              )
            )}
          </div>
        )}
      </div>
      )}
      {/* "On this page": dựng sẵn, ẩn ngoài mép phải; mở ra chỉ là trượt vào (không dựng lại, không giật) */}
      {!canvas && <div className={cx('outline-dock', outlineOpen && 'open')} aria-hidden={!outlineOpen}>
        <Outline body={note.body} scope={mainRef} preferPreview={mode === 'preview'} noteId={note._id} paused={!outlineOpen} />
      </div>}
      {!outlineOpen && !kanban && !canvas && <HeadingRail body={note.body} scope={mainRef} preferPreview={mode === 'preview'} />}
      </div>
      {!readOnly && !note.locked && <Backlinks key={note._id} noteId={note._id} />}
      </>
      )}
      {!noteWindowId && <SplitDropZone />}
      <StatusBar body={note.body} updatedAt={note.updatedAt} showCursor={mode !== 'preview' && !sealed} />
    </main>
  )
}

function NavButtons(): React.JSX.Element {
  const canBack = useNav((s) => s.back.length > 0)
  const canForward = useNav((s) => s.forward.length > 0)
  const mac = isMac()
  return (
    <div className="nav-buttons">
      <button className="icon-btn" disabled={!canBack} title={mac ? 'Back (⌘⌥←)' : 'Back (Ctrl+Alt+←)'} onClick={() => goBack()}>
        <ArrowLeft size={17} />
      </button>
      <button className="icon-btn" disabled={!canForward} title={mac ? 'Forward (⌘⌥→)' : 'Forward (Ctrl+Alt+→)'} onClick={() => goForward()}>
        <ArrowRight size={17} />
      </button>
    </div>
  )
}

/** Cửa sổ ghi chú riêng (Quick Note, ⌘⇧N): ghim nổi trên mọi app, hoặc để như cửa sổ thường */
function OnTopButton(): React.JSX.Element | null {
  const [onTop, setOnTop] = useState(false)
  if (!window.inknote?.setOnTop) return null
  return (
    <button
      className={cx('icon-btn', 'window-ontop', onTop && 'on')}
      title={onTop ? 'Stop keeping this window on top' : 'Keep this window on top of other apps'}
      aria-pressed={onTop}
      onClick={async () => setOnTop((await window.inknote?.setOnTop(!onTop)) ?? false)}
    >
      <PictureInPicture2 size={15} />
    </button>
  )
}

/** Thanh trạng thái dưới ghi chú: đã lưu và sao lưu, vị trí con trỏ, số từ */
/** Hẹn giờ tập trung ở thanh trạng thái: bấm để bắt đầu / tạm dừng; chuột phải để chọn thêm */
function FocusChip(): React.JSX.Element {
  const f = useFocusTimer()
  const menu = (e: React.MouseEvent): void => {
    const running = f.phase !== 'idle'
    openMenu(e, [
      ...(running
        ? [
            { label: f.endsAt ? 'Pause' : 'Resume', icon: mi(f.endsAt ? Pause : Play), onClick: () => (f.endsAt ? f.pause() : f.resume()) },
            { label: f.phase === 'focus' ? 'Skip to Break' : 'Skip Break', icon: mi(SkipForward), onClick: () => f.skip() },
            { label: 'Stop', icon: mi(Square), onClick: () => f.stop() },
            { separator: true as const }
          ]
        : []),
      ...[15, 25, 50].map((m) => ({ label: `Focus for ${m} minutes`, icon: mi(Timer), checked: f.length === m, onClick: () => f.start(m) }))
    ])
  }
  if (f.phase === 'idle') {
    return (
      <button className="status-chip quiet" title={`Start a ${f.length}-minute focus session${f.done ? ` (${f.done} done today)` : ''}. Right-click for options.`} onClick={() => toggleFocus()} onContextMenu={menu}>
        <Timer size={12} /> {f.done ? f.done : ''}
      </button>
    )
  }
  const label = f.phase === 'focus' ? (f.task ? (f.task.text.length > 28 ? `${f.task.text.slice(0, 28)}…` : f.task.text) : 'Focus') : 'Break'
  return (
    <button
      className={cx('status-chip', f.phase === 'break' && 'break', !f.endsAt && 'paused')}
      title={`${f.endsAt ? 'Click to pause' : 'Paused. Click to resume'} · ${f.done} done today · right-click for options`}
      onClick={() => toggleFocus()}
      onContextMenu={menu}
    >
      <Timer size={12} /> {f.endsAt ? label : 'Paused'} <span className="status-num">{mmss(remainingMs(f))}</span>
    </button>
  )
}

function StatusBar({ body, updatedAt, showCursor }: { body: string; updatedAt: number; showCursor: boolean }): React.JSX.Element {
  const cursor = useCursor()
  const translating = useLiveTranslate((s) => s.on)
  const [backup, setBackup] = useState<BackupStatus>({ lastBackupAt: null, error: null })
  useEffect(() => onBackupStatus(setBackup), [])
  const words = useMemo(() => countWords(body), [body])
  const saved = backup.error ? `Backup failed: ${backup.error}` : backup.lastBackupAt ? `Saved · backed up ${relativeTime(backup.lastBackupAt)}` : 'Saved'
  return (
    <footer className="status-bar">
      <span className={cx('status-dot', backup.error && 'error')} aria-hidden="true" />
      <span className="status-text" title={`Edited ${new Date(updatedAt).toLocaleString()}`}>
        {saved}
      </span>
      <span className="flex-1" />
      {!noteWindowId && <FocusChip />}
      {translating && (
        <button className="status-chip" title="Live translate is on (Cmd/Ctrl+Alt+Y). Click to turn it off." onClick={() => useLiveTranslate.getState().toggle()}>
          <Languages size={12} /> Translating
        </button>
      )}
      {showCursor && cursor && <span className="status-num">Ln {cursor.line}, Col {cursor.col}</span>}
      <span className="status-num">
        {words.toLocaleString()} {words === 1 ? 'word' : 'words'}
      </span>
      <span>Markdown</span>
    </footer>
  )
}
