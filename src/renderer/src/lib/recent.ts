import { create } from 'zustand'
import { useStore } from './store'

// Ghi chú mở gần đây (mới nhất trước), nhớ trên máy này.
const KEY = 'inknote:recent'
const LIMIT = 30

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, LIMIT) : []
  } catch {
    return []
  }
}
export const useRecent = create<{ ids: string[] }>(() => ({ ids: read() }))

let started = false
export function startRecent(): void {
  if (started) return
  started = true
  useStore.subscribe((s, prev) => {
    const id = s.selectedNoteId
    if (!id || id === prev.selectedNoteId) return
    const ids = [id, ...useRecent.getState().ids.filter((x) => x !== id)].slice(0, LIMIT)
    useRecent.setState({ ids })
    try {
      localStorage.setItem(KEY, JSON.stringify(ids))
    } catch {
      // chỉ là tiện ích
    }
  })
}
