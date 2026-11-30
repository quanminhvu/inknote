import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useEditorPrefs } from '@/lib/editorPrefs'
import { decorateToc } from '@/lib/toc'
import { decorateFolding } from '@/lib/previewFold'
import { runCodeBlock } from '@/lib/codeRun'
import { X } from 'lucide-react'
import { renderMermaidIn } from '@/lib/mermaid'
import { fillGithubEmbeds, renderMarkdown } from '@/lib/markdown'
import { decorateAudioLinks, fileIdFromUrl, openAttachment, resolveFileUrls, useFileTick } from '@/lib/attachments'
import { followNoteLink } from '@/lib/noteLinks'
import { previewLinkOut, previewLinkOver } from '@/lib/noteHover'
import { decorateDueDates } from '@/lib/dueDates'
import { decorateFilePaths, openCodePath } from '@/lib/filePaths'
import { PreviewFind } from './PreviewFind'
import { fillEmbeds } from '@/lib/embeds'
import { useStore } from '@/lib/store'
import { mountBases, unmountBases, type BaseRoots } from './baseMount'

interface Props {
  source: string
  /** Bỏ trống thì các checkbox chỉ để xem. */
  onToggleTask?: (index: number) => void
  /** Bật ⌘F để tìm trong preview (chỉ preview chính của ghi chú) */
  findable?: boolean
  /** Ghi chú đang xem (để bảng base không liệt kê chính nó) */
  selfId?: string
}

export function Preview({ source, onToggleTask, findable, selfId }: Props): React.JSX.Element {
  // Đổi tùy chọn xuống dòng thì dựng lại
  const breaks = useEditorPrefs((p) => p.breaks)
  const rendered = useMemo(() => renderMarkdown(source), [source, breaks])
  const fileTick = useFileTick((s) => s.tick)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => resolveFileUrls(rendered), [rendered, fileTick])
  const rootRef = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  // Mục đã gập ở bản xem (giữ qua các lần dựng lại khi đang sửa)
  const folded = useRef(new Set<string>())
  const baseRoots = useRef<BaseRoots>(new Map())
  const selfRef = useRef(selfId)
  selfRef.current = selfId
  const [viewer, setViewer] = useState<string | null>(null)
  const [finding, setFinding] = useState(false)

  // ⌘F khi con trỏ không ở trong editor: tìm trong preview (trong editor, CodeMirror tự lo)
  useEffect(() => {
    if (!findable) return
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return
      if ((document.activeElement as HTMLElement | null)?.closest?.('.cm-editor')) return
      if (!rootRef.current?.isConnected) return
      e.preventDefault()
      setFinding(true)
      // Đã mở thì chọn lại chữ trong ô tìm
      document.querySelector<HTMLInputElement>('.preview-find input')?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [findable])

  // Sau mỗi lần HTML đổi: gắn lại sơ đồ Mermaid (từ cache, hoặc vẽ mới)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const gen = ++generation.current
    renderMermaidIn(root, () => generation.current === gen)
    fillGithubEmbeds(root)
    decorateDueDates(root)
    decorateFilePaths(root)
    decorateToc(root)
    decorateFolding(root, folded.current)
    mountBases(root, baseRoots.current, selfId)
    fillEmbeds(root)
    decorateAudioLinks(root)
  }, [html])

  // Ghi chú được nhúng thay đổi: điền lại phần nhúng
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        const root = rootRef.current
        if (s.notes !== prev.notes && root?.querySelector('.note-embed')) fillEmbeds(root)
      }),
    []
  )

  // Gỡ các bảng base khi bản xem đóng
  useEffect(() => () => unmountBases(baseRoots.current), [])

  // Đổi theme: vẽ lại sơ đồ với màu mới
  useEffect(() => {
    const onTheme = (): void => {
      const root = rootRef.current
      if (!root) return
      root.querySelectorAll('.mermaid-block').forEach((b) => b.classList.remove('rendered', 'failed'))
      const gen = ++generation.current
      renderMermaidIn(root, () => generation.current === gen)
    }
    window.addEventListener('inknote-theme', onTheme)
    return () => window.removeEventListener('inknote-theme', onTheme)
  }, [])

  useEffect(() => {
    const onGoto = (e: Event): void => {
      const { index, line, noteId } = (e as CustomEvent<{ index: number; line: number; noteId?: string | null }>).detail
      const root = rootRef.current
      if (!root?.isConnected) return
      if (noteId && selfRef.current && noteId !== selfRef.current) return
      // Tìm heading theo dòng nguồn; không có thì theo thứ tự heading; nhảy tới đoạn (index < 0): khối gần nhất tới dòng đó
      const nearest = (): Element | undefined => {
        let best: Element | undefined
        for (const el of root.querySelectorAll<HTMLElement>('[data-source-line]')) {
          if (Number(el.dataset.sourceLine) <= line) best = el
          else break
        }
        return best
      }
      const target = root.querySelector(`:is(h1, h2, h3, h4, h5, h6)[data-source-line="${line}"]`) ?? (index >= 0 ? root.querySelectorAll('h1, h2, h3, h4, h5, h6')[index] : nearest())
      target?.scrollIntoView({ block: 'start' })
    }
    window.addEventListener('inknote-goto', onGoto)
    return () => window.removeEventListener('inknote-goto', onGoto)
  }, [])

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement
    // Bảng base tự xử lý chuột của nó
    if (target.closest('.base-view, .tasks-view')) return

    const codePath = target.closest<HTMLElement>('.file-path')
    if (codePath?.dataset.path) {
      void openCodePath(codePath.dataset.path, Number(codePath.dataset.line), Number(codePath.dataset.col))
      return
    }

    const link = target.closest('a')
    if (link) {
      event.preventDefault()
      const href = link.getAttribute('href') ?? ''
      if (followNoteLink(href)) return
      const fileId = fileIdFromUrl(href)
      if (fileId) {
        void openAttachment(fileId)
        return
      }
      // ⌥-click: mở trang trong Web viewer (khung bên phải), không thì trình duyệt
      if (event.altKey && /^https?:/i.test(href)) window.dispatchEvent(new CustomEvent('inknote-open-web', { detail: href }))
      else if (/^(https?:|mailto:)/i.test(href)) window.open(href)
      else if (href.startsWith('#')) {
        event.currentTarget.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ block: 'start' })
      }
      return
    }

    if (target instanceof HTMLImageElement && target.src) {
      // Ảnh đính kèm: mở trình xem file (tên, cỡ thật, ← → qua các ảnh khác trong ghi chú)
      const hex = target.dataset.file
      if (hex) {
        const id = `file:${hex}`
        const ids = [...new Set([...event.currentTarget.querySelectorAll<HTMLImageElement>('img[data-file]')].map((img) => `file:${img.dataset.file}`))]
        window.dispatchEvent(new CustomEvent('inknote-view-file', { detail: { ids, start: ids.indexOf(id) } }))
        return
      }
      setViewer(`<img src="${target.src.replace(/"/g, '&quot;')}" alt="" />`)
      return
    }

    const diagram = target.closest('.mermaid-block.rendered .mermaid-out')
    if (diagram) {
      setViewer(diagram.innerHTML)
      return
    }

    if (target instanceof HTMLButtonElement && target.classList.contains('code-run')) {
      void runCodeBlock(target)
      return
    }

    if (target instanceof HTMLButtonElement && target.classList.contains('code-copy')) {
      const code = target.parentElement?.querySelector('code')?.textContent ?? ''
      void navigator.clipboard.writeText(code.replace(/\n$/, '')).then(() => {
        target.textContent = 'Copied'
        setTimeout(() => (target.textContent = 'Copy'), 1200)
      })
      return
    }

    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      event.preventDefault()
      if (!onToggleTask) return
      const boxes = [...event.currentTarget.querySelectorAll('input.task-list-item-checkbox')]
      const index = boxes.indexOf(target)
      if (index >= 0) onToggleTask(index)
    }
  }

  if (!source.trim()) {
    return <div className="preview preview-empty">Nothing to preview yet.</div>
  }

  return (
    <>
      {finding && <PreviewFind root={rootRef} html={html} onClose={() => setFinding(false)} />}
      <div ref={rootRef} className="preview markdown-body" onClick={handleClick} onMouseOver={previewLinkOver} onMouseOut={previewLinkOut} dangerouslySetInnerHTML={{ __html: html }} />
      {viewer && <DiagramViewer svg={viewer} onClose={() => setViewer(null)} />}
    </>
  )
}

/** Xem sơ đồ toàn màn hình: cuộn chuột để phóng to/thu nhỏ, kéo để di chuyển. */
function DiagramViewer({ svg, onClose }: { svg: string; onClose: () => void }): React.JSX.Element {
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div
      className="diagram-viewer"
      onWheel={(e) => setZoom((z) => Math.min(6, Math.max(0.3, z * (e.deltaY < 0 ? 1.1 : 0.9))))}
      onMouseDown={(e) => (drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y })}
      onMouseMove={(e) => drag.current && setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })}
      onMouseUp={() => (drag.current = null)}
      onMouseLeave={() => (drag.current = null)}
    >
      <div
        className="diagram-canvas"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="diagram-tools" onMouseDown={(e) => e.stopPropagation()}>
        <span>{Math.round(zoom * 100)}%</span>
        <button className="text-btn" onClick={() => (setZoom(1), setPan({ x: 0, y: 0 }))}>
          Reset
        </button>
        <button className="icon-btn" title="Close (Esc)" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}
