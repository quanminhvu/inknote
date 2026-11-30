import { useEffect, useState } from 'react'
import { Mic, Square, X } from 'lucide-react'
import { create } from 'zustand'
import { useStore } from '@/lib/store'
import { markdownFor, saveFile } from '@/lib/attachments'
import { getActiveEditor } from '@/lib/editorCommands'

// Ghi âm (giống Audio recorder của Obsidian): ghi bằng micro, lưu thành file đính kèm và chèn
// link vào ghi chú ở chỗ con trỏ. Bản xem hiện trình phát ngay dưới link.

interface RecState {
  recorder: MediaRecorder | null
  noteId: string | null
  startedAt: number
}
const useRec = create<RecState>(() => ({ recorder: null, noteId: null, startedAt: 0 }))
let chunks: Blob[] = []
let stream: MediaStream | null = null
let cancelled = false

export const isRecording = (): boolean => !!useRec.getState().recorder

const pad = (n: number): string => String(n).padStart(2, '0')
const stamp = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`

/** Bắt đầu / dừng ghi âm */
export async function toggleRecording(): Promise<void> {
  if (isRecording()) return stopRecording()
  const s = useStore.getState()
  const noteId = s.selectedNoteId
  const note = noteId ? s.notes[noteId] : undefined
  if (!note || note.trashed || (note.locked && !note.body)) {
    s.showNotice('Open a note to record into first.')
    return
  }
  if (window.inknote?.askMic && !(await window.inknote.askMic())) {
    s.showNotice('Inknote can’t use the microphone. Allow it in System Settings → Privacy & Security → Microphone.', 'error')
    return
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch {
    s.showNotice('No microphone is available.', 'error')
    return
  }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
  chunks = []
  cancelled = false
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  recorder.onstop = () => void finish(recorder.mimeType || type || 'audio/webm')
  recorder.start(1000)
  useRec.setState({ recorder, noteId, startedAt: Date.now() })
}

export function stopRecording(cancel = false): void {
  const { recorder } = useRec.getState()
  if (!recorder) return
  cancelled = cancel
  recorder.stop()
}

async function finish(mime: string): Promise<void> {
  const { noteId, startedAt } = useRec.getState()
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  useRec.setState({ recorder: null, noteId: null, startedAt: 0 })
  const s = useStore.getState()
  if (cancelled || !chunks.length) {
    chunks = []
    if (cancelled) s.showNotice('Recording discarded.')
    return
  }
  const ext = mime.includes('mp4') ? 'm4a' : 'webm'
  const blob = new Blob(chunks, { type: mime.split(';')[0] })
  chunks = []
  const doc = await saveFile(new File([blob], `Recording ${stamp(new Date(startedAt))}.${ext}`, { type: blob.type }))
  if (!doc) return
  const link = `${markdownFor(doc).replace('📎', '🎙')}\n`
  const view = getActiveEditor()
  const st = useStore.getState()
  if (view && !view.state.readOnly && st.selectedNoteId === noteId) {
    const { from, to } = view.state.selection.main
    const line = view.state.doc.lineAt(from)
    const insert = line.text.trim() ? `\n${link}` : link
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input' })
  } else if (noteId && st.notes[noteId]) {
    st.updateNote(noteId, { body: `${st.notes[noteId].body.replace(/\s*$/, '')}\n\n${link}` })
  }
  st.showNotice('Recording saved in the note.')
}

/** Thanh nhỏ khi đang ghi: thời gian, Dừng, Huỷ */
export function RecorderBar(): React.JSX.Element | null {
  const { recorder, startedAt } = useRec()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!recorder) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [recorder])
  if (!recorder) return null
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000))
  return (
    <div className="recorder-bar" role="status">
      <Mic size={14} className="recorder-dot" />
      <span className="recorder-time">
        {Math.floor(secs / 60)}:{pad(secs % 60)}
      </span>
      <button className="btn primary small" onClick={() => stopRecording()} title="Stop and save">
        <Square size={11} /> Stop
      </button>
      <button className="icon-btn small" onClick={() => stopRecording(true)} title="Discard">
        <X size={13} />
      </button>
    </div>
  )
}
