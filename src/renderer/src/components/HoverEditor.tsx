import { useEffect, useRef, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { useStore } from '@/lib/store'
import { MarkdownEditor } from './MarkdownEditor'

// Hover editor: sửa một ghi chú được link tới trong khung nổi, không rời ghi chú đang viết.
// Mở từ nút Edit trên thẻ xem trước khi rê chuột vào link. Kéo thanh tiêu đề để di chuyển,
// kéo góc dưới phải để đổi cỡ; Esc hoặc nút × để đóng.

interface Box {
  noteId: string
  x: number
  y: number
  w: number
  h: number
}

export function HoverEditor(): React.JSX.Element | null {
  const [box, setBox] = useState<Box | null>(null)
  const note = useStore((s) => (box ? s.notes[box.noteId] : undefined))
  const drag = useRef<{ kind: 'move' | 'size'; sx: number; sy: number; b: Box } | null>(null)

  useEffect(() => {
    const onOpen = (e: Event): void => {
      const { noteId, x, y } = (e as CustomEvent<{ noteId: string; x: number; y: number }>).detail
      const w = Math.min(560, window.innerWidth - 40)
      const h = Math.min(440, window.innerHeight - 80)
      setBox({ noteId, w, h, x: Math.max(20, Math.min(x - 40, window.innerWidth - w - 20)), y: Math.max(40, Math.min(y + 16, window.innerHeight - h - 20)) })
    }
    window.addEventListener('inknote-hover-edit', onOpen)
    return () => window.removeEventListener('inknote-hover-edit', onOpen)
  }, [])

  useEffect(() => {
    if (!box) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && (e.target as HTMLElement)?.closest?.('.hover-editor')) {
        e.preventDefault()
        e.stopPropagation()
        setBox(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [box])

  if (!box || !note || note.trashed) return null
  const sealed = !!note.locked && !note.body

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (d.kind === 'move') setBox({ ...d.b, x: Math.max(0, Math.min(window.innerWidth - 80, d.b.x + dx)), y: Math.max(0, Math.min(window.innerHeight - 40, d.b.y + dy)) })
    else setBox({ ...d.b, w: Math.max(320, d.b.w + dx), h: Math.max(200, d.b.h + dy) })
  }
  const start = (kind: 'move' | 'size') => (e: React.PointerEvent) => {
    if (e.button !== 0 || (kind === 'move' && (e.target as HTMLElement).closest('button'))) return
    e.preventDefault()
    drag.current = { kind, sx: e.clientX, sy: e.clientY, b: box }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const end = (): void => {
    drag.current = null
  }

  return (
    <div className="hover-editor" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} role="dialog" aria-label={`Edit ${note.title || 'Untitled'}`}>
      <header className="hover-editor-head" onPointerDown={start('move')} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}>
        <span className="hover-editor-title">{note.title || 'Untitled'}</span>
        <span className="flex-1" />
        <button
          className="icon-btn small"
          title="Open as the main note"
          onClick={() => {
            useStore.getState().openNote(note._id)
            setBox(null)
          }}
        >
          <ExternalLink size={13} />
        </button>
        <button className="icon-btn small" title="Close (Esc)" onClick={() => setBox(null)}>
          <X size={14} />
        </button>
      </header>
      <div className="hover-editor-body">
        {sealed ? (
          <p className="board-empty">This note is locked.</p>
        ) : (
          <MarkdownEditor key={note._id} docId={note._id} value={note.body} onChange={(body) => body !== useStore.getState().notes[note._id]?.body && useStore.getState().updateNote(note._id, { body })} />
        )}
      </div>
      <span className="hover-editor-resize" onPointerDown={start('size')} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} />
    </div>
  )
}
