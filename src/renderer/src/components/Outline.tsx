import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { X } from 'lucide-react'
import { gotoHeading, headingsOf, plainHeading, toggleOutline, type Heading } from '@/lib/outline'
import { cx } from '@/lib/util'
import { useStore } from '@/lib/store'
import { targets } from './Backlinks'
import { openMenu } from './ContextMenu'
import { addBookmark } from '@/lib/bookmarks'

/** Khoảng cách từ mép trên vùng cuộn: heading đã qua mốc này thì coi là đang đọc */
const READ_LINE = 32

/**
 * Mục lục bên phải ghi chú: liệt kê heading, bấm để nhảy tới,
 * tô đậm heading đang đọc theo vị trí cuộn của editor hoặc preview.
 */
export function Outline({ body, scope, preferPreview, noteId, paused = false }: { body: string; scope: React.RefObject<HTMLElement | null>; preferPreview: boolean; noteId?: string; paused?: boolean }): React.JSX.Element {
  const headings = useMemo(() => headingsOf(body), [body])
  const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 6)
  const [active, setActive] = useActiveHeading(scope, headings, preferPreview, paused)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    list.current?.querySelector('.outline-item.active')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <aside className="outline" aria-label="Outline">
      <header className="outline-head">
        <span>On this page</span>
        <button className="icon-btn small" title="Hide outline (Cmd/Ctrl+Shift+O)" aria-label="Hide outline" onClick={toggleOutline}>
          <X size={13} />
        </button>
      </header>
      <div className="outline-list" ref={list}>
        {headings.length === 0 && <p className="outline-empty">No headings yet. Start a line with # to add one.</p>}
        {headings.map((h, i) => (
          <button
            key={`${h.line}:${h.text}`}
            className={cx('outline-item', `level-${h.level}`, i === active && 'active')}
            style={{ paddingLeft: 10 + (h.level - minLevel) * 12 }}
            title={plainHeading(h.text)}
            onClick={() => {
              setActive(i)
              gotoHeading(h.line, i, false)
            }}
            onContextMenu={(e) => {
              if (!noteId) return
              e.preventDefault()
              const title = useStore.getState().notes[noteId]?.title || 'Untitled'
              openMenu(e, [{ label: 'Bookmark Heading', onClick: () => addBookmark('heading', noteId, `${plainHeading(h.text)} · ${title}`, h.text) }])
            }}
          >
            {plainHeading(h.text) || 'Untitled'}
          </button>
        ))}
      </div>
      {noteId && <LinkedFrom noteId={noteId} />}
    </aside>
  )
}

/** Heading đang đọc (chỉ số trong `headings`), theo vị trí cuộn của editor hoặc preview */
export function useActiveHeading(scope: React.RefObject<HTMLElement | null>, headings: Heading[], preferPreview: boolean, paused = false, delay = 260): [number, (i: number) => void] {
  const [active, setActive] = useState(-1)
  useEffect(() => {
    const root = scope.current
    // Đang ẩn: không theo dõi cuộn
    if (!root || paused) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const line = readingLine(root, preferPreview)
      let index = -1
      for (let i = 0; i < headings.length && headings[i].line <= line; i++) index = i
      setActive(index)
    }
    const schedule = (): void => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    // Lần đo đầu chờ cột trượt vào xong, để không chen vào khung hình của hiệu ứng
    const first = setTimeout(schedule, delay)
    // Sự kiện cuộn không nổi bọt: bắt ở pha capture cho cả editor lẫn preview
    root.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    return () => {
      root.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      clearTimeout(first)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scope, headings, preferPreview, paused, delay])
  return [active, setActive]
}

/** Dòng nguồn đang ở đầu vùng đọc: theo preview nếu đang xem preview, không thì theo editor */
function readingLine(root: HTMLElement, preferPreview: boolean): number {
  const preview = root.querySelector<HTMLElement>('.note-preview')
  const scroller = root.querySelector<HTMLElement>('.cm-scroller')
  if (preview && (preferPreview || !scroller)) {
    const top = preview.getBoundingClientRect().top + READ_LINE
    // Đã cuộn tới cuối thì coi như đang đọc heading cuối cùng
    if (preview.scrollTop > 0 && preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 2) return Infinity
    let line = -1
    for (const el of preview.querySelectorAll<HTMLElement>(':is(h1, h2, h3, h4, h5, h6)[data-source-line]')) {
      if (el.getBoundingClientRect().top > top) break
      line = Number(el.dataset.sourceLine)
    }
    return line
  }
  if (scroller) {
    const view = EditorView.findFromDOM(scroller)
    if (!view) return -1
    if (scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) return Infinity
    const block = view.lineBlockAtHeight(scroller.getBoundingClientRect().top + READ_LINE - view.documentTop)
    return view.state.doc.lineAt(block.from).number - 1
  }
  return -1
}

/** Ghi chú đang trỏ tới ghi chú này, dưới mục lục */
function LinkedFrom({ noteId }: { noteId: string }): React.JSX.Element | null {
  const notes = useStore((s) => s.notes)
  const links = useMemo(
    () =>
      Object.values(notes)
        .filter((n) => !n.trashed && n._id !== noteId && targets(n).has(noteId))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8),
    [notes, noteId]
  )
  if (!links.length) return null
  return (
    <section className="linked-from" aria-label="Linked from">
      <span className="linked-from-title">Linked from</span>
      {links.map((n) => (
        <button key={n._id} title={n.title || 'Untitled'} onClick={() => useStore.getState().openNote(n._id)}>
          {n.title || 'Untitled'}
        </button>
      ))}
    </section>
  )
}

/**
 * Thanh heading ở mép phải (khi cột "On this page" đang đóng): mỗi heading là một vạch ngắn,
 * vạch dài/ngắn theo cấp, vạch đang đọc sáng lên. Rê chuột vào để xem tên, bấm để nhảy tới.
 */
export function HeadingRail({ body, scope, preferPreview }: { body: string; scope: React.RefObject<HTMLElement | null>; preferPreview: boolean }): React.JSX.Element | null {
  const headings = useMemo(() => headingsOf(body), [body])
  const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 6)
  const [active, setActive] = useActiveHeading(scope, headings, preferPreview, headings.length < 2, 0)
  if (headings.length < 2) return null
  const go = (i: number): void => {
    setActive(i)
    gotoHeading(headings[i].line, i, false)
  }
  return (
    <nav className="heading-rail" aria-label="Headings">
      <div className="heading-rail-marks">
        {headings.map((h, i) => (
          <span key={`${h.line}:${h.text}`} className={cx('heading-mark', i === active && 'active')} style={{ width: Math.max(6, 18 - (h.level - minLevel) * 4) }} />
        ))}
      </div>
      <div className="heading-rail-pop">
        {headings.map((h, i) => (
          <button
            key={`${h.line}:${h.text}`}
            className={cx('outline-item', `level-${h.level}`, i === active && 'active')}
            style={{ paddingLeft: 10 + (h.level - minLevel) * 12 }}
            onClick={() => go(i)}
          >
            {plainHeading(h.text) || 'Untitled'}
          </button>
        ))}
      </div>
    </nav>
  )
}
