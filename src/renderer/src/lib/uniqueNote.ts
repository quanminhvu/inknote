import { useStore } from './store'
import { allTemplates, applyTemplate } from './templates'

// Ghi chú có mã thời gian (giống Unique note creator của Obsidian, cho cách ghi Zettelkasten):
// tiêu đề là 202611301530; đã có thì thêm giây (20261130153012). Nếu có template tên chứa
// "unique" hoặc "zettel" thì dùng template đó (tiêu đề vẫn là mã thời gian).

const pad = (n: number): string => String(n).padStart(2, '0')

export function uniqueId(now = new Date(), withSeconds = false): string {
  const base = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`
  return withSeconds ? `${base}${pad(now.getSeconds())}` : base
}

export function newUniqueNote(): void {
  const s = useStore.getState()
  const taken = new Set(Object.values(s.notes).filter((n) => !n.trashed).map((n) => n.title.trim()))
  const now = new Date()
  let title = uniqueId(now)
  if (taken.has(title)) title = uniqueId(now, true)
  for (let i = 2; taken.has(title); i++) title = `${uniqueId(now, true)}-${i}`
  const template = allTemplates().find((t) => !t.builtin && /\b(unique|zettel)/i.test(t.name))
  if (template) {
    applyTemplate({ ...template, title })
  } else {
    const id = s.createNote()
    useStore.getState().updateNote(id, { title })
    setTimeout(() => document.querySelector<HTMLElement>('.cm-content')?.focus(), 0)
  }
}
