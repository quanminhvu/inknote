import { useEffect, useMemo, useState } from 'react'
import { ListTree, Pencil, Search, Trash2, X } from 'lucide-react'
import { create } from 'zustand'
import { useStore } from '@/lib/store'
import { readProps, setProp, typeOf, type PropType } from '@/lib/properties'
import { TYPE_ICONS } from './PropertiesPanel'

// Tất cả thuộc tính trong kho ghi chú: mỗi tên dùng ở bao nhiêu ghi chú, kiểu gì.
// Bấm để lọc danh sách ghi chú theo thuộc tính đó; đổi tên hoặc gỡ ở mọi ghi chú một lần.

const useAllProps = create<{ open: boolean }>(() => ({ open: false }))
export const openAllProperties = (): void => useAllProps.setState({ open: true })
const close = (): void => useAllProps.setState({ open: false })
export const isAllPropertiesOpen = (): boolean => useAllProps.getState().open

interface Row {
  key: string
  type: PropType
  ids: string[]
}

export function AllProperties(): React.JSX.Element | null {
  const open = useAllProps((s) => s.open)
  const notes = useStore((s) => s.notes)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [filter, setFilter] = useState('')

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !renaming) {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, renaming])

  const rows = useMemo(() => {
    if (!open) return []
    const map = new Map<string, Row>()
    for (const n of Object.values(notes)) {
      if (n.trashed || !n.body.startsWith('---')) continue
      const props = readProps(n.body)
      if (!props) continue
      for (const [k, v] of Object.entries(props)) {
        const r = map.get(k) ?? { key: k, type: 'text' as PropType, ids: [] }
        r.ids.push(n._id)
        if (v !== null && v !== '') r.type = typeOf(v)
        map.set(k, r)
      }
    }
    return [...map.values()].sort((a, b) => b.ids.length - a.ids.length || a.key.localeCompare(b.key))
  }, [open, notes])

  if (!open) return null
  const shown = filter.trim() ? rows.filter((r) => r.key.toLowerCase().includes(filter.trim().toLowerCase())) : rows

  const rename = (r: Row, name: string): void => {
    setRenaming(null)
    const next = name.trim()
    if (!next || next === r.key) return
    const s = useStore.getState()
    let changed = 0
    let skipped = 0
    for (const id of r.ids) {
      const note = useStore.getState().notes[id]
      const props = note ? readProps(note.body) : null
      if (!note || !props) continue
      if (next in props) {
        skipped++
        continue
      }
      const body = setProp(note.body, r.key, props[r.key], next)
      if (body !== null && body !== note.body) {
        s.updateNote(id, { body })
        changed++
      }
    }
    s.showNotice(`Renamed “${r.key}” to “${next}” in ${changed} ${changed === 1 ? 'note' : 'notes'}${skipped ? `; ${skipped} already had “${next}” and were left as they are` : ''}.`)
  }

  const removeAll = (r: Row): void => {
    if (!window.confirm(`Remove “${r.key}” from ${r.ids.length} ${r.ids.length === 1 ? 'note' : 'notes'}? The rest of each note stays as it is.`)) return
    const s = useStore.getState()
    for (const id of r.ids) {
      const note = useStore.getState().notes[id]
      const body = note ? setProp(note.body, r.key, undefined) : null
      if (note && body !== null && body !== note.body) s.updateNote(id, { body })
    }
    s.showNotice(`Removed “${r.key}”.`)
  }

  const showNotes = (r: Row): void => {
    const s = useStore.getState()
    s.select({ kind: 'all' })
    s.setQuery(`[${r.key}]`)
    close()
  }

  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <div className="modal tag-cleanup all-props" role="dialog" aria-label="All properties" onMouseDown={(e) => e.stopPropagation()}>
        <header className="lock-dialog-head">
          <ListTree size={16} />
          <h2>All Properties</h2>
          <span className="flex-1" />
          <button className="icon-btn" title="Close (Esc)" onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="tag-cleanup-tools">
          <input className="all-props-filter" placeholder="Filter properties…" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
        </div>
        <div className="tag-cleanup-list">
          {shown.length === 0 && <p className="board-empty">{rows.length ? 'No property matches.' : 'No properties yet. Add one with ⌘K → Add Property.'}</p>}
          {shown.map((r) => {
            const Icon = TYPE_ICONS[r.type]
            return (
              <div key={r.key} className="tag-cleanup-row all-props-row">
                <Icon size={14} />
                {renaming === r.key ? (
                  <input
                    className="prop-name-input"
                    autoFocus
                    defaultValue={r.key}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        e.currentTarget.value = r.key
                        e.currentTarget.blur()
                      }
                    }}
                    onBlur={(e) => rename(r, e.currentTarget.value)}
                  />
                ) : (
                  <span className="tag-cleanup-name">{r.key}</span>
                )}
                <span className="tag-cleanup-count">
                  {r.ids.length} {r.ids.length === 1 ? 'note' : 'notes'}
                </span>
                <button className="icon-btn small" title="Show these notes" onClick={() => showNotes(r)}>
                  <Search size={13} />
                </button>
                <button className="icon-btn small" title="Rename in every note" onClick={() => setRenaming(r.key)}>
                  <Pencil size={13} />
                </button>
                <button className="icon-btn small" title="Remove from every note" onClick={() => removeAll(r)}>
                  <Trash2 size={13} />
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
