// The published configs (built into the site from configs/) and local drafts.

import { BoardSchema, type Board } from '../core/schema'
import { hashText } from '../core/util'
import { parseBoardYaml } from '../core/yaml'

const files = import.meta.glob<string>('../../configs/*.yaml', { query: '?raw', import: 'default', eager: true })

export interface Published {
  text: string
  hash: string
  board: Board | null
  errors: string[]
}

/** Board id (file name without .yaml) to its published config. */
export function loadPublished(): Map<string, Published> {
  const out = new Map<string, Published>()
  for (const path of Object.keys(files).sort()) {
    const text = files[path] ?? ''
    const id = path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length)
    const parsed = parseBoardYaml(text)
    const errors = [...parsed.errors]
    if (parsed.board && parsed.board.id !== id) errors.push(`id is "${parsed.board.id}" but the file is named ${id}.yaml`)
    out.set(id, { text, hash: hashText(text), board: errors.length === 0 ? parsed.board : null, errors })
  }
  return out
}

export interface StoredDraft {
  board: Board
  /** Hash of the published file the draft was started from; null for a board that is not published. */
  baseHash: string | null
}

const PREFIX = 'acm.draft.'

export function loadDrafts(): Map<string, StoredDraft> {
  const out = new Map<string, StoredDraft>()
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(PREFIX)) continue
      const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as { board?: unknown; baseHash?: unknown } | null
      const board = BoardSchema.safeParse(stored?.board)
      if (!board.success || board.data.id !== key.slice(PREFIX.length)) continue
      out.set(board.data.id, { board: board.data, baseHash: typeof stored?.baseHash === 'string' ? stored.baseHash : null })
    }
  } catch {
    // No storage (private mode, blocked): drafts simply do not persist.
  }
  return out
}

export function saveDraft(id: string, draft: StoredDraft | null): void {
  try {
    if (draft) localStorage.setItem(PREFIX + id, JSON.stringify(draft))
    else localStorage.removeItem(PREFIX + id)
  } catch {
    // See loadDrafts.
  }
}
