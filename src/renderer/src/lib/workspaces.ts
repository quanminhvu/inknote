import { create } from 'zustand'
import { useStore } from './store'
import { useTabs, type Tab } from './tabs'
import { useOutline } from './outline'
import { useSidePane } from '@/components/SidePane'
import { askTemplateQuestions } from '@/components/TemplateQuestions'
import type { Selection, ViewMode } from './types'

// Bố cục đã lưu (Workspaces): tab đang mở, ghi chú chính, ghi chú / trang web bên cạnh,
// chế độ xem, danh sách đang lọc, sidebar và Outline. Lưu trên máy này.

export interface Workspace {
  name: string
  tabs: Tab[]
  noteId: string | null
  side: { noteId: string | null; url: string | null; mode: 'read' | 'edit'; size: number }
  viewMode: ViewMode
  selection: Selection
  query: string
  sidebarHidden: boolean
  outline: boolean
  savedAt: number
}

const KEY = 'inknote:workspaces'
function read(): Workspace[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Workspace[]
    return Array.isArray(list) ? list.filter((w) => w && typeof w.name === 'string') : []
  } catch {
    return []
  }
}
export const useWorkspaces = create<{ list: Workspace[] }>(() => ({ list: read() }))
useWorkspaces.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s.list))
  } catch {
    // chỉ là tiện ích
  }
})

export function snapshot(name: string): Workspace {
  const s = useStore.getState()
  const side = useSidePane.getState()
  return {
    name,
    tabs: useTabs.getState().tabs.filter((t) => t.keep),
    noteId: s.selectedNoteId,
    side: { noteId: side.noteId, url: side.url, mode: side.mode, size: side.size },
    viewMode: s.viewMode,
    selection: s.selection,
    query: s.query,
    sidebarHidden: s.sidebarHidden,
    outline: useOutline.getState().open,
    savedAt: Date.now()
  }
}

/** Hỏi tên rồi lưu bố cục hiện tại (trùng tên thì ghi đè) */
export async function saveWorkspace(): Promise<void> {
  const answers = await askTemplateQuestions('Save Workspace', [{ label: 'Name' }], 'Save')
  const name = answers?.Name?.trim()
  if (!name) return
  const list = useWorkspaces.getState().list.filter((w) => w.name.toLowerCase() !== name.toLowerCase())
  useWorkspaces.setState({ list: [...list, snapshot(name)].sort((a, b) => a.name.localeCompare(b.name)) })
  useStore.getState().showNotice(`Saved workspace “${name}”. Open it again from ⌘K.`)
}

export function openWorkspace(name: string): void {
  const w = useWorkspaces.getState().list.find((x) => x.name === name)
  if (!w) return
  const s = useStore.getState()
  const alive = (id: string | null): id is string => !!id && !!s.notes[id] && !s.notes[id].trashed
  useTabs.setState({ tabs: w.tabs.filter((t) => alive(t.id)) })
  s.select(w.selection.kind === 'book' && !s.books[w.selection.id] ? { kind: 'all' } : w.selection)
  if (w.query) s.setQuery(w.query)
  s.setViewMode(w.viewMode)
  if (s.sidebarHidden !== w.sidebarHidden) s.toggleSidebar()
  useOutline.setState({ open: w.outline })
  if (alive(w.noteId)) s.openNote(w.noteId)
  useSidePane.setState({ noteId: alive(w.side.noteId) ? w.side.noteId : null, url: w.side.url, mode: w.side.mode, size: w.side.size })
  s.showNotice(`Workspace “${name}”.`)
}

export function deleteWorkspace(name: string): void {
  useWorkspaces.setState({ list: useWorkspaces.getState().list.filter((w) => w.name !== name) })
  useStore.getState().showNotice(`Deleted workspace “${name}”.`)
}
