import { useMemo } from 'react'
import { useStore } from '@/lib/store'
import { collectTasks, type TaskItem } from '@/lib/tasks'
import { dayKey, dueLabel, dueState, withoutDue } from '@/lib/dueDates'
import { matchesQuery, parseQuery } from '@/lib/search'
import { renderInlineMarkdown, toggleTask } from '@/lib/markdown'
import { cx } from '@/lib/util'

// Khối ```tasks trong bản xem: gom task từ mọi ghi chú theo điều kiện (giống plugin Tasks).
//
//   ```tasks
//   not done
//   due before next week          (due today / due before 2026-12-31 / due after … / due on …)
//   overdue                       (hoặc: no due date / has due date)
//   from: tag:laboro book:Work    (chỉ task trong các ghi chú khớp câu tìm này)
//   text includes report
//   sort by due                   (due / note / text; thêm "reverse")
//   group by note
//   limit 30
//   ```

interface TaskQuery {
  done: boolean | null
  dueBefore?: string
  dueAfter?: string
  dueOn?: string
  overdue?: boolean
  hasDue?: boolean
  from: string
  text: string[]
  sort: 'due' | 'note' | 'text' | null
  reverse: boolean
  group: boolean
  limit: number
}

const pad = (n: number): string => String(n).padStart(2, '0')
function dateWord(word: string, now = new Date()): string | null {
  const w = word.trim().toLowerCase()
  if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return w
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (w === 'today') return dayKey(d)
  if (w === 'tomorrow') return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1))
  if (w === 'yesterday') return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1))
  if (w === 'next week') return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7))
  if (w === 'next month') return `${d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear()}-${pad(((d.getMonth() + 1) % 12) + 1)}-${pad(d.getDate())}`
  const n = /^in (\d+) days?$/.exec(w)
  if (n) return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(n[1])))
  return null
}

export function parseTaskQuery(src: string): TaskQuery | string {
  const q: TaskQuery = { done: null, from: '', text: [], sort: null, reverse: false, group: false, limit: 200 }
  for (const raw of src.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const l = line.toLowerCase()
    let m: RegExpExecArray | null
    if (l === 'not done') q.done = false
    else if (l === 'done') q.done = true
    else if (l === 'overdue') q.overdue = true
    else if (l === 'no due date') q.hasDue = false
    else if (l === 'has due date') q.hasDue = true
    else if ((m = /^due (before|after|on) (.+)$/.exec(l)) || (m = /^due (today|tomorrow)$/.exec(l))) {
      const [kind, when] = m[2] ? [m[1], m[2]] : ['on', m[1]]
      const date = dateWord(when)
      if (!date) return `Line “${line}”: use a date like 2026-12-31, today, tomorrow, next week or in 3 days.`
      if (kind === 'before') q.dueBefore = date
      else if (kind === 'after') q.dueAfter = date
      else q.dueOn = date
    } else if ((m = /^from:\s*(.*)$/i.exec(line))) q.from = m[1]
    else if ((m = /^text includes (.+)$/i.exec(line))) q.text.push(m[1].toLowerCase())
    else if ((m = /^sort by (due|note|text)( reverse)?$/.exec(l))) {
      q.sort = m[1] as TaskQuery['sort']
      q.reverse = !!m[2]
    } else if (l === 'group by note') q.group = true
    else if ((m = /^limit (\d+)$/.exec(l))) q.limit = Math.min(1000, Number(m[1]))
    else return `I don’t understand “${line}”.`
  }
  return q
}

export function TasksView({ source }: { source: string }): React.JSX.Element {
  const notes = useStore((s) => s.notes)
  const books = useStore((s) => s.books)
  const tags = useStore((s) => s.tags)
  const q = useMemo(() => parseTaskQuery(source), [source])

  const tasks = useMemo(() => {
    if (typeof q === 'string') return []
    const terms = parseQuery(q.from)
    const allowed = terms.length ? new Set(Object.values(notes).filter((n) => !n.trashed && matchesQuery(n, terms, { books, tags })).map((n) => n._id)) : null
    const today = dayKey(new Date())
    let list = collectTasks(notes).filter((t) => {
      if (allowed && !allowed.has(t.noteId)) return false
      if (q.done !== null && t.done !== q.done) return false
      if (q.hasDue !== undefined && !!t.due !== q.hasDue) return false
      if (q.overdue && !(t.due && !t.done && t.due < today)) return false
      if (q.dueBefore && !(t.due && t.due < q.dueBefore)) return false
      if (q.dueAfter && !(t.due && t.due > q.dueAfter)) return false
      if (q.dueOn && t.due !== q.dueOn) return false
      const text = t.text.toLowerCase()
      return q.text.every((w) => text.includes(w))
    })
    const key = (t: TaskItem): string => (q.sort === 'note' ? t.noteTitle.toLowerCase() : q.sort === 'text' ? t.text.toLowerCase() : (t.due ?? '9999') + (t.dueAt ? String(t.dueAt) : ''))
    if (q.sort) list = [...list].sort((a, b) => key(a).localeCompare(key(b)) * (q.reverse ? -1 : 1))
    return list.slice(0, q.limit)
  }, [q, notes, books, tags])

  if (typeof q === 'string') return <div className="base-error">{q}</div>

  const toggle = (t: TaskItem): void => {
    const note = useStore.getState().notes[t.noteId]
    if (note && !note.trashed && !(note.locked && !note.body)) useStore.getState().updateNote(t.noteId, { body: toggleTask(note.body, t.index) })
  }
  const groups = q.group ? [...new Map(tasks.map((t) => [t.noteId, tasks.filter((x) => x.noteId === t.noteId)])).values()] : [tasks]

  return (
    <div className="tasks-view">
      <div className="base-bar">
        <span className="base-count">
          {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
        </span>
      </div>
      {!tasks.length && <p className="base-empty">No tasks match.</p>}
      {groups.map((list, gi) => (
        <div key={gi} className="tasks-group">
          {q.group && list[0] && (
            <button className="tasks-group-title" onClick={() => useStore.getState().openNote(list[0].noteId)}>
              {list[0].noteTitle}
            </button>
          )}
          {list.map((t) => (
            <div key={`${t.noteId}:${t.line}`} className={cx('tasks-row', t.done && 'done')}>
              <input type="checkbox" checked={t.done} onChange={() => toggle(t)} />
              <span className="tasks-text" dangerouslySetInnerHTML={{ __html: renderInlineMarkdown(withoutDue(t.text)) }} />
              {t.due && <span className={cx('due', `due-${dueState(t.due, t.done)}`)}>{dueLabel(t.due, new Date(), t.done)}</span>}
              {!q.group && (
                <button className="tasks-note" title="Open note" onClick={() => useStore.getState().openNote(t.noteId)}>
                  {t.noteTitle}
                </button>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
