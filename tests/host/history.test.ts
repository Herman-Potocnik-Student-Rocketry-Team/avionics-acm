import { describe, expect, it } from 'vitest'
import { emptyHistory, record, redo, undo, type History, type Step } from '../../src/core/history'

type H = History<string, string>
const same = (a: string, b: string) => a === b

/** A step on one or more things, written as { id: [before, after] }. */
function step(changes: Record<string, [string, string]>, mergeKey: number | null = null, meta: [string, string] = ['', '']): Step<string, string> {
  return {
    changes: Object.fromEntries(Object.entries(changes).map(([id, [before, after]]) => [id, { before, after }])),
    mergeKey,
    meta: { before: meta[0], after: meta[1] },
  }
}

const add = (history: H, ...steps: Step<string, string>[]) => steps.reduce((current, next) => record(current, next, same), history)

describe('undo history', () => {
  it('undoes and redoes in order', () => {
    let history = add(emptyHistory(), step({ fc: ['a', 'b'] }), step({ fc: ['b', 'c'] }))
    const first = undo(history)!
    expect(first.step.changes.fc).toEqual({ before: 'b', after: 'c' })
    history = first.history
    const second = undo(history)!
    expect(second.step.changes.fc).toEqual({ before: 'a', after: 'b' })
    history = second.history
    expect(undo(history)).toBeNull()

    const again = redo(history)!
    expect(again.step.changes.fc).toEqual({ before: 'a', after: 'b' })
    expect(redo(redo(again.history)!.history)).toBeNull()
  })

  it('forgets what could be redone once something new happens', () => {
    let history = add(emptyHistory(), step({ fc: ['a', 'b'] }), step({ fc: ['b', 'c'] }))
    history = undo(history)!.history
    expect(history.future).toHaveLength(1)
    history = add(history, step({ fc: ['b', 'x'] }))
    expect(history.future).toHaveLength(0)
    expect(redo(history)).toBeNull()
    expect(history.past.map((entry) => entry.changes.fc?.after)).toEqual(['b', 'x'])
  })

  it('does not record a step that changed nothing', () => {
    const history = add(emptyHistory(), step({ fc: ['a', 'a'] }))
    expect(history.past).toHaveLength(0)
  })

  it('keeps only the things a step really changed', () => {
    const history = add(emptyHistory(), step({ fc: ['a', 'b'], rfc: ['x', 'x'] }))
    expect(Object.keys(history.past[0]!.changes)).toEqual(['fc'])
  })

  it('keeps a step on several things as one step', () => {
    const history = add(emptyHistory(), step({ fc: ['a', 'b'], rfc: ['x', 'y'], psu: ['p', 'q'] }))
    expect(history.past).toHaveLength(1)
    expect(Object.keys(undo(history)!.step.changes).sort()).toEqual(['fc', 'psu', 'rfc'])
  })

  it('joins typing in one field into one step', () => {
    const history = add(emptyHistory(), step({ fc: ['', 'T'] }, 7, ['sel0', 'sel1']), step({ fc: ['T', 'TM'] }, 7, ['sel1', 'sel2']), step({ fc: ['TM', 'TMP'] }, 7, ['sel2', 'sel3']))
    expect(history.past).toHaveLength(1)
    expect(history.past[0]!.changes.fc).toEqual({ before: '', after: 'TMP' })
    expect(history.past[0]!.meta).toEqual({ before: 'sel0', after: 'sel3' })
  })

  it('does not join typing in another field, or a step that is not typing', () => {
    expect(add(emptyHistory(), step({ fc: ['', 'a'] }, 7), step({ fc: ['a', 'ab'] }, 8)).past).toHaveLength(2)
    expect(add(emptyHistory(), step({ fc: ['', 'a'] }, 7), step({ fc: ['a', 'ab'] })).past).toHaveLength(2)
    expect(add(emptyHistory(), step({ fc: ['', 'a'] }), step({ fc: ['a', 'ab'] })).past).toHaveLength(2)
  })

  it('drops typing that ends where it started', () => {
    const history = add(emptyHistory(), step({ fc: ['PIN4', 'PIN'] }, 7), step({ fc: ['PIN', 'PIN4'] }, 7))
    expect(history.past).toHaveLength(0)
  })

  it('lets a field put back what typing changed without leaving a trace', () => {
    // Deleting a name key by key is typing; the field restoring it on blur is not.
    const history = add(emptyHistory(), step({ fc: ['x', 'y'] }), step({ fc: ['PIN4', 'P'] }, 7), step({ fc: ['P', 'PIN4'] }))
    expect(history.past).toHaveLength(1)
    expect(history.past[0]!.changes.fc).toEqual({ before: 'x', after: 'y' })
  })

  it('keeps both steps when a plain change is reversed by hand', () => {
    const history = add(emptyHistory(), step({ fc: ['spi', 'i2c'] }), step({ fc: ['i2c', 'spi'] }))
    expect(history.past).toHaveLength(2)
  })

  it('keeps the newest steps when the limit is reached', () => {
    let history: H = emptyHistory()
    for (let i = 0; i < 5; i++) history = record(history, step({ fc: [String(i), String(i + 1)] }), same, 3)
    expect(history.past.map((entry) => entry.changes.fc?.after)).toEqual(['3', '4', '5'])
  })
})
