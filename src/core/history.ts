// Undo and redo over snapshots. This module knows nothing about boards: a step is a set
// of keyed before/after values, plus whatever the caller wants restored along with them.

export interface Change<T> {
  before: T
  after: T
}

export interface Step<T, M> {
  /** One entry for each thing the step changed, by its id. */
  changes: Record<string, Change<T>>
  /**
   * Steps that follow each other with the same key are one step: text typed into one
   * field arrives as one edit per key press. Null for a step that stands on its own.
   */
  mergeKey: number | null
  /** State that travels with the step, as it was before and after: selection, tab order. */
  meta: Change<M>
}

export interface History<T, M> {
  /** Steps that can be undone, oldest first. */
  past: Step<T, M>[]
  /** Steps that were undone and can be redone, next one last. */
  future: Step<T, M>[]
}

export const HISTORY_LIMIT = 100

export function emptyHistory<T, M>(): History<T, M> {
  return { past: [], future: [] }
}

function realChanges<T>(changes: Record<string, Change<T>>, equal: (a: T, b: T) => boolean): Record<string, Change<T>> {
  return Object.fromEntries(Object.entries(changes).filter(([, change]) => !equal(change.before, change.after)))
}

function isEmpty(changes: Record<string, unknown>): boolean {
  return Object.keys(changes).length === 0
}

/** `newer` after `older`, as one step. */
function join<T, M>(older: Step<T, M>, newer: Step<T, M>, equal: (a: T, b: T) => boolean): Step<T, M> {
  const changes: Record<string, Change<T>> = {}
  for (const id of new Set([...Object.keys(older.changes), ...Object.keys(newer.changes)])) {
    const first = older.changes[id] ?? newer.changes[id]
    const last = newer.changes[id] ?? older.changes[id]
    if (first && last) changes[id] = { before: first.before, after: last.after }
  }
  return { changes: realChanges(changes, equal), mergeKey: newer.mergeKey, meta: { before: older.meta.before, after: newer.meta.after } }
}

/**
 * Add a step that has just happened. Anything that could be redone is forgotten.
 *
 * - A step that changed nothing is not recorded.
 * - A step with the merge key of the step before it joins that step.
 * - A step that puts back exactly what a typing step changed cancels it: a name deleted
 *   in a field and then restored by the field leaves no trace.
 */
export function record<T, M>(history: History<T, M>, step: Step<T, M>, equal: (a: T, b: T) => boolean, limit = HISTORY_LIMIT): History<T, M> {
  const next: Step<T, M> = { ...step, changes: realChanges(step.changes, equal) }
  if (isEmpty(next.changes)) return history

  const top = history.past.at(-1)
  if (top && top.mergeKey !== null) {
    const joined = join(top, next, equal)
    const sameKey = top.mergeKey === next.mergeKey
    if (isEmpty(joined.changes)) return { past: history.past.slice(0, -1), future: [] }
    if (sameKey) return { past: [...history.past.slice(0, -1), joined], future: [] }
  }
  return { past: [...history.past, next].slice(-limit), future: [] }
}

/** The step to take back, and the history without it. Null when there is nothing to undo. */
export function undo<T, M>(history: History<T, M>): { history: History<T, M>; step: Step<T, M> } | null {
  const step = history.past.at(-1)
  if (!step) return null
  return { history: { past: history.past.slice(0, -1), future: [...history.future, step] }, step }
}

/** The step to apply again, and the history with it back in place. Null when there is nothing to redo. */
export function redo<T, M>(history: History<T, M>): { history: History<T, M>; step: Step<T, M> } | null {
  const step = history.future.at(-1)
  if (!step) return null
  return { history: { past: [...history.past, step], future: history.future.slice(0, -1) }, step }
}
