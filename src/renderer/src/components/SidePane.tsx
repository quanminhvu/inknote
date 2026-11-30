import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { TAB_MIME } from './NoteTabs'
import { NOTE_MIME } from './Sidebar'
import { ArrowLeftRight, BookOpen, Columns2, PencilLine, X } from 'lucide-react'
import { useStore } from '@/lib/store'
import { cx, isMac } from '@/lib/util'
import { toggleTask } from '@/lib/markdown'
import { MarkdownEditor } from './MarkdownEditor'
import { Preview } from './Preview'
import { WebViewer } from './WebViewer'

// Hai ghi chú cạnh nhau: khung bên phải hiện một ghi chú khác (đọc hoặc sửa).
// Mở bằng chuột phải → Open to the Side, hoặc ⌥-click một ghi chú trong danh sách.

const KEY = 'inknote:side-pane'

interface SideState {
  noteId: string | null
  /** Web viewer: trang web đang mở ở khung bên phải (thay cho ghi chú) */
  url: string | null
  mode: 'read' | 'edit'
  /** Độ rộng khung chính (%) */
  size: number
}

function read(): SideState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SideState>
    return { noteId: typeof s.noteId === 'string' ? s.noteId : null, url: typeof s.url === 'string' && /^https?:\/\//.test(s.url) ? s.url : null, mode: s.mode === 'edit' ? 'edit' : 'read', size: typeof s.size === 'number' ? s.size : 50 }
  } catch {
    return { noteId: null, url: null, mode: 'read', size: 50 }
  }
}

export const useSidePane = create<SideState>(read)
useSidePane.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // chỉ là tiện ích
  }
})

export function openToSide(noteId: string): void {
  const s = useStore.getState()
  if (noteId === s.selectedNoteId) {
    s.showNotice('This note is already open. Pick another note to open beside it.')
    return
  }
  useSidePane.setState({ noteId, url: null })
}

/** Mở trang web ở khung bên phải ('' = khung trống, gõ địa chỉ vào) */
export function openWebViewer(url: string): void {
  useSidePane.setState({ url: url || 'about:blank', noteId: null })
}
window.addEventListener('inknote-open-web', (e) => openWebViewer((e as CustomEvent<string>).detail))

export const closeSidePane = (): void => useSidePane.setState({ noteId: null, url: null })

/** Đổi chỗ: ghi chú bên phải thành ghi chú chính và ngược lại */
function swap(): void {
  const side = useSidePane.getState().noteId
  const main = useStore.getState().selectedNoteId
  if (!side) return
  useStore.getState().openNote(side)
  useSidePane.setState({ noteId: main && main !== side ? main : null })
}

export function SidePane(): React.JSX.Element | null {
  const { noteId, mode, url } = useSidePane()
  const note = useStore((s) => (noteId ? s.notes[noteId] : undefined))
  const updateNote = useStore((s) => s.updateNote)
  if (url) return <WebViewer key="web" initial={url} />
  if (!noteId || !note) return null
  const sealed = !!note.locked && !note.body
  const readOnly = note.trashed

  return (
    <section className="side-pane" aria-label="Second note">
      <header className="side-pane-head titlebar-drag">
        <span className="side-pane-title" title={note.title || 'Untitled'}>
          {note.title || 'Untitled'}
        </span>
        <span className="flex-1" />
        <div className="segmented">
          <button className={cx(mode === 'read' && 'on')} title="Read" onClick={() => useSidePane.setState({ mode: 'read' })}>
            <BookOpen size={14} />
          </button>
          <button className={cx(mode === 'edit' && 'on')} title="Edit" disabled={readOnly || sealed} onClick={() => useSidePane.setState({ mode: 'edit' })}>
            <PencilLine size={14} />
          </button>
        </div>
        <button className="icon-btn" title="Swap with the main note" onClick={swap}>
          <ArrowLeftRight size={15} />
        </button>
        <button className="icon-btn" title="Close" onClick={closeSidePane}>
          <X size={16} />
        </button>
      </header>
      <div className={cx('side-pane-body', mode === 'edit' && !sealed ? 'is-edit' : 'is-read')}>
        {sealed ? (
          <p className="board-empty">This note is locked. Open it as the main note to unlock it.</p>
        ) : mode === 'edit' && !readOnly ? (
          <MarkdownEditor key={note._id} docId={note._id} value={note.body} onChange={(body) => body !== useStore.getState().notes[note._id]?.body && updateNote(note._id, { body })} />
        ) : (
          <div className="note-preview">
            <Preview source={note.body} selfId={note._id} onToggleTask={readOnly ? undefined : (i) => updateNote(note._id, { body: toggleTask(note.body, i) })} />
          </div>
        )}
      </div>
    </section>
  )
}

export const sideClickHint = isMac() ? '⌥-click' : 'Alt-click'

/**
 * Kéo một tab (hoặc một ghi chú trong danh sách) sang mép phải khung ghi chú để mở cạnh bên.
 * Vùng thả chỉ hiện khi đang kéo.
 */
export function SplitDropZone(): React.JSX.Element | null {
  const [dragging, setDragging] = useState(false)
  const [over, setOver] = useState(false)
  useEffect(() => {
    const accepts = (e: DragEvent): boolean => !!e.dataTransfer && (e.dataTransfer.types.includes(TAB_MIME) || e.dataTransfer.types.includes(NOTE_MIME))
    const start = (e: DragEvent): void => {
      if (accepts(e)) setDragging(true)
    }
    const stop = (): void => {
      setDragging(false)
      setOver(false)
    }
    window.addEventListener('dragenter', start)
    window.addEventListener('dragend', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragenter', start)
      window.removeEventListener('dragend', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])
  if (!dragging) return null
  return (
    <div
      className={cx('split-drop', over && 'over')}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        const id = e.dataTransfer.getData(TAB_MIME) || e.dataTransfer.getData(NOTE_MIME)
        setDragging(false)
        setOver(false)
        if (id && useStore.getState().notes[id]) openToSide(id)
      }}
    >
      <span>
        <Columns2 size={16} /> Open to the side
      </span>
    </div>
  )
}
