import { useStore } from './store'
import { dayKey } from './dueDates'

// Task lặp lại (giống plugin Tasks): task có 🔁 every …, khi đánh dấu xong thì thêm ngay dưới
// một task y hệt, chưa xong, với ngày hết hạn kế tiếp. Task vừa xong được ghi thêm ✅ ngày xong.
//
//   - [ ] Gửi báo cáo 🔁 every week @2026-12-05
//   every day | every 3 days | every week | every 2 weeks | every month | every year
//   every weekday (Thứ Hai–Thứ Sáu) | every monday … every sunday

const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/
const RULE = /🔁\s*every\s+(\d+\s+)?(day|days|week|weeks|month|months|year|years|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i
const DUE = /(^|[\s(])@(\d{4}-\d{2}-\d{2})((?: [01]?\d:[0-5]\d| 2[0-3]:[0-5]\d)?)(?=$|[\s.,;:!?)])/
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

export function nextDate(rule: string, from: Date): Date | null {
  const m = RULE.exec(rule)
  if (!m) return null
  const n = Math.max(1, Number(m[1]?.trim() || 1))
  const unit = m[2].toLowerCase()
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  if (unit.startsWith('day')) d.setDate(d.getDate() + n)
  else if (unit.startsWith('week') && unit !== 'weekday') d.setDate(d.getDate() + 7 * n)
  else if (unit.startsWith('month')) {
    const day = d.getDate()
    d.setDate(1)
    d.setMonth(d.getMonth() + n)
    // 31/1 + 1 tháng → 28/2 (không tràn sang tháng sau)
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  } else if (unit.startsWith('year')) {
    const day = d.getDate()
    d.setDate(1)
    d.setFullYear(d.getFullYear() + n)
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  }
  else if (unit === 'weekday') {
    do d.setDate(d.getDate() + 1)
    while (d.getDay() === 0 || d.getDay() === 6)
  } else {
    const target = DAYS.indexOf(unit)
    do d.setDate(d.getDate() + 1)
    while (d.getDay() !== target)
  }
  return d
}

/** Dòng task kế tiếp cho một task lặp lại vừa xong (hoặc null) */
export function nextOccurrence(line: string, today = new Date()): string | null {
  const m = TASK.exec(line)
  if (!m || !RULE.test(m[4])) return null
  const text = m[4].replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/g, '')
  const due = DUE.exec(text)
  const base = due ? new Date(`${due[2]}T00:00`) : today
  const next = nextDate(text, base)
  if (!next) return null
  const body = due ? text.replace(DUE, (_a, pre: string, _d: string, time: string) => `${pre}@${dayKey(next)}${time}`) : `${text} @${dayKey(next)}`
  return `${m[1]} ${m[3]}${body}`
}

const checked = (line: string): boolean => {
  const m = TASK.exec(line)
  return !!m && m[2] !== ' '
}

/** Theo dõi mọi lần sửa ghi chú: task lặp lại vừa chuyển sang xong thì thêm lần kế tiếp */
let started = false
export function startRecurringTasks(): void {
  if (started) return
  started = true
  useStore.subscribe((s, prev) => {
    if (s.notes === prev.notes) return
    for (const [id, note] of Object.entries(s.notes)) {
      const old = prev.notes[id]
      if (!old || old.body === note.body || note.trashed || !note.body.includes('🔁')) continue
      const before = old.body.split('\n')
      const after = note.body.split('\n')
      // Chỉ xử lý trường hợp đánh dấu xong (cùng số dòng, đúng một dòng task đổi trạng thái)
      if (before.length !== after.length) continue
      const changed = after.findIndex((l, i) => l !== before[i])
      if (changed < 0 || after.some((l, i) => i !== changed && l !== before[i])) continue
      const line = after[changed]
      // Bỏ đánh dấu một task đã có ✅ ngày xong: bỏ luôn ngày xong
      if (!checked(line) && checked(before[changed]) && /\s*✅\s*\d{4}-\d{2}-\d{2}/.test(line)) {
        const lines = [...after]
        lines[changed] = line.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/g, '')
        queueMicrotask(() => {
          const cur = useStore.getState().notes[id]
          if (cur && cur.body === note.body) useStore.getState().updateNote(id, { body: lines.join('\n') })
        })
        continue
      }
      if (!checked(line) || checked(before[changed]) || before[changed].replace(TASK, '$4') !== line.replace(TASK, '$4')) continue
      const next = nextOccurrence(line)
      if (!next) continue
      const doneLine = /✅\s*\d{4}-\d{2}-\d{2}/.test(line) ? line : `${line} ✅ ${dayKey(new Date())}`
      const lines = [...after]
      lines.splice(changed, 1, doneLine, next.replace(TASK, (_a, a: string, _b: string, c: string, d: string) => `${a} ${c}${d}`))
      // Sửa sau nhịp hiện tại để không lồng vào lần cập nhật đang chạy
      queueMicrotask(() => {
        const cur = useStore.getState().notes[id]
        if (cur && cur.body === note.body) useStore.getState().updateNote(id, { body: lines.join('\n') })
      })
    }
  })
}
