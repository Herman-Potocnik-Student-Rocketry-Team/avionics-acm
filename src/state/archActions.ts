// Edits to a board's architecture diagram. Each one runs an operation of
// core/architecture.ts through the store, so it lands in the board's draft and in
// the undo history like every other edit.

import {
  addBox,
  addLine,
  addNote,
  ancestorsOf,
  cells,
  findBox,
  findItem,
  hasRoomFor,
  hubLines,
  moveItems,
  dropTarget,
  itemsOf,
  placeItems,
  removeItems,
  renameItem,
  reparent,
  resizeItem,
  topLevel,
  type NewBox,
  type NewLine,
} from '../core/architecture'
import type { ArchBox, ArchLine, ArchNote, Architecture } from '../core/schema'
import { slugify, uniqueId } from '../core/util'
import { currentBoard, NO_ARCH_SELECTION, useStore, type ArchSelection } from './store'

function architectureOf(boardId: string): Architecture | null {
  return currentBoard(useStore.getState().boards[boardId])?.architecture ?? null
}

/** Run an edit on the board's diagram. */
export function editArchitecture(boardId: string, recipe: (architecture: Architecture) => void): void {
  useStore.getState().edit(boardId, (board) => recipe(board.architecture))
}

/**
 * Run an edit only when it changes something. A drag that ends where it began, or a
 * key that moves nothing, then leaves no draft and no undo step behind.
 */
function editIfChanged(boardId: string, recipe: (architecture: Architecture) => void): boolean {
  const before = architectureOf(boardId)
  if (!before) return false
  const trial = structuredClone(before)
  recipe(trial)
  if (JSON.stringify(trial) === JSON.stringify(before)) return false
  editArchitecture(boardId, recipe)
  return true
}

export function archSelection(boardId: string): ArchSelection {
  return useStore.getState().archSelection[boardId] ?? NO_ARCH_SELECTION
}

export function selectArch(boardId: string, selection: Partial<ArchSelection>): void {
  useStore.getState().selectArch(boardId, { items: selection.items ?? [], lines: selection.lines ?? [] })
}

/**
 * Place a new box and select it. One placed on a box that has room for it goes inside, as if it had been
 * dropped there. On a box without that room it stays on top: pressing + Box twice gives two boxes, not one in the other.
 */
export function addBoxAt(boardId: string, init: NewBox): string | null {
  let id: string | null = null
  editArchitecture(boardId, (architecture) => {
    id = addBox(architecture, init)
    const under = dropTarget(architecture, id)
    const size = findBox(architecture, id)?.size
    // The box under it may be one without room (the box placed just before, in the same spot): then the nearest box around that one which has room.
    const target = under !== null && size ? [under, ...ancestorsOf(architecture, under)].find((holder) => hasRoomFor(architecture, holder, size)) : undefined
    if (target !== undefined) reparent(architecture, id, target)
  })
  if (id !== null) selectArch(boardId, { items: [id] })
  return id
}

export function addNoteAt(boardId: string, at: [number, number], parent: string | null = null): string | null {
  let id: string | null = null
  editArchitecture(boardId, (architecture) => {
    id = addNote(architecture, { at, parent })
  })
  if (id !== null) selectArch(boardId, { items: [id] })
  return id
}

/** The end of a drag. Positions are relative to each item's parent, in cells. */
export function dropItems(boardId: string, moves: { id: string; at: [number, number] }[]): void {
  editIfChanged(boardId, (architecture) => placeItems(architecture, moves))
}

export function resizeItemTo(boardId: string, id: string, at: [number, number], size: [number, number]): void {
  editIfChanged(boardId, (architecture) => resizeItem(architecture, id, at, size))
}

/** Move what is selected by whole cells. What is inside a selected box moves with it. */
export function nudgeSelection(boardId: string, dx: number, dy: number): void {
  const { items } = archSelection(boardId)
  editIfChanged(boardId, (architecture) =>
    moveItems(
      architecture,
      topLevel(architecture, items).flatMap((id) => {
        const item = findItem(architecture, id)
        return item ? [{ id, at: [item.at[0] + dx, item.at[1] + dy] as [number, number] }] : []
      }),
    ),
  )
}

/** Draw a line and select it. Null when the two ends cannot be joined. */
export function connectBoxes(boardId: string, init: NewLine): string | null {
  const architecture = architectureOf(boardId)
  if (!architecture || init.from === init.to || !findBox(architecture, init.from) || !findBox(architecture, init.to)) return null
  let id: string | null = null
  editArchitecture(boardId, (target) => {
    id = addLine(target, init)
  })
  if (id !== null) selectArch(boardId, { lines: [id] })
  return id
}

/** Auto-connect: the first box to each of the others. The new lines end up selected, ready to be labelled. */
export function connectSelection(boardId: string): string[] {
  const architecture = architectureOf(boardId)
  if (!architecture) return []
  const boxes = archSelection(boardId).items.filter((id) => findBox(architecture, id))
  if (boxes.length < 2) return []
  let made: string[] = []
  editArchitecture(boardId, (target) => {
    made = hubLines(target, boxes)
  })
  if (made.length > 0) selectArch(boardId, { lines: made })
  return made
}

export function removeSelection(boardId: string): void {
  const { items, lines } = archSelection(boardId)
  if (items.length === 0 && lines.length === 0) return
  editIfChanged(boardId, (architecture) => removeItems(architecture, items, lines))
  selectArch(boardId, {})
}

export function updateBox(boardId: string, id: string, recipe: (box: ArchBox) => void): void {
  editArchitecture(boardId, (architecture) => {
    const box = findBox(architecture, id)
    if (box) recipe(box)
  })
}

export function updateNote(boardId: string, id: string, recipe: (note: ArchNote) => void): void {
  editArchitecture(boardId, (architecture) => {
    const note = architecture.notes.find((candidate) => candidate.id === id)
    if (note) recipe(note)
  })
}

export function updateLines(boardId: string, ids: string[], recipe: (line: ArchLine) => void): void {
  const wanted = new Set(ids)
  editArchitecture(boardId, (architecture) => {
    for (const line of architecture.lines) if (wanted.has(line.id)) recipe(line)
  })
}

/** True while an id is still the one the app made from the name, so it may follow the name. */
function isAutoId(id: string, previousName: string): boolean {
  const fromName = slugify(previousName, 'box')
  return id === fromName || new RegExp(`^${fromName}_\\d+$`).test(id)
}

/** Rename a box. Its id follows the name until someone sets the id by hand. */
export function setBoxName(boardId: string, id: string, name: string): void {
  if (name === '') return
  let nextId = id
  editArchitecture(boardId, (architecture) => {
    const box = findBox(architecture, id)
    if (!box) return
    if (isAutoId(box.id, box.name)) {
      const wanted = uniqueId(slugify(name, 'box'), itemsOf(architecture).filter((other) => other !== box).map((other) => other.id))
      if (renameItem(architecture, id, wanted)) nextId = wanted
    }
    box.name = name
  })
  if (nextId !== id) {
    const selection = archSelection(boardId)
    selectArch(boardId, { items: selection.items.map((item) => (item === id ? nextId : item)), lines: selection.lines })
  }
}

/** Give a box or note a new id. The selection follows. False when the id is unusable. */
export function renameArchItem(boardId: string, id: string, nextId: string): boolean {
  const architecture = architectureOf(boardId)
  if (!architecture) return false
  if (nextId === id) return true
  if (!renameItem(structuredClone(architecture), id, nextId)) return false
  editArchitecture(boardId, (target) => void renameItem(target, id, nextId))
  const selection = archSelection(boardId)
  selectArch(boardId, { items: selection.items.map((item) => (item === id ? nextId : item)), lines: selection.lines })
  return true
}

/** Give a line a new id. False when the id is unusable. */
export function renameArchLine(boardId: string, id: string, nextId: string): boolean {
  const architecture = architectureOf(boardId)
  if (!architecture) return false
  if (nextId === id) return true
  if (!/^[a-z][a-z0-9_]*$/.test(nextId) || nextId.length > 40 || architecture.lines.some((line) => line.id === nextId)) return false
  updateLines(boardId, [id], (line) => void (line.id = nextId))
  const selection = archSelection(boardId)
  selectArch(boardId, { items: selection.items, lines: selection.lines.map((line) => (line === id ? nextId : line)) })
  return true
}

/** Where the board's frame sits on the combined plane, in cells. */
export function setFrame(boardId: string, at: [number, number]): void {
  editIfChanged(boardId, (architecture) => void (architecture.frame = [cells(at[0]), cells(at[1])]))
}
