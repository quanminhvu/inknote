import { renderMarkdown } from './markdown'
import { resolveFileUrls } from './attachments'
import { embedSource } from './blocks'

// Điền nội dung cho các chỗ nhúng ![…](inknote://note/…) trong bản xem.
// Nội dung nhúng không nhúng tiếp (tránh vòng lặp ghi chú nhúng lẫn nhau).

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Điền (hoặc điền lại) mọi chỗ nhúng; chỉ ghi lại DOM khi nội dung đổi */
export function fillEmbeds(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('.note-embed').forEach((el) => {
    if (el.parentElement?.closest('.note-embed-body')) {
      el.innerHTML = `<span class="note-embed-error">Embedded notes aren’t shown inside an embed.</span>`
      return
    }
    const src = el.dataset.src ?? ''
    const res = embedSource(src)
    const html =
      'error' in res
        ? `<span class="note-embed-error">${esc(res.error)}</span>`
        : `<span class="note-embed-head"><a href="${esc(src)}">${esc(res.title)}</a></span><span class="note-embed-body">${resolveFileUrls(renderMarkdown(res.text))}</span>`
    if (el.dataset.html !== html) {
      el.dataset.html = html
      el.innerHTML = html
      // Bỏ data-source-line của nội dung nhúng: không thuộc ghi chú đang xem (outline, cuộn đồng bộ)
      el.querySelectorAll('[data-source-line]').forEach((n) => n.removeAttribute('data-source-line'))
    }
  })
}
