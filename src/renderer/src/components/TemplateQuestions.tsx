import { useEffect, useState } from 'react'
import { LayoutTemplate } from 'lucide-react'
import { create } from 'zustand'
import type { TemplateQuestion } from '@/lib/templates'

// Hỏi người dùng khi tạo ghi chú từ template có {{prompt:…}} / {{choice:…|…}} (giống Templater).

interface AskState {
  name: string
  submit: string
  questions: TemplateQuestion[]
  resolve: ((answers: Record<string, string> | null) => void) | null
}
const useAsk = create<AskState>(() => ({ name: '', submit: 'Create Note', questions: [], resolve: null }))
export const isTemplateQuestionsOpen = (): boolean => !!useAsk.getState().resolve

/** Mở hộp hỏi; trả về câu trả lời, hoặc null khi huỷ */
export function askTemplateQuestions(name: string, questions: TemplateQuestion[], submit = 'Create Note'): Promise<Record<string, string> | null> {
  useAsk.getState().resolve?.(null)
  return new Promise((resolve) => useAsk.setState({ name, submit, questions, resolve }))
}

function finish(answers: Record<string, string> | null): void {
  const { resolve } = useAsk.getState()
  useAsk.setState({ resolve: null, questions: [] })
  resolve?.(answers)
}

export function TemplateQuestions(): React.JSX.Element | null {
  const { name, submit, questions, resolve } = useAsk()
  const [answers, setAnswers] = useState<Record<string, string>>({})

  useEffect(() => {
    setAnswers(Object.fromEntries(questions.map((q) => [q.label, q.options?.[0] ?? ''])))
    // Bảng lệnh vừa đóng trả focus về editor: lấy lại cho ô đầu tiên
    if (!questions.length) return
    const t = setTimeout(() => document.querySelector<HTMLElement>('.template-q input, .template-q select')?.focus(), 60)
    return () => clearTimeout(t)
  }, [questions])

  useEffect(() => {
    if (!resolve) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [resolve])

  if (!resolve) return null
  return (
    <div className="modal-backdrop" onMouseDown={() => finish(null)}>
      <form
        className="modal lock-dialog template-questions"
        role="dialog"
        aria-label="Template questions"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          finish(answers)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName !== 'BUTTON') {
            e.preventDefault()
            finish(answers)
          }
        }}
      >
        <header className="lock-dialog-head">
          <LayoutTemplate size={16} />
          <h2>{name}</h2>
        </header>
        <div className="template-q-body">
          {questions.map((q, i) => (
            <label key={q.label} className="template-q">
              <span>{q.label}</span>
              {q.options ? (
                <select className="settings-select" value={answers[q.label] ?? ''} autoFocus={i === 0} onChange={(e) => setAnswers((a) => ({ ...a, [q.label]: e.target.value }))}>
                  {q.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input className="prop-input template-q-input" value={answers[q.label] ?? ''} autoFocus={i === 0} onChange={(e) => setAnswers((a) => ({ ...a, [q.label]: e.target.value }))} />
              )}
            </label>
          ))}
        </div>
        <footer className="lock-dialog-actions">
          <button type="button" className="btn" onClick={() => finish(null)}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            {submit}
          </button>
        </footer>
      </form>
    </div>
  )
}
