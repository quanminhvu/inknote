import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeTheme, shell, systemPreferences } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { MAX_FILE_BYTES, missingFiles, readBackup, writeBackup, writeFileBackup } from './backup'
import { freshDir, isAttachmentList, safeName, writeAttachments, writeTree } from './exporter'
import type { ExportFile } from './exporter'
import { backupDir, defaultBackupDir, getSettings, updateSettings } from './settings'
import { ensureStylesFile, ensureThemesDir, listUserThemes, readUserStyles } from './themes'
import { scanImport } from './importer'
import { fetchGithubSnippet, fetchTitle } from './web'
import { htmlToPdf } from './pdf'
import { htmlToImage } from './image'
import { mcpCommand } from './mcp'
import { readAppleNotes, scanFromDump } from './appleNotes'
import type { AppleNotesDump } from './appleNotes'
import { readFileSync, statSync } from 'node:fs'
import { getMainWindow } from './windows'
import { openCode, pickProjectFolder } from './codeOpen'
import { adoptMirrorFile, syncMirror, type DesiredNote } from './mirror'

export interface SettingsView {
  mirrorDir: string | null
  backupEnabled: boolean
  backupDir: string
  isDefaultDir: boolean
  lastBackupAt: number | null
  trayEnabled: boolean
  traySupported: boolean
  mcpEnabled: boolean
  mcpAllowEdits: boolean
  mcpCommand: { command: string; args: string[]; env: Record<string, string> }
}

function view(): SettingsView {
  const s = getSettings()
  return { backupEnabled: s.backupEnabled, backupDir: backupDir(), isDefaultDir: s.backupDir === null, lastBackupAt: s.lastBackupAt, trayEnabled: s.trayEnabled, traySupported: process.platform !== 'darwin', mcpEnabled: s.mcpEnabled, mcpAllowEdits: s.mcpAllowEdits, mcpCommand: mcpCommand(), mirrorDir: s.mirrorDir }
}

const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function isExportFiles(value: unknown): value is ExportFile[] {
  return (
    Array.isArray(value) &&
    value.every(
      (f) =>
        f &&
        typeof f === 'object' &&
        Array.isArray((f as ExportFile).folders) &&
        (f as ExportFile).folders.every((x) => typeof x === 'string') &&
        typeof (f as ExportFile).name === 'string' &&
        typeof (f as ExportFile).content === 'string'
    )
  )
}

export { view as settingsView }

export function registerIpc(openNoteWindow: (noteId: string, quick?: { bookId?: string }) => void): void {
  ipcMain.on('window:openNote', (_e, id: unknown) => {
    if (typeof id === 'string' && /^note:[A-Za-z0-9_-]{1,64}$/.test(id)) openNoteWindow(id)
  })
  // Đường dẫn file code trong ghi chú → mở bằng VS Code / Cursor / Windsurf / Zed
  ipcMain.handle('code:open', (_e, path: unknown, line: unknown, col: unknown, editor: unknown, roots: unknown) => openCode(path, line, col, editor, roots))
  ipcMain.handle('code:pickFolder', (event) => pickProjectFolder(BrowserWindow.fromWebContents(event.sender)))
  // Ghim cửa sổ ghi chú (Quick Note, ⌘⇧N) nổi trên mọi app và mọi Space, hoặc bỏ ghim
  ipcMain.handle('window:setOnTop', (event, onTop: unknown) => {
    const w = BrowserWindow.fromWebContents(event.sender)
    if (!w) return false
    const on = onTop === true
    w.setAlwaysOnTop(on, 'floating')
    w.setVisibleOnAllWorkspaces(on, { visibleOnFullScreen: true })
    return w.isAlwaysOnTop()
  })
  // Quick Note → "Mở trong app": đưa cửa sổ chính lên và mở ghi chú đó
  ipcMain.on('window:showInMain', (_e, id: unknown) => {
    const main = getMainWindow()
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
    if (typeof id === 'string' && /^note:[A-Za-z0-9_-]{1,64}$/.test(id)) main.webContents.send('menu', `open-note:${id}`)
  })
  // Quick Note: cửa sổ nhỏ ở góc màn hình, kiểu Quick Note của Apple Notes
  ipcMain.on('window:openQuickNote', (_e, id: unknown, bookId: unknown) => {
    if (typeof id !== 'string' || !/^note:[A-Za-z0-9_-]{1,64}$/.test(id)) return
    openNoteWindow(id, { bookId: typeof bookId === 'string' && /^book:[A-Za-z0-9_-]{1,64}$/.test(bookId) ? bookId : undefined })
  })
  const win = (event: Electron.IpcMainInvokeEvent): BrowserWindow | undefined =>
    BrowserWindow.fromWebContents(event.sender) ?? undefined

  ipcMain.handle('settings:get', () => view())

  ipcMain.handle('settings:setBackupEnabled', (_e, enabled: unknown) => {
    updateSettings({ backupEnabled: enabled === true })
    return view()
  })

  ipcMain.handle('settings:chooseBackupDir', async (event) => {
    const res = await dialog.showOpenDialog(win(event)!, {
      title: 'Choose Backup Folder',
      buttonLabel: 'Use This Folder',
      defaultPath: backupDir(),
      properties: ['openDirectory', 'createDirectory']
    })
    if (!res.canceled && res.filePaths[0]) updateSettings({ backupDir: res.filePaths[0] })
    return view()
  })

  // Ghi âm: xin quyền micro của macOS (lần đầu hệ thống hỏi người dùng)
  ipcMain.handle('media:askMic', async () => {
    if (process.platform !== 'darwin') return true
    // Kiểm thử với micro giả của Chromium: không hỏi quyền hệ thống
    if (app.commandLine.hasSwitch('use-fake-device-for-media-stream')) return true
    const status = systemPreferences.getMediaAccessStatus('microphone')
    if (status === 'granted') return true
    if (status === 'denied' || status === 'restricted') return false
    return systemPreferences.askForMediaAccess('microphone')
  })

  // Đồng bộ ghi chú với một thư mục file .md
  ipcMain.handle('mirror:choose', async (event) => {
    const res = await dialog.showOpenDialog(win(event)!, {
      title: 'Choose a Folder for Your Notes',
      message: 'Each note is saved as a Markdown file in this folder, in subfolders by notebook. Edits made to the files outside Inknote come back into Inknote.',
      buttonLabel: 'Sync Notes Here',
      properties: ['openDirectory', 'createDirectory']
    })
    if (!res.canceled && res.filePaths[0]) updateSettings({ mirrorDir: res.filePaths[0] })
    return view()
  })
  ipcMain.handle('mirror:off', () => {
    updateSettings({ mirrorDir: null })
    return view()
  })
  ipcMain.handle('mirror:open', () => {
    const dir = getSettings().mirrorDir
    if (dir) void shell.openPath(dir)
  })
  ipcMain.handle('mirror:sync', (_e, desired: unknown) => {
    const dir = getSettings().mirrorDir
    if (!dir) return { error: 'off' }
    const list: DesiredNote[] = (Array.isArray(desired) ? desired : []).filter(
      (d): d is DesiredNote =>
        !!d && typeof d === 'object' && typeof (d as DesiredNote).id === 'string' && typeof (d as DesiredNote).rel === 'string' && /\.md$/.test((d as DesiredNote).rel) && typeof (d as DesiredNote).content === 'string' && typeof (d as DesiredNote).updatedAt === 'number'
    )
    try {
      return { events: syncMirror(dir, list) }
    } catch (err) {
      return { error: (err as Error).message }
    }
  })
  ipcMain.handle('mirror:adopt', (_e, id: unknown, rel: unknown, content: unknown, noteAt: unknown) => {
    const dir = getSettings().mirrorDir
    if (dir && typeof id === 'string' && typeof rel === 'string' && typeof content === 'string' && typeof noteAt === 'number') adoptMirrorFile(dir, id, rel, content, noteAt)
  })

  ipcMain.handle('settings:resetBackupDir', () => {
    updateSettings({ backupDir: null })
    return view()
  })

  ipcMain.handle('backup:write', (_e, upserts: unknown, deletes: unknown) =>
    writeBackup(Array.isArray(upserts) ? upserts : [], Array.isArray(deletes) ? deletes : [])
  )

  ipcMain.handle('backup:missingFiles', (_e, ids: unknown) => missingFiles(Array.isArray(ids) ? ids : []))
  ipcMain.handle('backup:writeFile', (_e, meta: unknown, bytes: unknown) => writeFileBackup(meta, bytes))

  // Mở một file đính kèm bằng ứng dụng mặc định: ghi ra thư mục tạm do main chọn rồi mở
  ipcMain.handle('file:open', async (_e, id: unknown, name: unknown, bytes: unknown) => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof name !== 'string') return 'Invalid file'
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_FILE_BYTES) return 'Invalid file'
    const dir = join(app.getPath('temp'), 'inknote-open', id)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, safeName(name, 'attachment'))
    await writeFile(path, bytes)
    return (await shell.openPath(path)) || null
  })

  ipcMain.handle('backup:open', async () => {
    const dir = backupDir()
    if (!existsSync(dir)) return 'The backup folder does not exist yet.'
    return (await shell.openPath(dir)) || null
  })

  ipcMain.handle('backup:pickAndRead', async (event) => {
    const res = await dialog.showOpenDialog(win(event)!, {
      title: 'Restore from Backup',
      buttonLabel: 'Restore',
      message: 'Choose an Inknote backup folder. Notes that are newer here will not be overwritten.',
      defaultPath: existsSync(backupDir()) ? backupDir() : defaultBackupDir(),
      properties: ['openDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    return readBackup(res.filePaths[0])
  })

  // Import: main chỉ đọc những gì hộp thoại trả về
  ipcMain.handle('import:pick', async (event) => {
    const res = await dialog.showOpenDialog(win(event)!, {
      title: 'Import Notes',
      buttonLabel: 'Import',
      message: 'Choose Markdown or HTML files, a folder (Obsidian, Notion, Bear export), a .zip export or an Evernote .enex file.',
      properties: ['openFile', 'openDirectory', 'multiSelections'],
      filters: [{ name: 'Notes', extensions: ['md', 'markdown', 'txt', 'html', 'htm', 'enex', 'zip', 'textbundle'] }]
    })
    if (res.canceled || !res.filePaths.length) return null
    return scanImport(res.filePaths)
  })

  // Kéo thả file / thư mục vào cửa sổ: chỉ nhận đường dẫn tuyệt đối có thật (do chính người dùng thả vào)
  ipcMain.handle('import:paths', (_e, paths: unknown) => {
    if (!Array.isArray(paths)) return null
    const list = paths.filter((p): p is string => typeof p === 'string' && p.startsWith('/') && p.length < 4096 && existsSync(p)).slice(0, 200)
    return list.length ? scanImport(list) : null
  })

  ipcMain.handle('web:title', (_e, url: unknown) => fetchTitle(url))
  ipcMain.handle('web:githubSnippet', (_e, url: unknown) => fetchGithubSnippet(url))
  // Apple Notes: hồ sơ thử nghiệm có thể dùng dữ liệu mẫu thay cho Notes thật
  ipcMain.handle('import:appleNotes', async () => {
    const fixture = process.env['INKNOTE_USER_DATA'] ? process.env['INKNOTE_APPLE_NOTES_FIXTURE'] : undefined
    if (fixture) return scanFromDump(JSON.parse(readFileSync(fixture, 'utf8')) as AppleNotesDump)
    return readAppleNotes()
  })
  // Kindle: người dùng chọn file "My Clippings.txt"
  ipcMain.handle('import:kindlePick', async (event) => {
    const res = await dialog.showOpenDialog(win(event)!, {
      title: 'Import Kindle Highlights',
      buttonLabel: 'Import',
      message: 'Choose “My Clippings.txt” from the documents folder of your Kindle.',
      properties: ['openFile'],
      filters: [{ name: 'Kindle clippings', extensions: ['txt'] }]
    })
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    if (statSync(path).size > 50 * 1024 * 1024) return { error: 'This file is larger than 50 MB.' }
    return { text: readFileSync(path, 'utf8') }
  })
  ipcMain.handle('export:html', async (event, title: unknown, html: unknown) => {
    if (typeof title !== 'string' || typeof html !== 'string') return null
    const res = await dialog.showSaveDialog(win(event)!, {
      title: 'Export Note as HTML',
      defaultPath: `${safeName(title)}.html`,
      filters: [{ name: 'HTML', extensions: ['html'] }]
    })
    if (res.canceled || !res.filePath) return null
    await writeFile(res.filePath, html, 'utf8')
    return res.filePath
  })
  ipcMain.handle('export:pdf', async (event, title: unknown, html: unknown) => {
    if (typeof title !== 'string' || typeof html !== 'string') return null
    const res = await dialog.showSaveDialog(win(event)!, {
      title: 'Export Note as PDF',
      defaultPath: `${safeName(title)}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return null
    await writeFile(res.filePath, new Uint8Array(await htmlToPdf(html)))
    return res.filePath
  })
  // Ảnh PNG của ghi chú: lưu ra file, hoặc chép vào clipboard để dán vào chat
  ipcMain.handle('export:image', async (event, title: unknown, html: unknown, mode: unknown) => {
    if (typeof title !== 'string' || typeof html !== 'string' || (mode !== 'save' && mode !== 'copy')) return null
    const { image, cut } = await htmlToImage(html)
    if (image.isEmpty()) throw new Error('Empty image')
    if (mode === 'copy') {
      const png = new Uint8Array(image.toPNG())
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })])
      return { path: null, cut }
    }
    // Hồ sơ thử nghiệm: lưu thẳng vào thư mục chỉ định, không hỏi
    const testDir = process.env['INKNOTE_USER_DATA'] ? process.env['INKNOTE_TEST_EXPORT_DIR'] : undefined
    if (testDir) {
      const path = join(testDir, `${safeName(title)}.png`)
      await writeFile(path, new Uint8Array(image.toPNG()))
      return { path, cut }
    }
    const res = await dialog.showSaveDialog(win(event)!, {
      title: 'Export as Image',
      defaultPath: `${safeName(title)}.png`,
      filters: [{ name: 'PNG image', extensions: ['png'] }]
    })
    if (res.canceled || !res.filePath) return null
    await writeFile(res.filePath, new Uint8Array(image.toPNG()))
    return { path: res.filePath, cut }
  })
  // Dán chữ thuần (⌘⇧V): renderer bị sandbox nên đọc clipboard qua main
  ipcMain.handle('clipboard:readText', () => clipboard.readText())
  ipcMain.handle('app:openDataFolder', async () => (await shell.openPath(app.getPath('userData'))) || null)
  ipcMain.handle('themes:list', () => listUserThemes())
  // Lớp trong mờ của macOS (vibrancy) theo giao diện hệ thống; đổi sang sáng/tối
  // cho khớp theme đang dùng, nếu không sidebar sẽ sáng mà chữ lại sáng.
  ipcMain.on('themes:appearance', (_e, mode: unknown) => {
    if (mode === 'light' || mode === 'dark' || mode === 'system') nativeTheme.themeSource = mode
  })
  ipcMain.handle('themes:openFolder', async () => (await shell.openPath(ensureThemesDir())) || null)
  ipcMain.handle('styles:get', () => readUserStyles())
  ipcMain.handle('styles:open', async () => (await shell.openPath(ensureStylesFile())) || null)

  ipcMain.handle('export:note', async (event, title: unknown, content: unknown, attachments: unknown = []) => {
    if (typeof title !== 'string' || typeof content !== 'string' || !isAttachmentList(attachments)) return null
    const res = await dialog.showSaveDialog(win(event)!, {
      title: 'Export Note as Markdown',
      defaultPath: `${safeName(title)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (res.canceled || !res.filePath) return null
    await writeFile(res.filePath, content, 'utf8')
    writeAttachments(dirname(res.filePath), attachments)
    return res.filePath
  })

  ipcMain.handle('export:tree', async (event, label: unknown, files: unknown, attachments: unknown = []) => {
    if (typeof label !== 'string' || !isExportFiles(files) || !isAttachmentList(attachments)) return null
    const res = await dialog.showOpenDialog(win(event)!, {
      title: 'Export as Markdown',
      buttonLabel: 'Export Here',
      message: 'A new folder will be created inside the folder you choose.',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    const root = freshDir(res.filePaths[0], safeName(`${label} ${today()}`, 'Inknote Export'))
    const count = writeTree(root, files)
    writeAttachments(root, attachments)
    shell.showItemInFolder(root)
    return { path: root, count }
  })
}
