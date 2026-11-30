import { useStore } from './store'
import type { NoteStatus } from './types'
import { KANBAN_TEMPLATE } from './kanban'
import { askTemplateQuestions } from '@/components/TemplateQuestions'

export interface TemplateLike {
  id: string
  name: string
  title: string
  body: string
  /** Tên tag (template có sẵn) hoặc id tag (template của người dùng) */
  tagNames?: string[]
  tagIds?: string[]
  status: NoteStatus
  builtin: boolean
  bookId?: string
}

// Template có sẵn. Chỉ dùng biến {{...}} an toàn, không bao giờ chạy code.
export const BUILTIN_TEMPLATES: TemplateLike[] = [
  {
    id: 'builtin:daily',
    name: 'Daily Log',
    title: '{{date}} {{weekday}}',
    body: '## Focus\n\n- [ ] \n\n## Notes\n\n\n## Done today\n\n- \n',
    tagNames: ['daily'],
    status: 'none',
    builtin: true
  },
  {
    id: 'builtin:weekly',
    name: 'Weekly Review',
    title: '{{isoweek}}',
    body: '**{{weekstart}} → {{weekend}}**\n\n## Goals this week\n\n- [ ] \n\n## Notes\n\n\n## Review\n\n- What went well:\n- What to change:\n',
    tagNames: ['weekly'],
    status: 'none',
    builtin: true
  },
  {
    id: 'builtin:monthly',
    name: 'Monthly Review',
    title: '{{year}}-{{month}} {{monthname}}',
    body: '## Goals for {{monthname}}\n\n- [ ] \n\n## Highlights\n\n- \n\n## Next month\n\n- \n',
    tagNames: ['monthly'],
    status: 'none',
    builtin: true
  },
  {
    id: 'builtin:meeting',
    name: 'Meeting Notes',
    title: 'Meeting – {{date}}',
    body: '**When:** {{date}} {{time}}\n**Attendees:** \n\n## Agenda\n\n1. \n\n## Notes\n\n\n## Decisions\n\n- \n\n## Action items\n\n- [ ] \n',
    tagNames: ['meeting'],
    status: 'none',
    builtin: true
  },
  {
    id: 'builtin:bug',
    name: 'Bug Report',
    title: 'Bug: ',
    body: '## Summary\n\n\n## Steps to reproduce\n\n1. \n\n## Expected\n\n\n## Actual\n\n\n## Environment\n\n- Version: \n- OS: \n\n## Notes\n\n',
    tagNames: ['bug'],
    status: 'active',
    builtin: true
  },
  {
    id: 'builtin:plan',
    name: 'Project Plan',
    title: 'Plan: ',
    body: '## Goal\n\n\n## Why now\n\n\n## Scope\n\n- In: \n- Out: \n\n## Milestones\n\n- [ ] \n\n## Risks\n\n- \n\n## Open questions\n\n- \n',
    tagNames: ['plan'],
    status: 'active',
    builtin: true
  },
  {
    id: 'builtin:kanban',
    name: 'Kanban Board',
    title: 'Board: ',
    body: KANBAN_TEMPLATE,
    tagNames: ['board'],
    status: 'active',
    builtin: true
  },
  {
    id: 'builtin:learning',
    name: 'Learning Notes',
    title: '',
    body: '**Source:** \n**Date:** {{date}}\n\n## Key ideas\n\n- \n\n## Questions\n\n- \n\n## How I will use this\n\n',
    tagNames: ['learning'],
    status: 'none',
    builtin: true
  }
]

const pad = (n: number): string => String(n).padStart(2, '0')

/** Thay {{date}}, {{time}}… bằng giờ địa phương (không dùng giờ UTC). */
/** Thứ Hai đầu tuần (theo ISO: tuần bắt đầu Thứ Hai) */
function mondayOf(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7))
  return m
}
/** Tuần ISO: năm của tuần và số tuần (1–53) */
export function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return { year: t.getUTCFullYear(), week: Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7) }
}
const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/**
 * Biến trong template:
 *   {{date}} {{time}} {{datetime}} {{year}} {{month}} {{day}} {{weekday}}
 *   {{monthname}} {{quarter}} {{week}} (W49) {{isoweek}} (2026-W49)
 *   {{yesterday}} {{tomorrow}} {{weekstart}} {{weekend}} (Thứ Hai / Chủ Nhật của tuần này)
 *   {{date+3}} {{date-7}} (cộng trừ ngày)   {{notebook}} (notebook của ghi chú đang xem)
 *   {{prompt:Câu hỏi}} {{choice:Câu hỏi|A|B|C}}: hỏi khi tạo ghi chú (xem askTemplateQuestions)
 */
export function fillPlaceholders(text: string, now = new Date(), answers: Record<string, string> = {}): string {
  const w = isoWeek(now)
  const monday = mondayOf(now)
  const s = useStore.getState()
  const current = s.selectedNoteId ? s.notes[s.selectedNoteId] : undefined
  const values: Record<string, string> = {
    date: ymd(now),
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    year: String(now.getFullYear()),
    month: pad(now.getMonth() + 1),
    day: pad(now.getDate()),
    weekday: now.toLocaleDateString(undefined, { weekday: 'long' }),
    monthname: now.toLocaleDateString(undefined, { month: 'long' }),
    quarter: `Q${Math.floor(now.getMonth() / 3) + 1}`,
    week: `W${pad(w.week)}`,
    isoweek: `${w.year}-W${pad(w.week)}`,
    yesterday: ymd(addDays(now, -1)),
    tomorrow: ymd(addDays(now, 1)),
    weekstart: ymd(monday),
    weekend: ymd(addDays(monday, 6)),
    notebook: (current && s.books[current.bookId]?.name) || ''
  }
  values.datetime = `${values.date} ${values.time}`
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (all, raw: string) => {
    const key = raw.toLowerCase()
    if (key in values) return values[key]
    const offset = /^date\s*([+-])\s*(\d{1,4})$/.exec(key)
    if (offset) return ymd(addDays(now, (offset[1] === '-' ? -1 : 1) * Number(offset[2])))
    const q = /^(prompt|choice):\s*([^|]+)/i.exec(raw)
    if (q && q[2].trim() in answers) return answers[q[2].trim()]
    return all
  })
}

export interface TemplateQuestion {
  label: string
  /** Lựa chọn (choice); không có = ô nhập chữ (prompt) */
  options?: string[]
}

/** Các câu hỏi {{prompt:…}} / {{choice:…|…}} trong template (mỗi câu hỏi một lần) */
export function questionsIn(...texts: string[]): TemplateQuestion[] {
  const out = new Map<string, TemplateQuestion>()
  for (const t of texts) {
    for (const m of t.matchAll(/\{\{\s*(prompt|choice):\s*([^}]+?)\s*\}\}/gi)) {
      const [label, ...opts] = m[2].split('|').map((x) => x.trim())
      if (!label || out.has(label)) continue
      out.set(label, m[1].toLowerCase() === 'choice' && opts.length ? { label, options: opts.filter(Boolean) } : { label })
    }
  }
  return [...out.values()]
}

export function allTemplates(): TemplateLike[] {
  const user: TemplateLike[] = Object.values(useStore.getState().templates)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      id: t._id,
      name: t.name,
      title: t.title,
      body: t.body,
      tagIds: t.tags,
      status: t.status,
      builtin: false,
      bookId: t.bookId
    }))
  return [...user, ...BUILTIN_TEMPLATES]
}

/**
 * Dùng template: nếu ghi chú đang mở còn trống thì điền vào đó,
 * nếu không thì tạo ghi chú mới. Không bao giờ ghi đè nội dung đã có.
 */
export function applyTemplate(template: TemplateLike): void {
  // Template có câu hỏi: hỏi trước, huỷ thì không tạo gì
  const questions = questionsIn(template.title, template.body)
  if (questions.length) {
    void askTemplateQuestions(template.name, questions).then((answers) => answers && fillTemplate(template, answers))
    return
  }
  fillTemplate(template, {})
}

function fillTemplate(template: TemplateLike, answers: Record<string, string>): void {
  const s = useStore.getState()
  const current = s.selectedNoteId ? s.notes[s.selectedNoteId] : undefined
  const reuse = current && !current.trashed && !current.title.trim() && !current.body.trim()
  const noteId = reuse ? current._id : s.createNote()

  const tags = [
    ...(template.tagIds ?? []).filter((id) => useStore.getState().tags[id]),
    ...(template.tagNames ?? []).map((name) => useStore.getState().ensureTag(name))
  ]
  const existing = useStore.getState().notes[noteId]?.tags ?? []
  useStore.getState().updateNote(noteId, {
    title: fillPlaceholders(template.title, new Date(), answers),
    body: fillPlaceholders(template.body, new Date(), answers),
    tags: [...new Set([...existing, ...tags])],
    ...(template.status !== 'none' ? { status: template.status } : {}),
    // Notebook đặt sẵn của template (nếu notebook đó vẫn còn)
    ...(template.bookId && useStore.getState().books[template.bookId] ? { bookId: template.bookId } : {})
  })
  useStore.getState().flush()

  // Đưa con trỏ vào chỗ cần điền: tiêu đề nếu còn trống, nếu không thì nội dung
  setTimeout(() => {
    const title = document.querySelector<HTMLInputElement>('.note-title')
    if (title && !title.value.trim()) title.focus()
    else if (title && /[:–-]\s*$/.test(title.value)) {
      title.focus()
      title.setSelectionRange(title.value.length, title.value.length)
    } else document.querySelector<HTMLElement>('.cm-content')?.focus()
  }, 0)
}
