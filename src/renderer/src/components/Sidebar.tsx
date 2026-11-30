import { AppearancePicker } from './AppearancePicker'
import type { AppearanceTarget } from './AppearancePicker'
import { useMemo, useState } from 'react'
import { openActivity } from './ActivityPanel'
import { ArrowUpToLine, CalendarDays, ChartNoAxesColumn, ChevronDown, ChevronRight, Copy, Download, Eraser, FileText, FolderPlus, Images, LayoutTemplate, LibraryBig, LogIn, MoreHorizontal, Palette, Pencil, Plus, Search, Settings, Smile, SquareKanban, Trash2, Upload, Waypoints, X } from 'lucide-react'
import { useStore } from '@/lib/store'
import { bookTree, childrenByParent, descendantIds } from '@/lib/selectors'
import { getStatuses } from '@/lib/statuses'
import type { Book, NoteStatus, Selection } from '@/lib/types'
import { cx, isMac } from '@/lib/util'
import { openBoard } from './StatusBoard'
import { openLibrary } from './AttachmentLibrary'
import { openTagCleanup } from './TagCleanup'
import { openTodayNote } from '@/lib/dailyNote'
import { collectTasks, dueCounts } from '@/lib/tasks'
import { dayKey } from '@/lib/dueDates'
import { openGraph } from '@/lib/graph'
import { exportNotes } from '@/lib/actions'
import { copyId } from '@/lib/clipboard'
import { fuzzyMatch } from '@/lib/fuzzy'
import { runImport } from '@/lib/importer'
import { BookIcon, openIconPicker } from './BookIcon'
import { openMenu } from './ContextMenu'
import { StatusIcon } from './StatusIcon'
import { Bookmark as BookmarkIcon, Hash, Search as SearchIcon } from 'lucide-react'
import { addBookmark, bookmarkGroups, openBookmark, placeBookmark, removeBookmark, renameBookmark, renameBookmarkGroup, setBookmarkGroup, sortedBookmarks, useBookmarks } from '@/lib/bookmarks'
import type { Bookmark } from '@/lib/types'

export const NOTE_MIME = 'application/x-inknote-note'

/** Dữ liệu kéo thả ghi chú là một mảng JSON các id (kéo một hoặc nhiều ghi chú) */
export function noteIdsFromDrag(data: string): string[] {
  try {
    const parsed: unknown = JSON.parse(data)
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    // dữ liệu cũ: chỉ một id
  }
  return data ? [data] : []
}
const STATUS_MIME = 'application/x-inknote-status'
const TAG_MIME = 'application/x-inknote-tag'
const BOOK_MIME = 'application/x-inknote-book'
const BOOKMARK_MIME = 'application/x-inknote-bookmark'

type Editing = { kind: 'new'; parentId: string | null } | { kind: 'rename'; id: string } | { kind: 'renameTag'; id: string } | { kind: 'renameStatus'; id: NoteStatus } | { kind: 'newTag' | 'newStatus' } | null

function sameSelection(a: Selection, b: Selection): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'book' && b.kind === 'book') return a.id === b.id
  if (a.kind === 'tag' && b.kind === 'tag') return a.id === b.id
  if (a.kind === 'status' && b.kind === 'status') return a.status === b.status
  return true
}

function NameInput({ initial, onDone }: { initial: string; onDone: (value: string | null) => void }): React.JSX.Element {
  const [value, setValue] = useState(initial)
  return (
    <input
      className="side-input"
      autoFocus
      value={value}
      placeholder="Name"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') onDone(null)
      }}
    />
  )
}

export type DropZone = 'before' | 'inside' | 'after'

/**
 * Trạng thái "đang kéo thả vào đây" cho một dòng trong sidebar.
 * Với notebook đang được kéo (zoned): thả ở mép trên/dưới = đặt trước/sau, ở giữa = lồng vào.
 */
function useDropTarget(accept: string[], onDrop: (type: string, id: string, zone: DropZone) => void, zoned: string[] = []) {
  const [zone, setZone] = useState<DropZone | null>(null)
  const accepted = (e: React.DragEvent): string | undefined => accept.find((type) => e.dataTransfer.types.includes(type))
  const zoneOf = (e: React.DragEvent, type: string): DropZone => {
    if (!zoned.includes(type)) return 'inside'
    const rect = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - rect.top) / rect.height
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside'
  }
  return {
    over: zone !== null,
    zone,
    props: {
      onDragOver: (e: React.DragEvent) => {
        const type = accepted(e)
        if (!type) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        setZone(zoneOf(e, type))
      },
      onDragLeave: () => setZone(null),
      onDrop: (e: React.DragEvent) => {
        setZone(null)
        const type = accepted(e)
        if (!type) return
        e.preventDefault()
        e.stopPropagation()
        const id = e.dataTransfer.getData(type)
        if (id) onDrop(type, id, zoneOf(e, type))
      }
    }
  }
}

/** Màu và icon đang dùng của một trạng thái (trạng thái có sẵn có giá trị mặc định) */
function statusLook(status: { id: NoteStatus; color?: string; icon?: string }): { color: string; icon: string } {
  const colors: Record<string, string> = { active: '#80A4CD', onHold: '#F5A623', completed: '#2FB457', dropped: '#E5484D' }
  const glyphs: Record<string, string> = { active: 'Play', onHold: 'Pause', completed: 'Check', dropped: 'X' }
  return { color: status.color ?? colors[status.id] ?? '#2F6FE4', icon: status.icon ?? glyphs[status.id] ?? 'Circle' }
}

interface RowProps {
  selection: Selection
  icon: React.ReactNode
  label: string
  count?: number
  depth?: number
  accept?: string[]
  /** Loại dữ liệu kéo thả được chia vùng trước/giữa/sau */
  zoned?: string[]
  onDropItem?: (type: string, id: string, zone: DropZone) => void
  onContextMenu?: (e: React.MouseEvent) => void
  /** Nháy đúp (ví dụ để đổi tên ngay tại chỗ) */
  onDoubleClick?: () => void
  children?: React.ReactNode
  dragData?: { type: string; id: string }
}

function Row({ selection, icon, label, count, depth = 0, accept = [], zoned = [], onDropItem, onContextMenu, onDoubleClick, children, dragData }: RowProps): React.JSX.Element {
  const current = useStore((s) => s.selection)
  const select = useStore((s) => s.select)
  const drop = useDropTarget(accept, (type, id, zone) => onDropItem?.(type, id, zone), zoned)
  return (
    <div
      className={cx(
        'side-row',
        sameSelection(current, selection) && 'selected',
        drop.zone === 'inside' && 'drop-over',
        drop.zone === 'before' && 'drop-before',
        drop.zone === 'after' && 'drop-after'
      )}
      style={{ paddingLeft: 10 + depth * 14 }}
      draggable={!!dragData}
      onDragStart={dragData ? (e) => { e.stopPropagation(); e.dataTransfer.setData(dragData.type, dragData.id); e.dataTransfer.effectAllowed = 'move' } : undefined}
      onClick={() => select(selection)}
      onContextMenu={onContextMenu}
      onDoubleClick={onDoubleClick}
      {...drop.props}
    >
      {children}
      <span className="side-icon">{icon}</span>
      <span className="side-label">{label}</span>
      {count !== undefined && count > 0 && <span className="side-count">{count}</span>}
      {onContextMenu && (
        // Nút ⋯ hiện khi rê chuột: cùng menu với chuột phải, để sửa mà không cần nhớ chuột phải
        <button
          className="side-more"
          title="More actions"
          aria-label={`More actions for ${label}`}
          onClick={(e) => {
            e.stopPropagation()
            onContextMenu(e)
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal size={14} />
        </button>
      )}
    </div>
  )
}

const SECTIONS_KEY = 'nibmark:sidebar-sections'

function readCollapsedSections(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
}

/** Tiêu đề một nhóm trong sidebar: thu gọn được, có nút tìm và nút thêm */
function SectionHeading({
  title,
  collapsed,
  onToggle,
  onSearch,
  onAdd,
  addTitle,
  onManage,
  manageTitle,
  dropProps,
  dropOver
}: {
  title: string
  collapsed: boolean
  onToggle: () => void
  onSearch?: () => void
  onAdd?: () => void
  addTitle?: string
  /** Nút thứ ba (ví dụ dọn tag) */
  onManage?: () => void
  manageTitle?: string
  dropProps?: React.HTMLAttributes<HTMLDivElement>
  dropOver?: boolean
}): React.JSX.Element {
  return (
    <div className={cx('side-heading', dropOver && 'drop-over')} {...dropProps}>
      <button className="side-heading-title" onClick={onToggle} title={collapsed ? `Show ${title}` : `Hide ${title}`}>
        {title}
        <ChevronDown size={12} className={cx('side-heading-chevron', collapsed && 'collapsed')} />
      </button>
      <span className="side-heading-actions">
        {onManage && !collapsed && (
          <button title={manageTitle} onClick={onManage}>
            <Eraser size={13} />
          </button>
        )}
        {onSearch && !collapsed && (
          <button title={`Filter ${title.toLowerCase()}`} onClick={onSearch}>
            <Search size={13} />
          </button>
        )}
        {onAdd && (
          <button title={addTitle} onClick={onAdd}>
            <Plus size={14} />
          </button>
        )}
      </span>
    </div>
  )
}

function FilterInput({ value, onChange, onClose }: { value: string; onChange: (v: string) => void; onClose: () => void }): React.JSX.Element {
  return (
    <div className="side-filter">
      <Search size={12} />
      <input
        autoFocus
        value={value}
        placeholder="Filter"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      />
      <button title="Close filter" onClick={onClose}>
        <X size={12} />
      </button>
    </div>
  )
}

/**
 * Đầu sidebar khi đang mở một notebook như không gian riêng:
 * đường dẫn các notebook cha (bấm để lùi lên), rồi tên notebook đang mở.
 */
function WorkspaceHeader({ id, books, onOpen }: { id: string; books: Record<string, Book>; onOpen: (id: string | null) => void }): React.JSX.Element {
  const path: Book[] = []
  for (let b: Book | undefined = books[books[id]?.parentId ?? '']; b && path.length < 20; b = b.parentId ? books[b.parentId] : undefined) path.unshift(b)
  const book = books[id]
  return (
    <div className="workspace-header">
      <nav className="workspace-crumbs" aria-label="Notebook path">
        <button className="workspace-crumb" title="All notebooks" aria-label="Back to all notebooks" onClick={() => onOpen(null)}>
          <LibraryBig size={17} />
        </button>
        {path.map((b) => (
          <span key={b._id} className="workspace-crumb-item">
            <ChevronRight size={13} className="workspace-sep" />
            <button className="workspace-crumb" title={`Open ${b.name}`} onClick={() => onOpen(b._id)}>
              <BookIcon name={b.icon} />
              <span>{b.name}</span>
            </button>
          </span>
        ))}
        <ChevronRight size={13} className="workspace-sep" />
      </nav>
      <div className="workspace-title" title={book.name}>
        <BookIcon name={book.icon} size={18} />
        <span>{book.name}</span>
      </div>
    </div>
  )
}

export function Sidebar(): React.JSX.Element {
  useStore((s) => s.statuses)
  const notes = useStore((s) => s.notes)
  const books = useStore((s) => s.books)
  const tags = useStore((s) => s.tags)
  const collapsed = useStore((s) => s.collapsedBooks)
  const selectionKind = useStore((s) => s.selection.kind)
  const workspace = useStore((s) => (s.workspace && s.books[s.workspace] ? s.workspace : null))
  const actions = useStore.getState()
  const [appearance, setAppearance] = useState<AppearanceTarget | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [sections, setSections] = useState<Record<string, boolean>>(readCollapsedSections)
  const [bookFilter, setBookFilter] = useState<string | null>(null)
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const toggleSection = (key: string): void =>
    setSections((s) => {
      const next = { ...s, [key]: !s[key] }
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(next))
      } catch {
        // chỉ là tiện ích
      }
      return next
    })

  const children = useMemo(() => childrenByParent(books), [books])
  // Số task đến hạn hôm nay / quá hạn, hiện cạnh dòng Today
  const due = useMemo(() => dueCounts(collectTasks(notes), dayKey(new Date())), [notes])

  // Đang mở một notebook như không gian riêng: đếm và liệt kê chỉ trong notebook đó
  const scope = useMemo(() => (workspace ? bookTree(books, workspace) : null), [books, workspace])
  const counts = useMemo(() => {
    const byBook = new Map<string, number>()
    const byStatus = new Map<NoteStatus, number>()
    const byTag = new Map<string, number>()
    let all = 0
    let trash = 0
    for (const note of Object.values(notes)) {
      if (note.trashed) {
        trash++
        continue
      }
      if (scope && !scope.has(note.bookId)) continue
      all++
      byBook.set(note.bookId, (byBook.get(note.bookId) ?? 0) + 1)
      byStatus.set(note.status, (byStatus.get(note.status) ?? 0) + 1)
      for (const tag of note.tags) byTag.set(tag, (byTag.get(tag) ?? 0) + 1)
    }
    return { byBook, byStatus, byTag, all, trash }
  }, [notes, scope])

  const moveNoteTo = (data: string, patch: Parameters<typeof actions.updateNote>[1]): void => {
    for (const id of noteIdsFromDrag(data)) actions.updateNote(id, { trashed: false, ...patch })
  }

  const bookMenu = (book: Book) => (e: React.MouseEvent) =>
    openMenu(e, [
      ...(book._id !== workspace
        ? [{ label: 'Open as Workspace', icon: <LogIn size={14} />, onClick: () => actions.setWorkspace(book._id) }, { separator: true as const }]
        : []),
      { label: 'New Sub-notebook', icon: <FolderPlus size={14} />, onClick: () => setEditing({ kind: 'new', parentId: book._id }) },
      { label: 'Rename', icon: <Pencil size={14} />, hint: 'Double-click', onClick: () => setEditing({ kind: 'rename', id: book._id }) },
      { label: 'Change Icon…', icon: <Smile size={14} />, onClick: () => openIconPicker(book._id) },
      ...(book.parentId ? [{ label: 'Move to Top Level', icon: <ArrowUpToLine size={14} />, onClick: () => actions.moveBook(book._id, null) }] : []),
      { separator: true },
      { label: 'Import into Notebook…', icon: <Download size={14} />, onClick: () => void runImport(book._id) },
      { label: 'Export as Markdown…', icon: <Upload size={14} />, onClick: () => void exportNotes(book._id) },
      { label: 'Copy Notebook ID', icon: <Copy size={14} />, onClick: () => copyId(book._id) },
      { separator: true },
      {
        label: 'Delete Notebook',
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => {
          const total = [book._id, ...descendantIds(children, book._id)].reduce((sum, id) => sum + (counts.byBook.get(id) ?? 0), 0)
          const message = total
            ? `Delete "${book.name}"? Its ${total} note${total === 1 ? '' : 's'} will be moved to the Trash.`
            : `Delete "${book.name}"?`
          if (window.confirm(message)) actions.deleteBook(book._id)
        }
      }
    ])

  const renderBooks = (parentId: string | null, depth: number): React.ReactNode => (
    <>
      {(children.get(parentId) ?? []).map((book) => {
        const kids = children.get(book._id) ?? []
        const isCollapsed = !!collapsed[book._id]
        const count = isCollapsed
          ? [book._id, ...descendantIds(children, book._id)].reduce((sum, id) => sum + (counts.byBook.get(id) ?? 0), 0)
          : counts.byBook.get(book._id) ?? 0
        if (editing?.kind === 'rename' && editing.id === book._id) {
          return (
            <div key={book._id} className="side-row editing" style={{ paddingLeft: 10 + depth * 14 }}>
              <NameInput
                initial={book.name}
                onDone={(name) => {
                  if (name) actions.renameBook(book._id, name)
                  setEditing(null)
                }}
              />
            </div>
          )
        }
        return (
          <div key={book._id}>
            <div
              draggable
              onDragStart={(e) => {
                e.stopPropagation()
                e.dataTransfer.setData(BOOK_MIME, book._id)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDoubleClick={() => setEditing({ kind: 'rename', id: book._id })}
            >
              <Row
                selection={{ kind: 'book', id: book._id }}
                icon={<BookIcon name={book.icon} />}
                label={book.name}
                count={count}
                depth={depth}
                accept={[NOTE_MIME, BOOK_MIME]}
                zoned={[BOOK_MIME]}
                onDropItem={(type, id, zone) => {
                  if (type === NOTE_MIME) moveNoteTo(id, { bookId: book._id })
                  else if (zone === 'inside') actions.moveBook(id, book._id)
                  else actions.placeBook(id, book._id, zone)
                }}
                onContextMenu={bookMenu(book)}
              >
                <button
                  className={cx('side-chevron', kids.length === 0 && 'hidden')}
                  title={isCollapsed ? 'Expand' : 'Collapse'}
                  onClick={(e) => {
                    e.stopPropagation()
                    actions.toggleBookCollapsed(book._id)
                  }}
                >
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              </Row>
            </div>
            {!isCollapsed && (children.get(book._id) ?? []).length > 0 && <div className="side-unfold">{renderBooks(book._id, depth + 1)}</div>}
            {editing?.kind === 'new' && editing.parentId === book._id && (
              <div className="side-row editing" style={{ paddingLeft: 10 + (depth + 1) * 14 }}>
                <NameInput
                  initial=""
                  onDone={(name) => {
                    if (name) actions.select({ kind: 'book', id: actions.createBook(name, book._id) })
                    setEditing(null)
                  }}
                />
              </div>
            )}
          </div>
        )
      })}
    </>
  )

  const rootDrop = useDropTarget([BOOK_MIME], (_type, id) => actions.moveBook(id, null))
  const sortedTags = useMemo(() => Object.values(tags).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name)), [tags])

  return (
    <aside className="sidebar">
      {appearance && <AppearancePicker target={appearance} onClose={() => setAppearance(null)} />}
      <div className="titlebar-drag sidebar-top">
        <span className="flex-1" />
        <button className="icon-btn" title="Activity" onClick={openActivity}>
          <ChartNoAxesColumn size={16} />
        </button>
      </div>
      {workspace && <WorkspaceHeader id={workspace} books={books} onOpen={actions.setWorkspace} />}
      <div className="sidebar-scroll">
        <Row selection={{ kind: 'all' }} icon={<FileText size={15} />} label="All Notes" count={counts.all} />
        {!workspace && (<>
        <div className="side-row" style={{ paddingLeft: 10 }} onClick={() => actions.setPalette('templates')}>
          <span className="side-icon">
            <LayoutTemplate size={15} />
          </span>
          <span className="side-label">Note Templates</span>
        </div>
        <div
          className={cx('side-row', selectionKind === 'today' && 'selected')}
          style={{ paddingLeft: 10 }}
          title="Tasks due, quick capture and calendar"
          onClick={() => actions.select({ kind: 'today' })}
          onDoubleClick={() => openTodayNote()}
        >
          <span className="side-icon">
            <CalendarDays size={15} />
          </span>
          <span className="side-label">Today</span>
          {(due.today > 0 || due.overdue > 0) && (
            <span
              className={cx('side-count', 'due-count', due.overdue > 0 && 'overdue')}
              title={[due.overdue && `${due.overdue} overdue`, due.today && `${due.today} due today`].filter(Boolean).join(', ') + ' — press [ in the command palette to see them'}
            >
              {due.today + due.overdue}
            </span>
          )}
        </div>
        <div className="side-row" style={{ paddingLeft: 10 }} title="Graph of linked notes (Cmd/Ctrl+Shift+G)" onClick={() => openGraph()}>
          <span className="side-icon">
            <Waypoints size={15} />
          </span>
          <span className="side-label">Graph</span>
        </div>
        <div className="side-row" style={{ paddingLeft: 10 }} title="All notes by status, as a board" onClick={() => openBoard()}>
          <span className="side-icon">
            <SquareKanban size={15} />
          </span>
          <span className="side-label">Board</span>
        </div>
        <div className="side-row" style={{ paddingLeft: 10 }} title="Images and files in your notes" onClick={() => openLibrary()}>
          <span className="side-icon">
            <Images size={15} />
          </span>
          <span className="side-label">Attachments</span>
        </div>
        </>)}

        <BookmarksSection collapsed={!!sections.bookmarks} onToggle={() => toggleSection('bookmarks')} />

        {(!workspace || (children.get(workspace) ?? []).length > 0 || (editing?.kind === 'new' && editing.parentId === workspace)) && (<>
        <SectionHeading
          title="Notebooks"
          collapsed={!!sections.books}
          onToggle={() => toggleSection('books')}
          onSearch={() => setBookFilter(bookFilter === null ? '' : null)}
          onAdd={() => {
            if (sections.books) toggleSection('books')
            setEditing({ kind: 'new', parentId: workspace })
          }}
          addTitle="New notebook"
          dropProps={workspace ? undefined : rootDrop.props}
          dropOver={rootDrop.over}
        />
        {!sections.books && bookFilter !== null && <FilterInput value={bookFilter} onChange={setBookFilter} onClose={() => setBookFilter(null)} />}
        {!sections.books &&
          (bookFilter
            ? Object.values(books)
                .filter((b) => !scope || (scope.has(b._id) && b._id !== workspace))
                .map((b) => ({ b, m: fuzzyMatch(bookFilter, b.name) }))
                .filter((x) => x.m)
                .sort((a, z) => z.m!.score - a.m!.score)
                .map(({ b }) => (
                  <Row
                    key={b._id}
                    selection={{ kind: 'book', id: b._id }}
                    icon={<BookIcon name={b.icon} />}
                    label={b.name}
                    count={counts.byBook.get(b._id) ?? 0}
                    onContextMenu={bookMenu(b)}
                  />
                ))
            : <div className="side-unfold">{renderBooks(workspace, 0)}</div>)}
        {editing?.kind === 'new' && editing.parentId === workspace && (
          <div className="side-row editing" style={{ paddingLeft: 10 }}>
            <NameInput
              initial=""
              onDone={(name) => {
                if (name) actions.select({ kind: 'book', id: actions.createBook(name, workspace) })
                setEditing(null)
              }}
            />
          </div>
        )}
        </>)}

        <SectionHeading title="Status" collapsed={!!sections.status} onToggle={() => toggleSection('status')}
          addTitle="New status" onAdd={() => { setSections((s) => ({ ...s, status: false })); setEditing({ kind: 'newStatus' }) }} />
        {editing?.kind === 'newStatus' && <div className="side-row editing"><NameInput initial="" onDone={(name) => {
          if (name) actions.select({ kind: 'status', status: actions.ensureStatus(name) })
          setEditing(null)
        }} /></div>}
        {!sections.status && <div className="side-unfold">{getStatuses().map((status) => {
          const look = statusLook(status)
          const editLook = (): void =>
            setAppearance({
              name: status.label, color: look.color, icon: look.icon, count: counts.byStatus.get(status.id) ?? 0,
              onSave: (color, icon, name) => actions.setStatusAppearance(status.id, color, icon, name),
              onDelete: () => {
                if (!window.confirm(`Delete the status "${status.label}"? Notes and templates using it will be changed to No status. Their content will be kept.`)) return
                actions.deleteStatus(status.id)
                setAppearance(null)
              }
            })
          const menu = (e: React.MouseEvent): void =>
            openMenu(e, [
              { label: 'Rename', icon: <Pencil size={14} />, hint: 'Double-click', onClick: () => setEditing({ kind: 'renameStatus', id: status.id }) },
              { label: 'Change Color & Icon…', icon: <Palette size={14} />, onClick: editLook },
              { separator: true },
              { label: 'Delete Status', icon: <Trash2 size={14} />, danger: true, onClick: () => {
                if (window.confirm(`Delete the status "${status.label}"? Notes and templates using it will be changed to No status. Their content will be kept.`)) actions.deleteStatus(status.id)
              } }
            ])
          if (editing?.kind === 'renameStatus' && editing.id === status.id) {
            return (
              <div key={status.id} className="side-row editing">
                <NameInput
                  initial={status.label}
                  onDone={(name) => {
                    if (name && name !== status.label && !actions.setStatusAppearance(status.id, look.color, look.icon, name)) {
                      actions.showNotice(`A status named “${name}” already exists.`, 'error')
                    }
                    setEditing(null)
                  }}
                />
              </div>
            )
          }
          return (
          <Row
            key={status.id}
            dragData={{ type: STATUS_MIME, id: status.id }}
            zoned={[STATUS_MIME]}
            selection={{ kind: 'status', status: status.id }}
            icon={<StatusIcon status={status.id} size={15} />}
            onContextMenu={menu}
            onDoubleClick={() => setEditing({ kind: 'renameStatus', id: status.id })}
            label={status.label}
            count={counts.byStatus.get(status.id) ?? 0}
            accept={[NOTE_MIME, STATUS_MIME]}
            onDropItem={(type, id, zone) => {
              if (type === NOTE_MIME) moveNoteTo(id, { status: status.id })
              else {
                const ids = getStatuses().map((s) => s.id)
                if (id === status.id || !ids.includes(id as NoteStatus)) return
                const next = ids.filter((x) => x !== id)
                next.splice(next.indexOf(status.id) + (zone === 'after' ? 1 : 0), 0, id as NoteStatus)
                actions.setStatusOrder(next)
              }
            }}
          />
          )
        })}</div>}

        <SectionHeading
            title="Tags"
            onManage={openTagCleanup}
            manageTitle="Clean up tags…"
            addTitle="New tag" onAdd={() => { setSections((s) => ({ ...s, tags: false })); setTagFilter(null); setEditing({ kind: 'newTag' }) }}
            collapsed={!!sections.tags}
            onToggle={() => toggleSection('tags')}
            onSearch={() => setTagFilter(tagFilter === null ? '' : null)}
          />
        {editing?.kind === 'newTag' && <div className="side-row editing"><NameInput initial="" onDone={(name) => {
          if (name) actions.select({ kind: 'tag', id: actions.ensureTag(name) })
          setEditing(null)
        }} /></div>}
        {!sections.tags && tagFilter !== null && <FilterInput value={tagFilter} onChange={setTagFilter} onClose={() => setTagFilter(null)} />}
        {!sections.tags && (<div className="side-tags side-unfold">{
          sortedTags
            .filter((tag) => !tagFilter || fuzzyMatch(tagFilter, tag.name))
            // Trong không gian riêng chỉ hiện tag có dùng trong đó
            .filter((tag) => !workspace || (counts.byTag.get(tag._id) ?? 0) > 0)
            .map((tag) =>
          editing?.kind === 'renameTag' && editing.id === tag._id ? (
            <div key={tag._id} className="side-row editing" style={{ paddingLeft: 10 }}>
              <NameInput
                initial={tag.name}
                onDone={(name) => {
                  if (name) actions.renameTag(tag._id, name)
                  setEditing(null)
                }}
              />
            </div>
          ) : (
            <Row
              key={tag._id}
              dragData={{ type: TAG_MIME, id: tag._id }}
              zoned={[TAG_MIME]}
              selection={{ kind: 'tag', id: tag._id }}
              icon={<span className="tag-dot ring" style={{ '--tag': tag.color } as React.CSSProperties} />}
              onDoubleClick={() => setEditing({ kind: 'renameTag', id: tag._id })}
              label={tag.name}
              count={counts.byTag.get(tag._id) ?? 0}
              accept={[NOTE_MIME, TAG_MIME]}
              onDropItem={(type, data, zone) => {
                if (type === TAG_MIME) {
                  if (data === tag._id || !tags[data]) return
                  const next = sortedTags.map((t) => t._id).filter((id) => id !== data)
                  next.splice(next.indexOf(tag._id) + (zone === 'after' ? 1 : 0), 0, data)
                  actions.setTagOrder(next)
                  return
                }
                for (const id of noteIdsFromDrag(data)) {
                  const note = useStore.getState().notes[id]
                  if (note && !note.tags.includes(tag._id)) actions.updateNote(id, { tags: [...note.tags, tag._id] })
                }
              }}
              onContextMenu={(e) =>
                openMenu(e, [
                  { label: 'Rename', icon: <Pencil size={14} />, hint: 'Double-click', onClick: () => setEditing({ kind: 'renameTag', id: tag._id }) },
                  { label: 'Change Color…', icon: <Palette size={14} />, onClick: () => setAppearance({
                    name: tag.name, color: tag.color, count: counts.byTag.get(tag._id) ?? 0,
                    onSave: (color, _icon, name) => actions.setTagDetails(tag._id, name, color),
                    onDelete: () => {
                      if (!window.confirm(`Delete the tag "${tag.name}"? Notes keep their content.`)) return
                      actions.deleteTag(tag._id)
                      setAppearance(null)
                    }
                  }) },
                  { label: 'Copy Tag ID', icon: <Copy size={14} />, onClick: () => copyId(tag._id) },
                  { separator: true },
                  {
                    label: 'Delete Tag',
                    icon: <Trash2 size={14} />,
                    danger: true,
                    onClick: () => {
                      if (window.confirm(`Delete the tag "${tag.name}"? Notes keep their content.`)) actions.deleteTag(tag._id)
                    }
                  }
                ])
              }
            />
          )
        )}</div>)}

        <div className="side-spacer" />
        <div className="side-footer">
        <Row
          selection={{ kind: 'trash' }}
          icon={<Trash2 size={15} />}
          label="Trash"
          count={counts.trash}
          accept={[NOTE_MIME]}
          onDropItem={(_type, data) => noteIdsFromDrag(data).forEach((id) => actions.trashNote(id))}
          onContextMenu={(e) =>
            openMenu(e, [
              {
                label: 'Empty Trash',
                icon: <Trash2 size={14} />,
                danger: true,
                disabled: counts.trash === 0,
                onClick: () => {
                  if (window.confirm(`Permanently delete ${counts.trash} note${counts.trash === 1 ? '' : 's'}? This cannot be undone.`)) {
                    actions.emptyTrash()
                  }
                }
              }
            ])
          }
        />
        <button className="icon-btn" title="Preferences (Cmd/Ctrl+,)" aria-label="Preferences" onClick={() => actions.setPrefsOpen(true)}>
          <Settings size={16} />
        </button>
        </div>
      </div>
    </aside>
  )
}

/** Bookmarks: ghi chú, heading, câu tìm đã ghim. Kéo ghi chú vào để thêm, kéo để sắp xếp. */
function BookmarksSection({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }): React.JSX.Element | null {
  const items = useBookmarks((s) => s.items)
  const notes = useStore((s) => s.notes)
  const selectedNoteId = useStore((s) => s.selectedNoteId)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; where: 'before' | 'after' } | null>(null)
  const [dropHead, setDropHead] = useState(false)
  const list = sortedBookmarks(items)

  const headDrop = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(NOTE_MIME)) return
      e.preventDefault()
      setDropHead(true)
    },
    onDragLeave: () => setDropHead(false),
    onDrop: (e: React.DragEvent) => {
      setDropHead(false)
      const id = e.dataTransfer.getData(NOTE_MIME)
      if (id && notes[id]) addBookmark('note', id, notes[id].title)
    }
  }
  const groups = bookmarkGroups(items)
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('inknote:bookmark-groups') ?? '{}') as Record<string, boolean>
    } catch {
      return {}
    }
  })
  const toggleGroup = (g: string): void =>
    setClosedGroups((c) => {
      const next = { ...c, [g]: !c[g] }
      try {
        localStorage.setItem('inknote:bookmark-groups', JSON.stringify(next))
      } catch {
        // chỉ là tiện ích
      }
      return next
    })
  const [overGroup, setOverGroup] = useState<string | null>(null)

  const renderRow = (b: Bookmark, pad: number): React.JSX.Element => {
          const note = b.kind === 'note' || b.kind === 'heading' || (b.kind === 'graph' && b.target) ? notes[b.target] : undefined
          const gone = (b.kind === 'note' || b.kind === 'heading' || (b.kind === 'graph' && !!b.target)) && (!note || note.trashed)
          const icon = b.kind === 'graph' ? <Waypoints size={15} /> : b.kind === 'search' ? <SearchIcon size={15} /> : b.kind === 'heading' ? <Hash size={15} /> : <BookmarkIcon size={15} />
          const active = b.kind === 'note' && selectedNoteId === b.target
          return (
            <div
              key={b._id}
              className={cx('side-row', 'bookmark-row', active && 'selected', gone && 'gone', over?.id === b._id && `drop-${over.where}`)}
              style={{ paddingLeft: pad }}
              title={b.kind === 'graph' ? b.label : b.kind === 'search' ? `Search: ${b.target}` : b.kind === 'heading' ? `${note?.title || 'Untitled'} › ${b.heading}` : note?.title || 'Missing note'}
              draggable={renaming !== b._id}
              onDragStart={(e) => {
                e.dataTransfer.setData(BOOKMARK_MIME, b._id)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(BOOKMARK_MIME)) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                setOver({ id: b._id, where: e.clientY < r.top + r.height / 2 ? 'before' : 'after' })
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(BOOKMARK_MIME)
                if (id && over) {
                  placeBookmark(id, b._id, over.where)
                  // Thả cạnh một bookmark trong nhóm khác: chuyển sang nhóm đó
                  if ((useBookmarks.getState().items[id]?.group ?? null) !== (b.group ?? null)) setBookmarkGroup(id, b.group ?? null)
                }
                setOver(null)
              }}
              onClick={() => !renaming?.endsWith(b._id) && openBookmark(b)}
              onContextMenu={(e) => {
                e.preventDefault()
                openMenu(e, [
                  { label: 'Open', onClick: () => openBookmark(b) },
                  ...groups.filter((g) => g !== b.group).map((g) => ({ label: `Move to “${g}”`, onClick: () => setBookmarkGroup(b._id, g) })),
                  { label: 'New Group…', onClick: () => setRenaming(`newgroup:${b._id}`) },
                  ...(b.group ? [{ label: 'Remove from Group', onClick: () => setBookmarkGroup(b._id, null) }] : []),
                  { label: 'Rename…', icon: <Pencil size={14} />, onClick: () => setRenaming(b._id) },
                  { label: 'Remove from Bookmarks', icon: <X size={14} />, onClick: () => removeBookmark(b._id) }
                ])
              }}
            >
              <span className="side-icon">{icon}</span>
              {renaming === `newgroup:${b._id}` ? (
                <NameInput
                  initial=""
                  onDone={(name) => {
                    if (name) setBookmarkGroup(b._id, name)
                    setRenaming(null)
                  }}
                />
              ) : renaming === b._id ? (
                <NameInput
                  initial={b.label}
                  onDone={(name) => {
                    if (name) renameBookmark(b._id, name)
                    setRenaming(null)
                  }}
                />
              ) : (
                <span className="side-label">{b.label}</span>
              )}
            </div>
          )
  }

  if (!list.length) {
    // Chưa có gì: chỉ hiện khi đang kéo ghi chú, để thả vào
    return (
      <div className={cx('bookmark-drop-hint', dropHead && 'drop-over')} {...headDrop}>
        {dropHead ? 'Drop to bookmark' : ''}
      </div>
    )
  }

  return (
    <>
      <div className={cx('side-heading', dropHead && 'drop-over')} {...headDrop}>
        <button className="side-heading-title" onClick={onToggle} title={collapsed ? 'Show Bookmarks' : 'Hide Bookmarks'}>
          Bookmarks
          <ChevronDown size={12} className={cx('side-heading-chevron', collapsed && 'collapsed')} />
        </button>
      </div>
      {!collapsed && (
        <>
          {list.filter((b) => !b.group).map((b) => renderRow(b, 10))}
          {groups.map((g) => {
            const shut = !!closedGroups[g]
            return (
              <div key={`group:${g}`}>
                <div
                  className={cx('side-row', 'bookmark-group', overGroup === g && 'drop-over')}
                  style={{ paddingLeft: 10 }}
                  onClick={() => toggleGroup(g)}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(BOOKMARK_MIME)) return
                    e.preventDefault()
                    setOverGroup(g)
                  }}
                  onDragLeave={() => setOverGroup(null)}
                  onDrop={(e) => {
                    setOverGroup(null)
                    const id = e.dataTransfer.getData(BOOKMARK_MIME)
                    if (id) setBookmarkGroup(id, g)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    openMenu(e, [
                      { label: 'Rename Group…', icon: <Pencil size={14} />, onClick: () => setRenaming(`group:${g}`) },
                      { label: 'Ungroup', onClick: () => renameBookmarkGroup(g, null) }
                    ])
                  }}
                >
                  <span className="side-icon">{shut ? <ChevronRight size={13} /> : <ChevronDown size={13} />}</span>
                  {renaming === `group:${g}` ? (
                    <NameInput
                      initial={g}
                      onDone={(name) => {
                        if (name && name !== g) renameBookmarkGroup(g, name)
                        setRenaming(null)
                      }}
                    />
                  ) : (
                    <span className="side-label">{g}</span>
                  )}
                </div>
                {!shut && list.filter((b) => b.group === g).map((b) => renderRow(b, 24))}
              </div>
            )
          })}
        </>
      )}
    </>
  )
}
