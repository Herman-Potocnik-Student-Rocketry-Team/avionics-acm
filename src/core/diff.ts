// What changed between the published config and a draft: a line diff of the
// canonical text, and a short summary in words.

import type { Board } from './schema'
import { connectionIdsOf } from './system'

export interface DiffLine {
  type: 'same' | 'add' | 'del'
  text: string
}

/** Line diff by longest common subsequence. Config files are a few hundred lines at most. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n')
  const b = after === '' ? [] : after.replace(/\n$/, '').split('\n')
  const rows = a.length + 1
  const cols = b.length + 1
  const lcs = new Uint32Array(rows * cols)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * cols + j] =
        a[i] === b[j] ? (lcs[(i + 1) * cols + j + 1] ?? 0) + 1 : Math.max(lcs[(i + 1) * cols + j] ?? 0, lcs[i * cols + j + 1] ?? 0)
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] ?? '' })
      i++
      j++
    } else if ((lcs[(i + 1) * cols + j] ?? 0) >= (lcs[i * cols + j + 1] ?? 0)) {
      out.push({ type: 'del', text: a[i++] ?? '' })
    } else {
      out.push({ type: 'add', text: b[j++] ?? '' })
    }
  }
  while (i < a.length) out.push({ type: 'del', text: a[i++] ?? '' })
  while (j < b.length) out.push({ type: 'add', text: b[j++] ?? '' })
  return out
}

export type DiffHunkLine = DiffLine | { type: 'skip'; count: number }

/** Keep changed lines with `context` unchanged lines around them; fold the rest. */
export function foldDiff(lines: DiffLine[], context = 3): DiffHunkLine[] {
  const keep = new Array<boolean>(lines.length).fill(false)
  lines.forEach((line, index) => {
    if (line.type === 'same') return
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true
  })
  const out: DiffHunkLine[] = []
  let skipped = 0
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (skipped > 0) out.push({ type: 'skip', count: skipped })
      skipped = 0
      out.push(line)
    } else {
      skipped++
    }
  })
  if (skipped > 0 && out.length > 0) out.push({ type: 'skip', count: skipped })
  return out
}

function listChanges<T>(
  label: string,
  before: T[],
  after: T[],
  key: (item: T) => string,
  out: string[],
): void {
  const beforeByKey = new Map(before.map((item) => [key(item), item]))
  const afterByKey = new Map(after.map((item) => [key(item), item]))
  for (const [itemKey, item] of afterByKey) {
    const previous = beforeByKey.get(itemKey)
    if (!previous) out.push(`Added ${label} ${itemKey}`)
    else if (JSON.stringify(previous) !== JSON.stringify(item)) out.push(`Changed ${label} ${itemKey}`)
  }
  for (const itemKey of beforeByKey.keys()) {
    if (!afterByKey.has(itemKey)) out.push(`Removed ${label} ${itemKey}`)
  }
}

/** Changes in words. `before` is null for a board that is not published yet. */
export function summariseChanges(before: Board | null, after: Board): string[] {
  if (!before) {
    const drawn = after.architecture.boxes.length
    return [
      `New board ${after.id} (${after.name})`,
      `${after.buses.length} buses, ${after.devices.length} devices, ${after.pins.length} direct pins${drawn > 0 ? `, ${drawn} architecture boxes` : ''}`,
    ]
  }
  const out: string[] = []
  if (before.name !== after.name) out.push(`Renamed to "${after.name}"`)
  if (before.team !== after.team) out.push(`Team changed to "${after.team}"`)
  if (before.mcu?.ref !== after.mcu?.ref) {
    out.push(`MCU changed from ${before.mcu?.ref ?? 'none'} to ${after.mcu?.ref ?? 'none'}`)
  } else if (before.mcu?.pin_data !== after.mcu?.pin_data) {
    out.push(`Pin data tag changed to ${after.mcu?.pin_data ?? 'none'}`)
  }
  listChanges('bus', before.buses, after.buses, (bus) => bus.id, out)
  listChanges('device', before.devices, after.devices, (device) => device.id, out)
  listChanges('direct pin', before.pins, after.pins, (pin) => pin.pin, out)

  const joinedBefore = connectionIdsOf(before)
  const joinedAfter = connectionIdsOf(after)
  for (const id of joinedAfter) if (!joinedBefore.has(id)) out.push(`Joined connection ${id}`)
  for (const id of joinedBefore) if (!joinedAfter.has(id)) out.push(`Left connection ${id}`)
  const entriesBefore = new Map(before.connections.map((entry) => [entry.id, entry]))
  for (const entry of after.connections) {
    const previous = entriesBefore.get(entry.id)
    if (previous && JSON.stringify(previous) !== JSON.stringify(entry)) out.push(`Changed connection entry ${entry.id}`)
  }

  listChanges('architecture box', before.architecture.boxes, after.architecture.boxes, (box) => box.id, out)
  listChanges('architecture note', before.architecture.notes, after.architecture.notes, (note) => note.id, out)
  listChanges('architecture line', before.architecture.lines, after.architecture.lines, (line) => line.id, out)
  if (JSON.stringify(before.architecture.legend) !== JSON.stringify(after.architecture.legend)) out.push('Changed the architecture legend')
  if (JSON.stringify(before.architecture.frame) !== JSON.stringify(after.architecture.frame)) out.push('Moved the board on the architecture plane')
  return out
}
