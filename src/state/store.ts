import { create } from 'zustand'
import { emptyHistory, record, redo as redoStep, undo as undoStep, type History, type Step } from '../core/history'
import { loadDrafts, loadPublished, saveDraft, type Published } from '../data/configs'
import { loadMcu } from '../data/pinData'
import { indexMcu, type McuIndex } from '../core/resolve'
import { emptyBoard, type Board } from '../core/schema'
import { stringifyBoard } from '../core/yaml'
import { typingKey } from './typing'

export type Selection =
  | { type: 'pin'; pin: string }
  | { type: 'bus'; busId: string }
  | { type: 'device'; deviceId: string }
  /** An entry under the board's `connections`: an end that uses no MCU pin. */
  | { type: 'connection'; connectionId: string }
  | null

/** What is selected on a board's diagram, each list in the order it was selected. Auto-connect starts from the first box. */
export interface ArchSelection {
  /** Boxes and notes. */
  items: string[]
  lines: string[]
}

export const NO_ARCH_SELECTION: ArchSelection = { items: [], lines: [] }

/** A box, note or line to select and bring into view when its board's diagram is shown. */
export interface ArchFocus {
  boardId: string
  itemId?: string
  lineId?: string
}

/** What the next click on a chip pin will be assigned to. */
export type PickTarget =
  | { type: 'bus-role'; busId: string; role: string }
  | { type: 'device-pin'; deviceId: string; index: number }

export type McuState =
  | { status: 'loading' }
  | { status: 'ready'; index: McuIndex }
  | { status: 'error'; message: string }

export interface BoardEntry {
  id: string
  /** Null for a board created here that is not in the repository yet. */
  published: Published | null
  draft: Board | null
  /** Hash of the published file the draft was started from. Kept across edits so staleness is not forgotten. */
  draftBase: string | null
  /** True when the published file changed after the draft was started. */
  stale: boolean
}

/** What the last undo or redo touched, for telling the user about changes on boards that are not on screen. */
export interface HistoryNote {
  action: 'undo' | 'redo'
  boards: string[]
  /** Grows with every undo and redo, so two notes with the same content are still told apart. */
  serial: number
}

interface State {
  boards: Record<string, BoardEntry>
  order: string[]
  mcus: Record<string, McuState>
  selection: Record<string, Selection>
  /** Selection on each board's diagram. Not part of the undo history: it is only where the user is looking. */
  archSelection: Record<string, ArchSelection>
  archFocus: ArchFocus | null
  picking: PickTarget | null
  canUndo: boolean
  canRedo: boolean
  historyNote: HistoryNote | null

  /** Change a board. The first edit starts a draft; an edit that restores the published state drops it. */
  edit: (boardId: string, recipe: (board: Board) => void) => void
  discardDraft: (boardId: string) => void
  createBoard: (id: string, name: string, team: string) => void
  select: (boardId: string, selection: Selection) => void
  selectArch: (boardId: string, selection: ArchSelection) => void
  setArchFocus: (focus: ArchFocus | null) => void
  setPicking: (target: PickTarget | null) => void
  ensureMcu: (ref: string) => void
  /** Take back the last step, on every board it touched. */
  undo: () => void
  redo: () => void
}

// ---- Undo history. In memory only: a reload keeps the drafts and forgets the steps. ----

/** A board as a step found or left it. Null when the board did not exist. */
type BoardSnap = BoardEntry | null

/** What is restored along with the boards: where the user was, and the tab order. */
interface HistoryMeta {
  selection: Record<string, Selection>
  order: string[]
}

function sameEntry(a: BoardSnap, b: BoardSnap): boolean {
  if (a === null || b === null) return a === b
  if (a.draftBase !== b.draftBase || a.stale !== b.stale) return false
  if (a.draft === null || b.draft === null) return a.draft === b.draft
  return a.draft === b.draft || stringifyBoard(a.draft) === stringifyBoard(b.draft)
}

/** Whether what was selected is still there to be selected. */
function selectable(board: Board | null, selection: Selection): boolean {
  if (selection === null) return true
  if (!board) return false
  if (selection.type === 'bus') return board.buses.some((bus) => bus.id === selection.busId)
  if (selection.type === 'device') return board.devices.some((device) => device.id === selection.deviceId)
  if (selection.type === 'connection') return board.connections.some((entry) => entry.id === selection.connectionId)
  return true
}

function initialBoards(): Pick<State, 'boards' | 'order'> {
  const published = loadPublished()
  const drafts = loadDrafts()
  const boards: Record<string, BoardEntry> = {}
  for (const [id, entry] of published) {
    let draft = drafts.get(id)
    // A draft that matches the published file has been merged: nothing left to keep.
    if (draft && stringifyBoard(draft.board) === entry.text) {
      saveDraft(id, null)
      draft = undefined
    }
    boards[id] = {
      id,
      published: entry,
      draft: draft?.board ?? null,
      draftBase: draft ? draft.baseHash : null,
      stale: !!draft && draft.baseHash !== entry.hash,
    }
  }
  for (const [id, draft] of drafts) {
    if (!boards[id]) boards[id] = { id, published: null, draft: draft.board, draftBase: null, stale: false }
  }
  return { boards, order: Object.keys(boards).sort((a, b) => Number(!boards[a]?.published) - Number(!boards[b]?.published) || a.localeCompare(b)) }
}

export function currentBoard(entry: BoardEntry | undefined): Board | null {
  return entry?.draft ?? entry?.published?.board ?? null
}

export const useStore = create<State>((set, get) => {
  let history: History<BoardSnap, HistoryMeta> = emptyHistory()
  let noteSerial = 0
  /** The step being collected: every change made in one click or key press is one step. */
  let open: { before: Map<string, BoardSnap>; meta: HistoryMeta; mergeKey: number | null } | null = null

  const closeStep = () => {
    const pending = open
    open = null
    if (!pending) return
    const state = get()
    const changes: Step<BoardSnap, HistoryMeta>['changes'] = {}
    for (const [id, before] of pending.before) changes[id] = { before, after: state.boards[id] ?? null }
    history = record(history, { changes, mergeKey: pending.mergeKey, meta: { before: pending.meta, after: { selection: state.selection, order: state.order } } }, sameEntry)
    set({ canUndo: history.past.length > 0, canRedo: history.future.length > 0 })
  }

  /** Call before changing a board. Actions that change several boards, or one board several times, need nothing more. */
  const willChange = (boardId: string) => {
    if (!open) {
      const state = get()
      open = { before: new Map(), meta: { selection: state.selection, order: state.order }, mergeKey: typingKey() }
      queueMicrotask(closeStep)
    }
    if (!open.before.has(boardId)) open.before.set(boardId, get().boards[boardId] ?? null)
  }

  /** Put the boards of a step back to how they were before it, or after it. */
  const restore = (step: Step<BoardSnap, HistoryMeta>, side: 'before' | 'after', action: 'undo' | 'redo') => {
    const state = get()
    const boards = { ...state.boards }
    const selection = { ...state.selection }
    for (const [id, change] of Object.entries(step.changes)) {
      const entry = change[side]
      if (entry) boards[id] = entry
      else delete boards[id]
      saveDraft(id, entry?.draft ? { board: entry.draft, baseHash: entry.draftBase } : null)
      const wanted = step.meta[side].selection[id] ?? null
      selection[id] = selectable(currentBoard(entry ?? undefined), wanted) ? wanted : null
    }
    const order = step.meta[side].order.filter((id) => boards[id])
    for (const id of Object.keys(boards)) if (!order.includes(id)) order.push(id)
    set({
      boards,
      selection,
      order,
      picking: null,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      historyNote: { action, boards: Object.keys(step.changes), serial: ++noteSerial },
    })
  }

  return {
    ...initialBoards(),
    mcus: {},
    selection: {},
    archSelection: {},
    archFocus: null,
    picking: null,
    canUndo: false,
    canRedo: false,
    historyNote: null,

    undo: () => {
      closeStep()
      const result = undoStep(history)
      if (!result) return
      history = result.history
      restore(result.step, 'before', 'undo')
    },

    redo: () => {
      closeStep()
      const result = redoStep(history)
      if (!result) return
      history = result.history
      restore(result.step, 'after', 'redo')
    },

    edit: (boardId, recipe) => {
      const entry = get().boards[boardId]
      const base = currentBoard(entry)
      if (!entry || !base) return
      willChange(boardId)
      const next = structuredClone(base)
      recipe(next)
      const unchanged = entry.published !== null && stringifyBoard(next) === entry.published.text
      const draft = unchanged ? null : next
      // A draft keeps the base it was started from; only a fresh draft takes the current published file as its base.
      const draftBase = draft ? (entry.draft ? entry.draftBase : (entry.published?.hash ?? null)) : null
      saveDraft(boardId, draft ? { board: draft, baseHash: draftBase } : null)
      set((state) => ({ boards: { ...state.boards, [boardId]: { ...entry, draft, draftBase, stale: draft ? entry.stale : false } } }))
    },

    discardDraft: (boardId) => {
      const entry = get().boards[boardId]
      if (!entry) return
      willChange(boardId)
      saveDraft(boardId, null)
      set((state) => {
        if (entry.published) {
          return {
            boards: { ...state.boards, [boardId]: { ...entry, draft: null, draftBase: null, stale: false } },
            selection: { ...state.selection, [boardId]: null },
            picking: null,
          }
        }
        const boards = { ...state.boards }
        delete boards[boardId]
        return { boards, order: state.order.filter((id) => id !== boardId), picking: null }
      })
    },

    createBoard: (id, name, team) => {
      if (get().boards[id]) return
      willChange(id)
      const draft = emptyBoard(id, name, team)
      saveDraft(id, { board: draft, baseHash: null })
      set((state) => ({
        boards: { ...state.boards, [id]: { id, published: null, draft, draftBase: null, stale: false } },
        order: [...state.order, id],
      }))
    },

    select: (boardId, selection) => set((state) => ({ selection: { ...state.selection, [boardId]: selection }, picking: null })),

    selectArch: (boardId, selection) => set((state) => ({ archSelection: { ...state.archSelection, [boardId]: selection } })),

    setArchFocus: (focus) => set({ archFocus: focus }),

    setPicking: (target) => set({ picking: target }),

    ensureMcu: (ref) => {
      if (get().mcus[ref]) return
      set((state) => ({ mcus: { ...state.mcus, [ref]: { status: 'loading' } } }))
      loadMcu(ref).then(
        (def) => set((state) => ({ mcus: { ...state.mcus, [ref]: { status: 'ready', index: indexMcu(def) } } })),
        (error: unknown) =>
          set((state) => ({
            mcus: { ...state.mcus, [ref]: { status: 'error', message: error instanceof Error ? error.message : String(error) } },
          })),
      )
    },
  }
})
