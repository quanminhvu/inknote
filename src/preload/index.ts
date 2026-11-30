import { contextBridge, ipcRenderer, webUtils } from 'electron'

// Renderer chỉ gửi dữ liệu; mọi đường dẫn file đều do main process quyết định
// (thư mục sao lưu đã cấu hình, hoặc đường dẫn người dùng chọn qua hộp thoại).
contextBridge.exposeInMainWorld('inknote', {
  platform: process.platform,
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    setBackupEnabled: (enabled: boolean) => ipcRenderer.invoke('settings:setBackupEnabled', enabled),
    chooseBackupDir: () => ipcRenderer.invoke('settings:chooseBackupDir'),
    resetBackupDir: () => ipcRenderer.invoke('settings:resetBackupDir'),
    setTray: (enabled: boolean) => ipcRenderer.invoke('settings:setTray', enabled),
    setMcp: (patch: { enabled?: boolean; allowEdits?: boolean }) => ipcRenderer.invoke('settings:setMcp', patch)
  },
  /** Yêu cầu từ AI agent (MCP), chuyển qua main; trả kết quả về main */
  mcp: {
    serve: (handler: (op: string, tool: string, args: unknown, allowEdits: boolean, client: string) => Promise<unknown>) => {
      const listener = (_event: Electron.IpcRendererEvent, id: number, op: string, tool: string, args: unknown, allowEdits: boolean, client: string): void => {
        handler(op, tool, args, allowEdits, client).then(
          (result) => ipcRenderer.send('mcp:result', id, true, result),
          (err: unknown) => ipcRenderer.send('mcp:result', id, false, err instanceof Error ? err.message : String(err))
        )
      }
      ipcRenderer.on('mcp:call', listener)
      ipcRenderer.send('mcp:ready')
      return () => ipcRenderer.removeListener('mcp:call', listener)
    }
  },
  askMic: (): Promise<boolean> => ipcRenderer.invoke('media:askMic'),
  mirror: {
    choose: () => ipcRenderer.invoke('mirror:choose'),
    off: () => ipcRenderer.invoke('mirror:off'),
    open: () => ipcRenderer.invoke('mirror:open'),
    sync: (desired: unknown[]) => ipcRenderer.invoke('mirror:sync', desired),
    adopt: (id: string, rel: string, content: string, noteAt: number) => ipcRenderer.invoke('mirror:adopt', id, rel, content, noteAt)
  },
  backup: {
    write: (upserts: unknown[], deletes: string[]) => ipcRenderer.invoke('backup:write', upserts, deletes),
    open: () => ipcRenderer.invoke('backup:open'),
    pickAndRead: () => ipcRenderer.invoke('backup:pickAndRead'),
    missingFiles: (ids: string[]) => ipcRenderer.invoke('backup:missingFiles', ids),
    writeFile: (meta: unknown, bytes: Uint8Array) => ipcRenderer.invoke('backup:writeFile', meta, bytes)
  },
  exporter: {
    note: (title: string, content: string, attachments: unknown[] = []) => ipcRenderer.invoke('export:note', title, content, attachments),
    html: (title: string, html: string) => ipcRenderer.invoke('export:html', title, html),
    pdf: (title: string, html: string) => ipcRenderer.invoke('export:pdf', title, html),
    image: (title: string, html: string, mode: 'save' | 'copy') => ipcRenderer.invoke('export:image', title, html, mode),
    tree: (label: string, files: unknown[], attachments: unknown[] = []) => ipcRenderer.invoke('export:tree', label, files, attachments)
  },
  files: {
    open: (id: string, name: string, bytes: Uint8Array) => ipcRenderer.invoke('file:open', id, name, bytes)
  },
  code: {
    open: (path: string, line: number, col: number, editor: string, roots: string[]) => ipcRenderer.invoke('code:open', path, line, col, editor, roots),
    pickFolder: () => ipcRenderer.invoke('code:pickFolder')
  },
  web: {
    title: (url: string) => ipcRenderer.invoke('web:title', url),
    githubSnippet: (url: string) => ipcRenderer.invoke('web:githubSnippet', url)
  },
  utilities: {
    translate: (text: string, target: string, source = 'auto') => ipcRenderer.invoke('util:translate', text, target, source),
    open: (url: string) => ipcRenderer.invoke('util:open', url),
    lookUp: () => ipcRenderer.invoke('util:lookUp'),
    ocr: (image: Uint8Array | string) => ipcRenderer.invoke('util:ocr', image),
    runCode: (lang: 'js' | 'python', code: string) => ipcRenderer.invoke('util:runCode', lang, code)
  },
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  readClipboardText: () => ipcRenderer.invoke('clipboard:readText'),
  openNoteWindow: (id: string) => ipcRenderer.send('window:openNote', id),
  openQuickNote: (id: string, bookId: string) => ipcRenderer.send('window:openQuickNote', id, bookId),
  setOnTop: (onTop: boolean): Promise<boolean> => ipcRenderer.invoke('window:setOnTop', onTop),
  showInMain: (id: string) => ipcRenderer.send('window:showInMain', id),
  importer: {
    pick: () => ipcRenderer.invoke('import:pick'),
    /** Kéo thả: đọc các file / thư mục được thả vào cửa sổ */
    paths: (files: File[]) => ipcRenderer.invoke('import:paths', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    appleNotes: () => ipcRenderer.invoke('import:appleNotes'),
    kindlePick: () => ipcRenderer.invoke('import:kindlePick')
  },
  themes: {
    list: () => ipcRenderer.invoke('themes:list'),
    setAppearance: (mode: 'light' | 'dark' | 'system') => ipcRenderer.send('themes:appearance', mode),
    openFolder: () => ipcRenderer.invoke('themes:openFolder'),
    getUserStyles: () => ipcRenderer.invoke('styles:get'),
    openUserStyles: () => ipcRenderer.invoke('styles:open')
  },
  shortcuts: {
    get: (kind: 'quickNote' | 'toggleWindow' = 'quickNote') => ipcRenderer.invoke('shortcuts:get', kind),
    set: (accelerator: string, kind: 'quickNote' | 'toggleWindow' = 'quickNote') => ipcRenderer.invoke('shortcuts:set', accelerator, kind)
  },
  /** Renderer báo đã sẵn sàng nhận lệnh (dùng cho phím tắt ghi nhanh khi cửa sổ vừa mở) */
  ready: () => ipcRenderer.send('renderer:ready'),
  onMenu: (callback: (command: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: string): void => callback(command)
    ipcRenderer.on('menu', listener)
    return () => ipcRenderer.removeListener('menu', listener)
  }
})
