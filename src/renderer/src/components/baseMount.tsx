import { createRoot, type Root } from 'react-dom/client'
import { BaseView } from './BaseView'
import { TasksView } from './TasksView'

// Dựng các khối ```base trong bản xem (HTML do markdown-it tạo) thành bảng React.
// Mỗi lần HTML đổi, khối cũ bị thay: gỡ root cũ, dựng root mới cho khối mới.

export type BaseRoots = Map<HTMLElement, Root>

export function mountBases(root: HTMLElement, roots: BaseRoots, selfId?: string): void {
  for (const [el, r] of roots) {
    if (!root.contains(el)) {
      // Gỡ sau, không gỡ trong lúc React đang dựng
      queueMicrotask(() => r.unmount())
      roots.delete(el)
    }
  }
  root.querySelectorAll<HTMLElement>('.base-block').forEach((block) => {
    if (roots.has(block)) return
    const source = block.querySelector('.base-src')?.textContent ?? ''
    const host = document.createElement('div')
    block.appendChild(host)
    const r = createRoot(host)
    r.render(block.classList.contains('tasks-block') ? <TasksView source={source} /> : <BaseView source={source} selfId={selfId} />)
    roots.set(block, r)
  })
}

export function unmountBases(roots: BaseRoots): void {
  for (const r of roots.values()) queueMicrotask(() => r.unmount())
  roots.clear()
}
