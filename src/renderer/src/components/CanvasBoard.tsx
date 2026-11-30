import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Globe, Group, Maximize, Minus, Plus, StickyNote } from 'lucide-react'
import { useStore } from '@/lib/store'
import { renderMarkdown } from '@/lib/markdown'
import { noteIdFromUrl, noteLinkUrl } from '@/lib/noteLinks'
import { fuzzyMatch } from '@/lib/fuzzy'
import { cx, snippet } from '@/lib/util'
import { anchor, bestSides, colorOf, newNodeId, parseCanvas, PRESET_COLORS, serializeCanvas, type CanvasData, type CanvasEdge, type CanvasNode, type Side } from '@/lib/canvas'
import { openMenu } from './ContextMenu'
import { NOTE_MIME } from './Sidebar'

// Bảng trắng vô hạn: thẻ chữ, thẻ ghi chú, thẻ link, nhóm; nối bằng mũi tên.
//   Kéo nền / cuộn: di chuyển · ⌘/Ctrl + cuộn: phóng to · Bấm đúp nền: thêm thẻ chữ
//   Kéo chấm ở cạnh thẻ sang thẻ khác: nối mũi tên · Delete: xoá phần đang chọn
//   Kéo ghi chú từ danh sách thả vào: thẻ ghi chú

interface View {
  x: number
  y: number
  zoom: number
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'move'; sx: number; sy: number; start: Map<string, { x: number; y: number }>; moved: boolean }
  | { kind: 'resize'; id: string; sx: number; sy: number; w: number; h: number }
  | { kind: 'connect'; from: string; side: Side; x: number; y: number }

const SIDES: Side[] = ['top', 'right', 'bottom', 'left']

export function CanvasBoard({ body, onChange }: { body: string; onChange?: (body: string) => void }): React.JSX.Element {
  const readOnly = !onChange
  const [data, setData] = useState<CanvasData>(() => parseCanvas(body))
  const [view, setView] = useState<View>({ x: 80, y: 60, zoom: 1 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [picker, setPicker] = useState<'note' | 'link' | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const written = useRef(body)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dataRef = useRef(data)
  dataRef.current = data

  // Nội dung đổi từ bên ngoài (lịch sử phiên bản, đồng bộ…): đọc lại
  useEffect(() => {
    if (body !== written.current) {
      written.current = body
      setData(parseCanvas(body))
    }
  }, [body])

  const save = (next: CanvasData): void => {
    setData(next)
    if (!onChange) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const out = serializeCanvas(written.current, next)
      written.current = out
      onChange(out)
    }, 250)
  }
  // Lưu ngay phần đang chờ khi rời ghi chú
  useEffect(
    () => () => {
      if (timer.current && onChange) {
        clearTimeout(timer.current)
        const out = serializeCanvas(written.current, dataRef.current)
        if (out !== written.current) onChange(out)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes])

  const toWorld = (cx: number, cy: number): { x: number; y: number } => {
    const r = host.current!.getBoundingClientRect()
    return { x: (cx - r.left - view.x) / view.zoom, y: (cy - r.top - view.y) / view.zoom }
  }
  const center = (): { x: number; y: number } => {
    const r = host.current!.getBoundingClientRect()
    return toWorld(r.left + r.width / 2, r.top + r.height / 2)
  }

  const addNode = (node: Omit<CanvasNode, 'id'>, edit = false): void => {
    const n = { ...node, id: newNodeId() }
    save({ ...dataRef.current, nodes: node.type === 'group' ? [n, ...dataRef.current.nodes] : [...dataRef.current.nodes, n] })
    setSelected(new Set([n.id]))
    if (edit) setEditing(n.id)
  }

  const removeSelected = (): void => {
    if (!selected.size) return
    const d = dataRef.current
    save({ nodes: d.nodes.filter((n) => !selected.has(n.id)), edges: d.edges.filter((e) => !selected.has(e.id) && !selected.has(e.fromNode) && !selected.has(e.toNode)) })
    setSelected(new Set())
  }

  const fit = (): void => {
    const r = host.current?.getBoundingClientRect()
    if (!r || !data.nodes.length) return setView({ x: 80, y: 60, zoom: 1 })
    const minX = Math.min(...data.nodes.map((n) => n.x))
    const minY = Math.min(...data.nodes.map((n) => n.y))
    const maxX = Math.max(...data.nodes.map((n) => n.x + n.width))
    const maxY = Math.max(...data.nodes.map((n) => n.y + n.height))
    const zoom = Math.min(1.5, Math.max(0.2, Math.min((r.width - 80) / (maxX - minX || 1), (r.height - 80) / (maxY - minY || 1))))
    setView({ zoom, x: (r.width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom })
  }
  // Lần đầu mở: canh cho thấy hết các thẻ
  useEffect(() => {
    requestAnimationFrame(fit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const zoomAt = (factor: number, cx?: number, cy?: number): void => {
    const r = host.current!.getBoundingClientRect()
    const px = (cx ?? r.left + r.width / 2) - r.left
    const py = (cy ?? r.top + r.height / 2) - r.top
    setView((v) => {
      const zoom = Math.min(3, Math.max(0.15, v.zoom * factor))
      return { zoom, x: px - ((px - v.x) * zoom) / v.zoom, y: py - ((py - v.y) * zoom) / v.zoom }
    })
  }

  // Cuộn: di chuyển; ⌘/Ctrl + cuộn (hoặc chụm hai ngón): phóng to. Gắn thủ công để chặn được cuộn trang.
  useEffect(() => {
    const el = host.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if ((e.target as HTMLElement).closest('.canvas-text-edit, .canvas-picker')) return
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY)
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  // Phím: Delete xoá, Esc bỏ chọn, ⌘A chọn hết (chỉ khi bảng đang được focus và không sửa chữ)
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (editing || readOnly || (e.target as HTMLElement).closest('input, textarea')) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      removeSelected()
    } else if (e.key === 'Escape') setSelected(new Set())
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setSelected(new Set(data.nodes.map((n) => n.id)))
    } else if (e.key === 'Enter' && selected.size === 1) {
      const n = byId.get([...selected][0])
      if (n?.type === 'text') {
        e.preventDefault()
        setEditing(n.id)
      }
    }
  }

  const startMove = (e: React.PointerEvent, node: CanvasNode): void => {
    if (e.button !== 0 || readOnly || editing === node.id) return
    e.stopPropagation()
    host.current?.focus()
    let sel = selected
    if (e.shiftKey) {
      sel = new Set(selected)
      if (sel.has(node.id)) sel.delete(node.id)
      else sel.add(node.id)
    } else if (!selected.has(node.id)) sel = new Set([node.id])
    setSelected(sel)
    // Kéo nhóm: kéo theo các thẻ nằm trong nhóm
    const moving = new Set(sel)
    for (const id of sel) {
      const g = byId.get(id)
      if (g?.type !== 'group') continue
      for (const n of data.nodes) if (n.id !== g.id && n.x >= g.x && n.y >= g.y && n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height) moving.add(n.id)
    }
    const start = new Map([...moving].map((id) => [id, { x: byId.get(id)!.x, y: byId.get(id)!.y }]))
    setDrag({ kind: 'move', sx: e.clientX, sy: e.clientY, start, moved: false })
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    if (!drag) return
    if (drag.kind === 'pan') setView((v) => ({ ...v, x: drag.vx + e.clientX - drag.sx, y: drag.vy + e.clientY - drag.sy }))
    else if (drag.kind === 'move') {
      const dx = (e.clientX - drag.sx) / view.zoom
      const dy = (e.clientY - drag.sy) / view.zoom
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      setData((d) => ({ ...d, nodes: d.nodes.map((n) => (drag.start.has(n.id) ? { ...n, x: Math.round(drag.start.get(n.id)!.x + dx), y: Math.round(drag.start.get(n.id)!.y + dy) } : n)) }))
    } else if (drag.kind === 'resize') {
      const w = Math.max(80, Math.round(drag.w + (e.clientX - drag.sx) / view.zoom))
      const h = Math.max(40, Math.round(drag.h + (e.clientY - drag.sy) / view.zoom))
      setData((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === drag.id ? { ...n, width: w, height: h } : n)) }))
    } else if (drag.kind === 'connect') {
      const p = toWorld(e.clientX, e.clientY)
      setDrag({ ...drag, x: p.x, y: p.y })
    }
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    if (!drag) return
    if (drag.kind === 'move' || drag.kind === 'resize') {
      if (drag.kind === 'resize' || drag.moved) save(dataRef.current)
    } else if (drag.kind === 'connect') {
      const p = toWorld(e.clientX, e.clientY)
      // Thả lên thẻ nào (trên cùng) thì nối tới thẻ đó; thẻ nằm trong nhóm được ưu tiên hơn nhóm
      const hits = data.nodes.filter((n) => n.id !== drag.from && p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height)
      const target = hits.find((n) => n.type !== 'group') ?? hits[0]
      const from = byId.get(drag.from)
      if (target && from) {
        const toSide = bestSides(from, target)[1]
        const edge: CanvasEdge = { id: newNodeId(), fromNode: from.id, fromSide: drag.side, toNode: target.id, toSide }
        save({ ...dataRef.current, edges: [...dataRef.current.edges, edge] })
        setSelected(new Set([edge.id]))
      }
    }
    setDrag(null)
  }

  const nodeMenu = (e: React.MouseEvent, node: CanvasNode): void => {
    e.preventDefault()
    e.stopPropagation()
    if (!selected.has(node.id)) setSelected(new Set([node.id]))
    const setColor = (color?: string): void => save({ ...dataRef.current, nodes: dataRef.current.nodes.map((n) => (n.id === node.id ? { ...n, color } : n)) })
    openMenu(e, [
      ...(node.type === 'text' && !readOnly ? [{ label: 'Edit Text', onClick: () => setEditing(node.id) }] : []),
      ...(node.type === 'group' && !readOnly ? [{ label: 'Rename Group', onClick: () => setEditing(node.id) }] : []),
      ...(node.type === 'file' && node.file ? [{ label: 'Open Note', onClick: () => openFile(node) }] : []),
      ...(node.type === 'link' && node.url ? [{ label: 'Open Link', onClick: () => openLink(node.url!) }] : []),
      ...(readOnly
        ? []
        : [
            { label: 'No Color', checked: !node.color, onClick: () => setColor(undefined) },
            ...PRESET_COLORS.map(([k, c]) => ({ label: ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple'][Number(k) - 1], checked: node.color === k, icon: <span className="canvas-swatch" style={{ background: c }} />, onClick: () => setColor(k) })),
            { label: 'Delete', danger: true, onClick: removeSelected }
          ])
    ])
  }

  const edgeMenu = (e: React.MouseEvent, edge: CanvasEdge): void => {
    e.preventDefault()
    e.stopPropagation()
    setSelected(new Set([edge.id]))
    if (readOnly) return
    const patch = (p: Partial<CanvasEdge>): void => save({ ...dataRef.current, edges: dataRef.current.edges.map((x) => (x.id === edge.id ? { ...x, ...p } : x)) })
    openMenu(e, [
      { label: 'Arrow', checked: edge.toEnd !== 'none', onClick: () => patch({ toEnd: edge.toEnd === 'none' ? undefined : 'none' }) },
      { label: 'Reverse Direction', onClick: () => patch({ fromNode: edge.toNode, toNode: edge.fromNode, fromSide: edge.toSide, toSide: edge.fromSide }) },
      { label: 'Delete', danger: true, onClick: () => save({ ...dataRef.current, edges: dataRef.current.edges.filter((x) => x.id !== edge.id) }) }
    ])
  }

  const commitText = (id: string, value: string): void => {
    setEditing(null)
    const d = dataRef.current
    const node = d.nodes.find((n) => n.id === id)
    if (!node) return
    if (node.type === 'group') save({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, label: value } : n)) })
    else if (!value.trim() && !node.text) save({ nodes: d.nodes.filter((n) => n.id !== id), edges: d.edges.filter((x) => x.fromNode !== id && x.toNode !== id) })
    else if (value !== node.text) save({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, text: value } : n)) })
  }

  const groups = data.nodes.filter((n) => n.type === 'group')
  const cards = data.nodes.filter((n) => n.type !== 'group')

  return (
    <div
      ref={host}
      className={cx('canvas', drag?.kind === 'pan' && 'panning')}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('.canvas-toolbar, .canvas-picker')) return
        host.current?.focus()
        setSelected(new Set())
        setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y })
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={(e) => {
        if (readOnly || (e.target as HTMLElement).closest('.canvas-node, .canvas-toolbar, .canvas-picker')) return
        const p = toWorld(e.clientX, e.clientY)
        addNode({ type: 'text', x: Math.round(p.x - 130), y: Math.round(p.y - 40), width: 260, height: 100, text: '' }, true)
      }}
      onDragOver={(e) => {
        if (!readOnly && e.dataTransfer.types.includes(NOTE_MIME)) e.preventDefault()
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(NOTE_MIME)
        if (!id || readOnly) return
        e.preventDefault()
        const p = toWorld(e.clientX, e.clientY)
        addNode({ type: 'file', file: noteLinkUrl(id), x: Math.round(p.x - 140), y: Math.round(p.y - 60), width: 280, height: 160 })
      }}
    >
      <div className="canvas-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {groups.map((n) => (
          <NodeBox key={n.id} node={n} selected={selected.has(n.id)} editing={editing === n.id} readOnly={readOnly} onPointerDown={(e) => startMove(e, n)} onMenu={(e) => nodeMenu(e, n)} onCommit={commitText} onResize={(e) => startResize(e, n)} onConnect={(e, side) => startConnect(e, n, side)} onEdit={() => !readOnly && setEditing(n.id)} />
        ))}
        <svg className="canvas-edges" width="1" height="1">
          <defs>
            <marker id="canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
            </marker>
          </defs>
          {data.edges.map((edge) => {
            const a = byId.get(edge.fromNode)
            const b = byId.get(edge.toNode)
            if (!a || !b) return null
            const [fs, ts] = bestSides(a, b)
            const d = edgePath(a, edge.fromSide ?? fs, b, edge.toSide ?? ts)
            const color = colorOf(edge.color)
            return (
              <g key={edge.id} className={cx('canvas-edge', selected.has(edge.id) && 'selected')} style={color ? ({ '--edge': color } as React.CSSProperties) : undefined}>
                <path className="canvas-edge-hit" d={d} onPointerDown={(e) => (e.stopPropagation(), setSelected(new Set([edge.id])), host.current?.focus())} onContextMenu={(e) => edgeMenu(e, edge)} />
                <path className="canvas-edge-line" d={d} markerEnd={edge.toEnd === 'none' ? undefined : 'url(#canvas-arrow)'} />
              </g>
            )
          })}
          {drag?.kind === 'connect' && byId.get(drag.from) && (() => {
            const p = anchor(byId.get(drag.from)!, drag.side)
            return <path className="canvas-edge-line pending" d={`M${p.x},${p.y} L${drag.x},${drag.y}`} />
          })()}
        </svg>
        {cards.map((n) => (
          <NodeBox key={n.id} node={n} selected={selected.has(n.id)} editing={editing === n.id} readOnly={readOnly} onPointerDown={(e) => startMove(e, n)} onMenu={(e) => nodeMenu(e, n)} onCommit={commitText} onResize={(e) => startResize(e, n)} onConnect={(e, side) => startConnect(e, n, side)} onEdit={() => (n.type === 'text' ? !readOnly && setEditing(n.id) : n.type === 'file' ? openFile(n) : n.url && openLink(n.url))} />
        ))}
      </div>

      {!data.nodes.length && <p className="canvas-empty">Double-click to add a card, or drag a note here from the list.</p>}

      <div className="canvas-toolbar" onPointerDown={(e) => e.stopPropagation()}>
        {!readOnly && (
          <>
            <button className="icon-btn" title="Add a card" onClick={() => { const c = center(); addNode({ type: 'text', x: Math.round(c.x - 130), y: Math.round(c.y - 50), width: 260, height: 100, text: '' }, true) }}>
              <StickyNote size={15} />
            </button>
            <button className={cx('icon-btn', picker === 'note' && 'on')} title="Add a note" onClick={() => setPicker(picker === 'note' ? null : 'note')}>
              <FileText size={15} />
            </button>
            <button className={cx('icon-btn', picker === 'link' && 'on')} title="Add a web link" onClick={() => setPicker(picker === 'link' ? null : 'link')}>
              <Globe size={15} />
            </button>
            <button className="icon-btn" title="Add a group" onClick={() => { const c = center(); addNode({ type: 'group', x: Math.round(c.x - 250), y: Math.round(c.y - 160), width: 500, height: 320, label: 'Group' }) }}>
              <Group size={15} />
            </button>
            <span className="canvas-sep" />
          </>
        )}
        <button className="icon-btn" title="Zoom out" onClick={() => zoomAt(1 / 1.2)}>
          <Minus size={15} />
        </button>
        <button className="text-btn canvas-zoom" title="Reset zoom" onClick={() => setView((v) => ({ ...v, zoom: 1 }))}>
          {Math.round(view.zoom * 100)}%
        </button>
        <button className="icon-btn" title="Zoom in" onClick={() => zoomAt(1.2)}>
          <Plus size={15} />
        </button>
        <button className="icon-btn" title="Fit to view" onClick={fit}>
          <Maximize size={14} />
        </button>
      </div>
      {picker && (
        <Picker
          kind={picker}
          onClose={() => setPicker(null)}
          onPick={(value) => {
            setPicker(null)
            const c = center()
            if (picker === 'note') addNode({ type: 'file', file: noteLinkUrl(value), x: Math.round(c.x - 140), y: Math.round(c.y - 80), width: 280, height: 160 })
            else addNode({ type: 'link', url: value, x: Math.round(c.x - 140), y: Math.round(c.y - 40), width: 280, height: 80 })
          }}
        />
      )}
    </div>
  )

  function startResize(e: React.PointerEvent, n: CanvasNode): void {
    if (readOnly) return
    e.stopPropagation()
    setSelected(new Set([n.id]))
    setDrag({ kind: 'resize', id: n.id, sx: e.clientX, sy: e.clientY, w: n.width, h: n.height })
  }
  function startConnect(e: React.PointerEvent, n: CanvasNode, side: Side): void {
    if (readOnly) return
    e.stopPropagation()
    const p = anchor(n, side)
    setDrag({ kind: 'connect', from: n.id, side, x: p.x, y: p.y })
  }
}

function openFile(n: CanvasNode): void {
  const id = n.file ? noteIdFromUrl(n.file) : null
  if (id && !useStore.getState().openNote(id)) useStore.getState().showNotice('That note no longer exists.', 'error')
}
function openLink(url: string): void {
  window.dispatchEvent(new CustomEvent('inknote-open-web', { detail: url }))
}

/** Đường cong nối hai thẻ, đi ra theo hướng của cạnh */
function edgePath(a: CanvasNode, as: Side, b: CanvasNode, bs: Side): string {
  const p = anchor(a, as)
  const q = anchor(b, bs)
  const d = Math.max(40, Math.hypot(q.x - p.x, q.y - p.y) / 3)
  const off = (s: Side): [number, number] => (s === 'top' ? [0, -d] : s === 'bottom' ? [0, d] : s === 'left' ? [-d, 0] : [d, 0])
  const [ax, ay] = off(as)
  const [bx, by] = off(bs)
  return `M${p.x},${p.y} C${p.x + ax},${p.y + ay} ${q.x + bx},${q.y + by} ${q.x},${q.y}`
}

function NodeBox({
  node,
  selected,
  editing,
  readOnly,
  onPointerDown,
  onMenu,
  onCommit,
  onResize,
  onConnect,
  onEdit
}: {
  node: CanvasNode
  selected: boolean
  editing: boolean
  readOnly: boolean
  onPointerDown: (e: React.PointerEvent) => void
  onMenu: (e: React.MouseEvent) => void
  onCommit: (id: string, value: string) => void
  onResize: (e: React.PointerEvent) => void
  onConnect: (e: React.PointerEvent, side: Side) => void
  onEdit: () => void
}): React.JSX.Element {
  const color = colorOf(node.color)
  const style = { left: node.x, top: node.y, width: node.width, height: node.height, ...(color ? { '--card': color } : {}) } as React.CSSProperties
  return (
    <div
      className={cx('canvas-node', `canvas-${node.type}`, selected && 'selected', color && 'colored')}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onEdit()
      }}
      onContextMenu={onMenu}
    >
      {node.type === 'group' ? (
        editing ? (
          <input className="canvas-group-edit" autoFocus defaultValue={node.label ?? ''} onPointerDown={(e) => e.stopPropagation()} onBlur={(e) => onCommit(node.id, e.currentTarget.value)} onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()} />
        ) : (
          <span className="canvas-group-label">{node.label || 'Group'}</span>
        )
      ) : node.type === 'text' ? (
        editing ? (
          <textarea
            className="canvas-text-edit"
            autoFocus
            defaultValue={node.text ?? ''}
            placeholder="Write Markdown…"
            onPointerDown={(e) => e.stopPropagation()}
            onBlur={(e) => onCommit(node.id, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.currentTarget.blur()
            }}
          />
        ) : (
          <div className="canvas-text markdown-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(node.text ?? '') }} />
        )
      ) : node.type === 'file' ? (
        <FileCard url={node.file ?? ''} />
      ) : (
        <div className="canvas-link">
          <Globe size={14} />
          <div>
            <div className="canvas-link-host">{hostOf(node.url ?? '')}</div>
            <div className="canvas-link-url">{node.url}</div>
          </div>
        </div>
      )}
      {!readOnly && !editing && (
        <>
          {SIDES.map((side) => (
            <span key={side} className={`canvas-handle h-${side}`} title="Drag to connect" onPointerDown={(e) => onConnect(e, side)} />
          ))}
          <span className="canvas-resize" onPointerDown={onResize} />
        </>
      )}
    </div>
  )
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function FileCard({ url }: { url: string }): React.JSX.Element {
  const id = noteIdFromUrl(url)
  const note = useStore((s) => (id ? s.notes[id] : undefined))
  if (!note || note.trashed) return <div className="canvas-file missing">This note no longer exists.</div>
  return (
    <div className="canvas-file">
      <div className="canvas-file-title">
        <FileText size={13} />
        {note.title || 'Untitled'}
      </div>
      <div className="canvas-file-body">{note.locked && !note.body ? 'Locked' : snippet(note.body, 400)}</div>
    </div>
  )
}

function Picker({ kind, onPick, onClose }: { kind: 'note' | 'link'; onPick: (value: string) => void; onClose: () => void }): React.JSX.Element {
  const [q, setQ] = useState('')
  const notes = useStore((s) => s.notes)
  const list = useMemo(() => {
    if (kind !== 'note') return []
    const all = Object.values(notes).filter((n) => !n.trashed)
    if (!q.trim()) return all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8)
    return all
      .map((n) => ({ n, m: fuzzyMatch(q, n.title || 'Untitled') }))
      .filter((x) => x.m)
      .sort((a, b) => b.m!.score - a.m!.score)
      .slice(0, 8)
      .map((x) => x.n)
  }, [kind, notes, q])
  return (
    <div className="canvas-picker" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input
        autoFocus
        value={q}
        placeholder={kind === 'note' ? 'Find a note…' : 'https://…'}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
          if (e.key === 'Enter') {
            if (kind === 'note' && list[0]) onPick(list[0]._id)
            if (kind === 'link' && q.trim()) onPick(/^https?:\/\//.test(q.trim()) ? q.trim() : `https://${q.trim()}`)
          }
        }}
        onBlur={() => setTimeout(onClose, 150)}
      />
      {list.map((n) => (
        <button key={n._id} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(n._id)}>
          {n.title || 'Untitled'}
        </button>
      ))}
    </div>
  )
}
