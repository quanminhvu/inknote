import { useStore } from './store'
import { useEditorPrefs } from './editorPrefs'
import { openPeriodicNote, openTodayNote } from './dailyNote'
import { openWorkspace, useWorkspaces } from './workspaces'

// Mở app thì vào đâu (giống plugin Homepage của Obsidian): Preferences → Editor → On launch.

let done = false
export function openHomepage(): void {
  if (done) return
  done = true
  const { startup, startupTarget } = useEditorPrefs.getState()
  const s = useStore.getState()
  switch (startup) {
    case 'today':
      openTodayNote()
      break
    case 'week':
      openPeriodicNote('week')
      break
    case 'note':
      if (startupTarget && s.notes[startupTarget] && !s.notes[startupTarget].trashed) s.openNote(startupTarget)
      break
    case 'workspace':
      if (useWorkspaces.getState().list.some((w) => w.name === startupTarget)) openWorkspace(startupTarget)
      break
  }
}
