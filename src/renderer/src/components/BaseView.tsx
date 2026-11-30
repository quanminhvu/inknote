import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, LayoutGrid, Sigma, Table2 } from 'lucide-react'
import { useStore } from '@/lib/store'
import { getStatuses } from '@/lib/statuses'
import { autoColumns, baseRows, isBuiltin, parseBase, runFormula, sortRows, taskCount, type BaseRow } from '@/lib/bases'
import { formulaText } from '@/lib/formula'
import { setProp, typeOf, type PropType, type PropValue } from '@/lib/properties'
import { cx, relativeTime } from '@/lib/util'
import { StatusIcon } from './StatusIcon'
import { TYPE_ICONS, ValueEditor } from './PropertiesPanel'
import type { NoteStatus } from '@/lib/types'

// Khối ```base trong bản xem: bảng hoặc thẻ các ghi chú khớp điều kiện, sửa thuộc tính ngay trong ô.

const LABELS: Record<string, string> = { title: 'Name', notebook: 'Notebook', status: 'Status', tags: 'Tags', tasks: 'Tasks', updated: 'Updated', created: 'Created' }

export function BaseView({ source, selfId }: { source: string; selfId?: string }): React.JSX.Element {
  const notes = useStore((s) => s.notes)
  const books = useStore((s) => s.books)
  const tags = useStore((s) => s.tags)
  const statuses = useStore((s) => s.statuses)
  const spec = useMemo(() => parseBase(source), [source])
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null)
  const [view, setView] = useState<'table' | 'cards' | null>(null)

  const statusList = useMemo(() => getStatuses(), [statuses])
  const statusLabel = (id: string): string => (id === 'none' ? '' : statusList.find((s) => s.id === id)?.label ?? id)

  if (typeof spec === 'string') return <div className="base-error">{spec}</div>

  const all = baseRows(spec, notes, books, tags, selfId)
  const formulaNames = Object.keys(spec.formulas)
  const columns = (spec.columns ?? [...autoColumns(all), ...formulaNames]).filter((c) => c !== 'title')
  const activeSort = sort ?? spec.sort
  const formulaSort = (r: BaseRow, key: string): string | number | undefined => {
    if (!(key in spec.formulas)) return undefined
    const v = runFormula(spec.formulas[key], r, books, tags, statusLabel)
    if (v instanceof Error || v === null) return ''
    return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : formulaText(v).toLowerCase()
  }
  const rows = sortRows(all, activeSort, books, statusLabel, formulaSort).slice(0, spec.limit)
  const mode = view ?? spec.view
  // Kiểu của mỗi cột thuộc tính: theo giá trị đầu tiên có dữ liệu
  const colType = (key: string): PropType => {
    for (const r of rows) {
      const v = r.props[key]
      if (v !== undefined && v !== null && v !== '') return typeOf(v)
    }
    return 'text'
  }
  const types = Object.fromEntries(columns.map((c) => [c, colType(c)]))

  const clickHead = (key: string): void =>
    setSort((cur) => {
      const now = cur ?? spec.sort
      return now?.key === key ? (now.desc ? null : { key, desc: true }) : { key, desc: false }
    })

  return (
    <div className="base-view">
      <div className="base-bar">
        <span className="base-count">
          {rows.length}
          {all.length > rows.length ? ` of ${all.length}` : ''} {all.length === 1 ? 'note' : 'notes'}
        </span>
        {spec.from && <code className="base-from">{spec.from}</code>}
        <span className="flex-1" />
        <div className="segmented">
          <button className={cx(mode === 'table' && 'on')} title="Table" onClick={() => setView('table')}>
            <Table2 size={14} />
          </button>
          <button className={cx(mode === 'cards' && 'on')} title="Cards" onClick={() => setView('cards')}>
            <LayoutGrid size={14} />
          </button>
        </div>
      </div>
      {!rows.length ? (
        <p className="base-empty">No notes match{spec.from ? ` “${spec.from}”` : ''}.</p>
      ) : mode === 'table' ? (
        <div className="base-scroll">
          <table className="base-table">
            <thead>
              <tr>
                {['title', ...columns].map((c) => (
                  <th key={c} onClick={() => clickHead(c)} className={cx(activeSort?.key === c && 'sorted')}>
                    <span className="base-th">
                      {c in spec.formulas ? <Sigma size={12} /> : !isBuiltin(c) && (() => { const I = TYPE_ICONS[types[c]]; return <I size={12} /> })()}
                      {LABELS[c] ?? c}
                      {activeSort?.key === c && (activeSort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.note._id}>
                  <td className="base-title">
                    <NoteLink row={r} />
                  </td>
                  {columns.map((c) => (
                    <td key={c}>
                      <Cell row={r} col={c} type={types[c]} statusList={statusList} formula={spec.formulas[c]} statusLabel={statusLabel} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="base-cards">
          {rows.map((r) => (
            <div key={r.note._id} className="base-card">
              <NoteLink row={r} />
              {columns.map((c) => (
                <div key={c} className="base-card-row">
                  <span className="base-card-key">{LABELS[c] ?? c}</span>
                  <span className="base-card-val">
                    <Cell row={r} col={c} type={types[c]} statusList={statusList} formula={spec.formulas[c]} statusLabel={statusLabel} />
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function NoteLink({ row }: { row: BaseRow }): React.JSX.Element {
  return (
    <button className="base-note" title="Open note" onClick={() => useStore.getState().openNote(row.note._id)}>
      {row.note.title || 'Untitled'}
    </button>
  )
}

function Cell({ row, col, type, statusList, formula, statusLabel }: { row: BaseRow; col: string; type: PropType; statusList: ReturnType<typeof getStatuses>; formula?: string; statusLabel: (id: string) => string }): React.JSX.Element | null {
  const s = useStore.getState()
  const note = row.note
  if (formula !== undefined) {
    const v = runFormula(formula, row, s.books, s.tags, statusLabel)
    if (v instanceof Error) return <span className="base-formula-error" title={v.message}>⚠︎ {v.message}</span>
    return <span className={cx('base-formula', typeof v === 'number' && 'num')}>{formulaText(v)}</span>
  }
  switch (col) {
    case 'notebook':
      return <span className="base-muted">{s.books[note.bookId]?.name ?? ''}</span>
    case 'status':
      return (
        <label className="base-status">
          {note.status !== 'none' && <StatusIcon status={note.status} size={13} />}
          <select value={note.status} onChange={(e) => s.updateNote(note._id, { status: e.target.value as NoteStatus })}>
            <option value="none">—</option>
            {statusList.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>
        </label>
      )
    case 'tags':
      return (
        <span className="base-tags">
          {note.tags.map((id) => s.tags[id] && (
            <span key={id} className="tag-chip small" style={{ '--tag': s.tags[id].color } as React.CSSProperties}>
              {s.tags[id].name}
            </span>
          ))}
        </span>
      )
    case 'tasks': {
      const t = taskCount(note.body)
      return t.total ? <span className="base-muted">{t.done} of {t.total}</span> : null
    }
    case 'updated':
      return <span className="base-muted">{relativeTime(note.updatedAt)}</span>
    case 'created':
      return <span className="base-muted">{relativeTime(note.createdAt)}</span>
    default: {
      const value: PropValue = row.props[col] ?? null
      const write = (v: PropValue): void => {
        const cur = useStore.getState().notes[note._id]
        if (!cur) return
        const next = setProp(cur.body, col, v)
        if (next === null) useStore.getState().showNotice(`The properties of “${cur.title || 'Untitled'}” aren’t valid YAML.`, 'error')
        else if (next !== cur.body) useStore.getState().updateNote(note._id, { body: next })
      }
      return <ValueEditor type={row.props[col] === undefined || row.props[col] === null || row.props[col] === '' ? type : typeOf(value)} value={value} readOnly={false} onChange={write} />
    }
  }
}
