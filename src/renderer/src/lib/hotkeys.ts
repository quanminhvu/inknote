import { create } from 'zustand'
import { isMac } from './util'

// Phím tắt tự đặt cho các lệnh trong ⌘K (Preferences → Shortcuts → Your hotkeys).
// Lưu trên máy này. Phím tự đặt được ưu tiên hơn phím có sẵn của app.

const KEY = 'inknote:hotkeys'

function read(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]))
  } catch {
    return {}
  }
}

/** commandId → phím ("Mod-Shift-K") */
export const useHotkeys = create<{ map: Record<string, string> }>(() => ({ map: read() }))
useHotkeys.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s.map))
  } catch {
    // chỉ là tiện ích
  }
})

export function setHotkey(commandId: string, combo: string | null): void {
  const map = { ...useHotkeys.getState().map }
  if (combo) {
    // Mỗi phím chỉ cho một lệnh: bỏ phím này khỏi lệnh khác
    for (const [id, c] of Object.entries(map)) if (c === combo) delete map[id]
    map[commandId] = combo
  } else delete map[commandId]
  useHotkeys.setState({ map })
}

const MODIFIER_KEYS = ['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn']

/** Phím từ một lần nhấn: "Mod-Alt-Shift-K" (Mod = ⌘ trên macOS, Ctrl ở nơi khác). null = chỉ là phím bổ trợ */
export function comboOf(e: KeyboardEvent | React.KeyboardEvent): string | null {
  if (MODIFIER_KEYS.includes(e.key)) return null
  const mac = isMac()
  const parts: string[] = []
  if (mac ? e.metaKey : e.ctrlKey) parts.push('Mod')
  if (mac && e.ctrlKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  // Dùng mã phím vật lý cho chữ / số (⌥ trên macOS đổi ký tự gõ ra)
  const code = e.code
  let key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key
  if (key === ' ') key = 'Space'
  parts.push(key)
  return parts.join('-')
}

/** Phím để hiển thị: ⌘⇧K trên macOS, Ctrl+Shift+K ở nơi khác */
export function comboLabel(combo: string): string {
  const parts = combo.split('-')
  if (!isMac()) return parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).join('+')
  const glyph: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: '↩', Backspace: '⌫', Escape: 'esc', Space: 'Space', Tab: '⇥' }
  return parts.map((p) => glyph[p] ?? p).join('')
}

/** Phím có thể gán: phải có ⌘/Ctrl/⌥, hoặc là F1–F12 */
export const assignable = (combo: string): boolean => /(^|-)(Mod|Ctrl|Alt)-/.test(combo) || /(^|-)F\d{1,2}$/.test(combo)

let runner: ((commandId: string) => boolean) | null = null
/** CommandPalette đăng ký cách chạy một lệnh theo id */
export function setHotkeyRunner(fn: (commandId: string) => boolean): void {
  runner = fn
}

let started = false
let recording = false
export const setHotkeyRecording = (on: boolean): void => {
  recording = on
}

/** Nghe phím ở cả cửa sổ (pha capture, trước các phím có sẵn) */
export function startHotkeys(): void {
  if (started) return
  started = true
  window.addEventListener(
    'keydown',
    (e) => {
      if (recording || e.isComposing) return
      const map = useHotkeys.getState().map
      if (!Object.keys(map).length) return
      const combo = comboOf(e)
      if (!combo || !assignable(combo)) return
      const id = Object.keys(map).find((k) => map[k] === combo)
      if (!id || !runner) return
      if (runner(id)) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
    true
  )
}
