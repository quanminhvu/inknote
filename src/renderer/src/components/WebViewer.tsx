import { createElement, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, X } from 'lucide-react'
import { closeSidePane, useSidePane } from './SidePane'

// Web viewer: xem trang web ngay trong Inknote, ở khung bên phải.
// Trang chạy trong <webview> tách biệt (session riêng, sandbox, không preload; xem src/main/index.ts).

interface WebviewEl extends HTMLElement {
  src: string
  loadURL: (url: string) => Promise<void>
  goBack: () => void
  goForward: () => void
  canGoBack: () => boolean
  canGoForward: () => boolean
  reload: () => void
  getURL: () => string
  getTitle: () => string
}

/** Chữ người dùng gõ → địa chỉ: thêm https:// khi thiếu; không giống địa chỉ thì tìm bằng Google */
export function toUrl(text: string): string | null {
  const t = text.trim()
  if (!t) return null
  if (/^https?:\/\//i.test(t)) return t
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) || /^localhost(:\d+)?(\/\S*)?$/.test(t)) return `${t.startsWith('localhost') ? 'http' : 'https'}://${t}`
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`
}

export function WebViewer({ initial }: { initial: string }): React.JSX.Element {
  const ref = useRef<WebviewEl | null>(null)
  const [src] = useState(initial.startsWith('http') ? initial : '')
  const [address, setAddress] = useState(src)
  const [title, setTitle] = useState('')
  const [nav, setNav] = useState({ back: false, forward: false, loading: false })
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!src) input.current?.focus()
    const el = ref.current
    if (!el) return
    const sync = (): void => {
      try {
        const url = el.getURL()
        setAddress(url)
        setTitle(el.getTitle())
        setNav((n) => ({ ...n, back: el.canGoBack(), forward: el.canGoForward() }))
        if (/^https?:\/\//.test(url)) useSidePane.setState({ url })
      } catch {
        // webview chưa sẵn sàng
      }
    }
    const start = (): void => setNav((n) => ({ ...n, loading: true }))
    const stop = (): void => {
      setNav((n) => ({ ...n, loading: false }))
      sync()
    }
    el.addEventListener('did-navigate', sync)
    el.addEventListener('did-navigate-in-page', sync)
    el.addEventListener('page-title-updated', sync)
    el.addEventListener('did-start-loading', start)
    el.addEventListener('did-stop-loading', stop)
    return () => {
      el.removeEventListener('did-navigate', sync)
      el.removeEventListener('did-navigate-in-page', sync)
      el.removeEventListener('page-title-updated', sync)
      el.removeEventListener('did-start-loading', start)
      el.removeEventListener('did-stop-loading', stop)
    }
  }, [src])

  const go = (text: string): void => {
    const url = toUrl(text)
    if (!url) return
    if (ref.current) void ref.current.loadURL(url).catch(() => undefined)
    else useSidePane.setState({ url: null }), setTimeout(() => useSidePane.setState({ url }), 0)
  }

  return (
    <section className="side-pane web-viewer" aria-label="Web page">
      <header className="side-pane-head web-head titlebar-drag">
        <button className="icon-btn" title="Back" disabled={!nav.back} onClick={() => ref.current?.goBack()}>
          <ArrowLeft size={15} />
        </button>
        <button className="icon-btn" title="Forward" disabled={!nav.forward} onClick={() => ref.current?.goForward()}>
          <ArrowRight size={15} />
        </button>
        <button className="icon-btn" title="Reload" disabled={!src} onClick={() => ref.current?.reload()}>
          <RotateCw size={14} className={nav.loading ? 'spin' : ''} />
        </button>
        <input
          ref={input}
          className="web-address"
          value={address}
          placeholder="Type a web address or search"
          title={title || address}
          spellCheck={false}
          onChange={(e) => setAddress(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') go(address)
            if (e.key === 'Escape') e.currentTarget.blur()
          }}
        />
        <button className="icon-btn" title="Open in your browser" disabled={!/^https?:/.test(address)} onClick={() => window.open(address)}>
          <ExternalLink size={14} />
        </button>
        <button className="icon-btn" title="Close" onClick={closeSidePane}>
          <X size={16} />
        </button>
      </header>
      <div className="side-pane-body web-body">
        {src ? (
          createElement('webview', { ref, src, partition: 'persist:inknote-web', className: 'web-frame' })
        ) : (
          <p className="board-empty">Type a web address above. Links open here when you ⌥-click them in a note.</p>
        )}
      </div>
    </section>
  )
}
