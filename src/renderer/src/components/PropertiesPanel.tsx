import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { Calendar, CalendarClock, CheckSquare, ChevronDown, Hash, List, Plus, Type, X } from 'lucide-react'
import { useStore } from '@/lib/store'
import { convert, readProps, setProp, typeOf, type PropType, type PropValue } from '@/lib/properties'
import { cx } from '@/lib/util'
import { openMenu } from './ContextMenu'

// Khung Properties dưới tiêu đề ghi chú: mỗi dòng một thuộc tính (tên, kiểu, giá trị sửa tại chỗ).
// Dữ liệu là front matter YAML ở đầu nội dung (lib/properties.ts).

export const TYPE_ICONS: Record<PropType, React.ComponentType<{ size?: number }>> = {
  text: Type,
  number: Hash,
  checkbox: CheckSquare,
  date: Calendar,
  datetime: CalendarClock,
  list: List
}
const TYPE_LABELS: Record<PropType, string> = { text: 'Text', number: 'Number', checkbox: 'Checkbox', date: 'Date', datetime: 'Date & time', list: 'List' }

const COLLAPSE_KEY = 'inknote:props-collapsed'
const readCollapsed = (): boolean => {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

/** Ghi chú đang được thêm thuộc tính mới (ô nhập tên hiện ra) */
const useAdding = create<{ noteId: string | null }>(() => ({ noteId: null }))
export function startAddProperty(noteId: string): void {
  useAdding.setState({ noteId })
}

export function PropertiesPanel({ noteId, body, readOnly }: { noteId: string; body: string; readOnly: boolean }): React.JSX.Element | null {
  const props = useMemo(() => readProps(body), [body])
  const adding = useAdding((s) => s.noteId === noteId)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [focusKey, setFocusKey] = useState<string | null>(null)

  const keys = props ? Object.keys(props) : []
  if (props && !keys.length && !adding) return null

  const write = (key: string, value: PropValue | undefined, rename?: string): void => {
    const current = useStore.getState().notes[noteId]?.body ?? body
    const next = setProp(current, key, value, rename)
    if (next === null) useStore.getState().showNotice('The properties at the top of this note aren’t valid YAML. Fix them in the editor first.', 'error')
    else if (next !== current) useStore.getState().updateNote(noteId, { body: next })
  }

  const toggle = (): void => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1')
      } catch {
        // chỉ là tiện ích
      }
      return !c
    })
  }

  return (
    <section className={cx('props', collapsed && 'collapsed')} aria-label="Properties">
      <button className="props-head" onClick={toggle} title={collapsed ? 'Show properties' : 'Hide properties'}>
        <ChevronDown size={12} className={cx('side-heading-chevron', collapsed && 'collapsed')} />
        Properties
        {collapsed && <span className="props-count">{keys.length}</span>}
      </button>
      {!props && <p className="props-error">The properties at the top of this note aren’t valid YAML. Fix them in Write view.</p>}
      {props && !collapsed && (
        <div className="props-rows">
          {keys.map((key) => (
            <PropRow
              key={key}
              name={key}
              value={props[key]}
              readOnly={readOnly}
              autoFocus={focusKey === key}
              onChange={(v) => write(key, v)}
              onRename={(name) => {
                if (name && name !== key && !(name in props)) write(key, props[key], name)
              }}
              onRemove={() => write(key, undefined)}
            />
          ))}
          {adding && !readOnly && (
            <NewPropRow
              taken={keys}
              onDone={(name) => {
                useAdding.setState({ noteId: null })
                if (!name) return
                write(name, '')
                setFocusKey(name)
              }}
            />
          )}
          {!adding && !readOnly && (
            <button className="props-add" onClick={() => startAddProperty(noteId)}>
              <Plus size={13} /> Add property
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function PropRow({
  name,
  value,
  readOnly,
  autoFocus,
  onChange,
  onRename,
  onRemove
}: {
  name: string
  value: PropValue
  readOnly: boolean
  autoFocus: boolean
  onChange: (v: PropValue) => void
  onRename: (name: string) => void
  onRemove: () => void
}): React.JSX.Element {
  const type = typeOf(value)
  const Icon = TYPE_ICONS[type]
  const [renaming, setRenaming] = useState(false)
  const menu = (e: React.MouseEvent): void => {
    if (readOnly) return
    openMenu(
      e,
      [
        ...(Object.keys(TYPE_LABELS) as PropType[]).map((t) => ({ label: TYPE_LABELS[t], checked: t === type, icon: (() => { const I = TYPE_ICONS[t]; return <I size={14} /> })(), onClick: () => onChange(convert(value, t)) })),
        { label: 'Rename…', onClick: () => setRenaming(true) },
        { label: 'Remove', danger: true, icon: <X size={14} />, onClick: onRemove }
      ],
      true
    )
  }
  return (
    <div className="prop-row">
      <button className="prop-key" title={readOnly ? name : `${TYPE_LABELS[type]} · click to change`} onClick={menu} disabled={readOnly}>
        <Icon size={13} />
        {renaming ? (
          <input
            className="prop-name-input"
            defaultValue={name}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = name
                e.currentTarget.blur()
              }
            }}
            onBlur={(e) => {
              setRenaming(false)
              onRename(e.currentTarget.value.trim())
            }}
          />
        ) : (
          <span>{name}</span>
        )}
      </button>
      <div className="prop-value">
        <ValueEditor type={type} value={value} readOnly={readOnly} autoFocus={autoFocus} onChange={onChange} />
      </div>
    </div>
  )
}

/** Ô sửa giá trị theo kiểu; ô chữ chỉ ghi khi rời ô hoặc nhấn Enter */
export function ValueEditor({ type, value, readOnly, autoFocus, onChange }: { type: PropType; value: PropValue; readOnly: boolean; autoFocus?: boolean; onChange: (v: PropValue) => void }): React.JSX.Element {
  if (type === 'checkbox') return <input type="checkbox" className="prop-check" checked={value === true} disabled={readOnly} onChange={(e) => onChange(e.target.checked)} />
  if (type === 'list') return <ListEditor items={Array.isArray(value) ? value : []} readOnly={readOnly} autoFocus={autoFocus} onChange={onChange} />
  const text = value === null ? '' : String(value)
  const input = type === 'date' ? 'date' : type === 'datetime' ? 'datetime-local' : type === 'number' ? 'number' : 'text'
  const shown = type === 'datetime' ? text.replace(' ', 'T') : text
  return (
    <TextInput
      key={shown}
      kind={input}
      initial={shown}
      readOnly={readOnly}
      autoFocus={autoFocus}
      onCommit={(raw) => {
        if (type === 'number') {
          const n = Number(raw)
          onChange(raw.trim() === '' ? null : Number.isFinite(n) ? n : value)
        } else if (type === 'datetime') onChange(raw ? raw.replace('T', ' ').slice(0, 16) : '')
        else onChange(raw)
      }}
    />
  )
}

function TextInput({ kind, initial, readOnly, autoFocus, onCommit }: { kind: string; initial: string; readOnly: boolean; autoFocus?: boolean; onCommit: (v: string) => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])
  const commit = (): void => {
    const v = ref.current?.value ?? ''
    if (v !== initial) onCommit(v)
  }
  return (
    <input
      ref={ref}
      type={kind}
      className="prop-input"
      defaultValue={initial}
      placeholder="Empty"
      readOnly={readOnly}
      onBlur={commit}
      // Ngày / giờ: ghi ngay khi chọn xong
      onChange={kind === 'date' || kind === 'datetime-local' ? commit : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = initial
          e.currentTarget.blur()
        }
      }}
    />
  )
}

function ListEditor({ items, readOnly, autoFocus, onChange }: { items: string[]; readOnly: boolean; autoFocus?: boolean; onChange: (v: string[]) => void }): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const add = (): void => {
    const parts = draft.split(',').map((x) => x.trim()).filter(Boolean)
    if (parts.length) onChange([...items, ...parts.filter((p) => !items.includes(p))])
    setDraft('')
  }
  return (
    <div className="prop-list">
      {items.map((it, i) => (
        <span key={`${it}:${i}`} className="prop-chip">
          {it}
          {!readOnly && (
            <button title="Remove" onClick={() => onChange(items.filter((_, k) => k !== i))}>
              <X size={11} />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <input
          className="prop-input prop-list-input"
          value={draft}
          autoFocus={autoFocus}
          placeholder={items.length ? '' : 'Add…'}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              add()
            } else if (e.key === 'Backspace' && !draft && items.length) onChange(items.slice(0, -1))
          }}
        />
      )}
    </div>
  )
}

function NewPropRow({ taken, onDone }: { taken: string[]; onDone: (name: string | null) => void }): React.JSX.Element {
  const [name, setName] = useState('')
  const clash = taken.includes(name.trim())
  return (
    <div className="prop-row">
      <span className="prop-key">
        <Type size={13} />
        <input
          className="prop-name-input"
          autoFocus
          value={name}
          placeholder="Property name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && name.trim() && !clash) onDone(name.trim())
            if (e.key === 'Escape') onDone(null)
          }}
          onBlur={() => onDone(name.trim() && !clash ? name.trim() : null)}
        />
      </span>
      <div className="prop-value">{clash && <span className="props-error">Already used</span>}</div>
    </div>
  )
}
