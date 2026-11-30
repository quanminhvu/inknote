// Canvas: bảng trắng vô hạn (theo định dạng JSON Canvas của Obsidian, jsoncanvas.org).
// Lưu trong ghi chú:
//
//   ---
//   view: canvas
//   ---
//   ```json
//   { "nodes": [...], "edges": [...] }
//   ```

export type Side = 'top' | 'right' | 'bottom' | 'left'

export interface CanvasNode {
  id: string
  type: 'text' | 'file' | 'link' | 'group'
  x: number
  y: number
  width: number
  height: number
  /** text: chữ Markdown */
  text?: string
  /** file: ghi chú (inknote://note/<hex>) */
  file?: string
  /** link: địa chỉ web */
  url?: string
  /** group: tên nhóm */
  label?: string
  /** "1"–"6" (màu có sẵn) hoặc #rrggbb */
  color?: string
}

export interface CanvasEdge {
  id: string
  fromNode: string
  fromSide?: Side
  toNode: string
  toSide?: Side
  toEnd?: 'none' | 'arrow'
  label?: string
  color?: string
}

export interface CanvasData {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const JSON_BLOCK = /```json[^\n]*\n([\s\S]*?)\n```/

export function isCanvas(body: string): boolean {
  const fm = FRONT.exec(body)
  return !!fm && /^view:[ \t]*["']?canvas["']?[ \t]*$/im.test(fm[1])
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : d)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const SIDES: Side[] = ['top', 'right', 'bottom', 'left']

export function parseCanvas(body: string): CanvasData {
  const m = JSON_BLOCK.exec(body)
  if (!m) return { nodes: [], edges: [] }
  try {
    const raw = JSON.parse(m[1]) as { nodes?: unknown[]; edges?: unknown[] }
    const nodes: CanvasNode[] = (Array.isArray(raw.nodes) ? raw.nodes : [])
      .filter((n): n is Record<string, unknown> => !!n && typeof n === 'object')
      .filter((n) => typeof n.id === 'string' && ['text', 'file', 'link', 'group'].includes(n.type as string))
      .map((n) => ({
        id: n.id as string,
        type: n.type as CanvasNode['type'],
        x: num(n.x, 0),
        y: num(n.y, 0),
        width: Math.max(60, num(n.width, 260)),
        height: Math.max(40, num(n.height, 120)),
        ...(str(n.text) !== undefined ? { text: str(n.text) } : {}),
        ...(str(n.file) ? { file: str(n.file) } : {}),
        ...(str(n.url) ? { url: str(n.url) } : {}),
        ...(str(n.label) !== undefined ? { label: str(n.label) } : {}),
        ...(str(n.color) ? { color: str(n.color) } : {})
      }))
    const ids = new Set(nodes.map((n) => n.id))
    const edges: CanvasEdge[] = (Array.isArray(raw.edges) ? raw.edges : [])
      .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
      .filter((e) => typeof e.id === 'string' && ids.has(e.fromNode as string) && ids.has(e.toNode as string))
      .map((e) => ({
        id: e.id as string,
        fromNode: e.fromNode as string,
        toNode: e.toNode as string,
        ...(SIDES.includes(e.fromSide as Side) ? { fromSide: e.fromSide as Side } : {}),
        ...(SIDES.includes(e.toSide as Side) ? { toSide: e.toSide as Side } : {}),
        ...(e.toEnd === 'none' ? { toEnd: 'none' as const } : {}),
        ...(str(e.label) ? { label: str(e.label) } : {}),
        ...(str(e.color) ? { color: str(e.color) } : {})
      }))
    return { nodes, edges }
  } catch {
    return { nodes: [], edges: [] }
  }
}

export function serializeCanvas(body: string, data: CanvasData): string {
  const json = '```json\n' + JSON.stringify(data, null, 1) + '\n```'
  if (JSON_BLOCK.test(body)) return body.replace(JSON_BLOCK, () => json)
  const fm = FRONT.exec(body)
  const head = fm ? body.slice(0, fm[0].length) : '---\nview: canvas\n---\n'
  return `${head}${json}\n`
}

export const NEW_CANVAS = '---\nview: canvas\n---\n```json\n{"nodes":[],"edges":[]}\n```\n'

export const newNodeId = (): string => Math.random().toString(16).slice(2, 18).padEnd(16, '0')

/** Điểm giữa một cạnh của thẻ (để nối mũi tên) */
export function anchor(n: CanvasNode, side: Side): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: n.x + n.width / 2, y: n.y }
    case 'bottom':
      return { x: n.x + n.width / 2, y: n.y + n.height }
    case 'left':
      return { x: n.x, y: n.y + n.height / 2 }
    default:
      return { x: n.x + n.width, y: n.y + n.height / 2 }
  }
}

/** Cạnh gần nhau nhất giữa hai thẻ (khi mũi tên không ghi rõ cạnh) */
export function bestSides(a: CanvasNode, b: CanvasNode): [Side, Side] {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2)
  const dy = b.y + b.height / 2 - (a.y + a.height / 2)
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? ['right', 'left'] : ['left', 'right']
  return dy > 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

const PRESET: Record<string, string> = { '1': '#e5484d', '2': '#f08c1a', '3': '#e2b714', '4': '#2fb457', '5': '#1ba7c9', '6': '#9b59d0' }
export const colorOf = (c?: string): string | undefined => (c ? PRESET[c] ?? (/^#[0-9a-f]{6}$/i.test(c) ? c : undefined) : undefined)
export const PRESET_COLORS = Object.entries(PRESET)
