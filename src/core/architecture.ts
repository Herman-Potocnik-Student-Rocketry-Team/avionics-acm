// The board's block diagram: lookups, edits, the geometry of its lines, and its
// checks. Plain functions over the config. Positions and sizes are whole grid
// cells; nothing here knows about pixels or React.
//
// The diagram is free-form. As everywhere in this tool, the checks only ask
// whether the file is consistent, never whether the design is a good one.

import type { ArchBox, ArchLine, ArchNote, Architecture, Board, Side } from './schema'
import { connectionIdsOf } from './system'
import { slugify, uniqueId } from './util'
import type { Issue } from './validate'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Anything that has a place on the grid: a box or a note. */
export type Item = ArchBox | ArchNote

export const DEFAULT_BOX_SIZE: [number, number] = [8, 4]
export const DEFAULT_NOTE_SIZE: [number, number] = [10, 3]

export function isEmptyArchitecture(architecture: Architecture): boolean {
  return (
    architecture.frame === null &&
    architecture.legend.length === 0 &&
    architecture.boxes.length === 0 &&
    architecture.notes.length === 0 &&
    architecture.lines.length === 0
  )
}

// ---- Lookups ----

export function itemsOf(architecture: Architecture): Item[] {
  return [...architecture.boxes, ...architecture.notes]
}

export function findBox(architecture: Architecture, id: string): ArchBox | undefined {
  return architecture.boxes.find((box) => box.id === id)
}

export function findItem(architecture: Architecture, id: string): Item | undefined {
  return findBox(architecture, id) ?? architecture.notes.find((note) => note.id === id)
}

export function isBox(item: Item): item is ArchBox {
  return 'name' in item
}

/** Ids of the boxes an item sits inside, nearest first. Stops at a parent that does not exist and at a loop. */
export function ancestorsOf(architecture: Architecture, id: string): string[] {
  const out: string[] = []
  const seen = new Set([id])
  let parent = findItem(architecture, id)?.parent ?? null
  while (parent !== null && !seen.has(parent)) {
    const box = findBox(architecture, parent)
    if (!box) break
    out.push(parent)
    seen.add(parent)
    parent = box.parent
  }
  return out
}

/** Everything inside a box, at any depth. */
export function descendantsOf(architecture: Architecture, id: string): Set<string> {
  const items = itemsOf(architecture)
  const out = new Set<string>()
  const queue = [id]
  for (let head = queue.shift(); head !== undefined; head = queue.shift()) {
    for (const item of items) {
      if (item.parent !== head || item.id === id || out.has(item.id)) continue
      out.add(item.id)
      queue.push(item.id)
    }
  }
  return out
}

/** Where an item is on the board's diagram, with the positions of the boxes around it added up. */
export function absoluteRect(architecture: Architecture, id: string): Rect | null {
  const item = findItem(architecture, id)
  if (!item) return null
  let x = item.at[0]
  let y = item.at[1]
  for (const ancestorId of ancestorsOf(architecture, id)) {
    const ancestor = findBox(architecture, ancestorId)
    if (!ancestor) break
    x += ancestor.at[0]
    y += ancestor.at[1]
  }
  return { x, y, w: item.size[0], h: item.size[1] }
}

/** True for a box marked off-board and for everything inside one. */
export function isOffboard(architecture: Architecture, id: string): boolean {
  return [id, ...ancestorsOf(architecture, id)].some((candidate) => findBox(architecture, candidate)?.offboard === true)
}

/** Boxes and notes that belong to the board itself: everything but off-board boxes and what is inside them. */
export function onboardIds(architecture: Architecture): Set<string> {
  return new Set(
    itemsOf(architecture)
      .filter((item) => !isOffboard(architecture, item.id))
      .map((item) => item.id),
  )
}

export function unionRect(rects: Rect[]): Rect | null {
  const first = rects[0]
  if (!first) return null
  let x1 = first.x
  let y1 = first.y
  let x2 = first.x + first.w
  let y2 = first.y + first.h
  for (const rect of rects) {
    x1 = Math.min(x1, rect.x)
    y1 = Math.min(y1, rect.y)
    x2 = Math.max(x2, rect.x + rect.w)
    y2 = Math.max(y2, rect.y + rect.h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

/** The area the given items cover. Null when there are none. */
export function contentBounds(architecture: Architecture, only?: ReadonlySet<string>): Rect | null {
  return unionRect(
    itemsOf(architecture)
      .filter((item) => !only || only.has(item.id))
      .flatMap((item) => absoluteRect(architecture, item.id) ?? []),
  )
}

/** Size of the legend block, in cells. Null when the legend is empty. */
export function legendSize(architecture: Architecture): [number, number] | null {
  if (architecture.legend.length === 0) return null
  const longest = Math.max(...architecture.legend.map((entry) => entry.label.length))
  return [Math.min(18, Math.max(6, Math.ceil(longest * 0.35) + 2)), architecture.legend.length + 1]
}

/** Where the legend block goes: under the lower left corner of what is drawn. */
export function legendRect(architecture: Architecture, only?: ReadonlySet<string>): Rect | null {
  const size = legendSize(architecture)
  if (!size) return null
  const bounds = contentBounds(architecture, only)
  return { x: bounds?.x ?? 0, y: bounds ? bounds.y + bounds.h + 1 : 0, w: size[0], h: size[1] }
}

// ---- Edits. They change the architecture they are given, like the recipes of the store. ----

/** A whole number of cells. Never minus zero: that would be written to the file as `-0`, and read as a change. */
export function cells(value: number): number {
  return Math.round(value) + 0
}

/** A box can take another one in when it is a cell larger all round: one of its own size lies on top of it, not in it. */
export function hasRoomFor(architecture: Architecture, holderId: string, size: [number, number]): boolean {
  const area = absoluteRect(architecture, holderId)
  return !!area && area.w >= size[0] + 2 && area.h >= size[1] + 2
}

function takenIds(architecture: Architecture): string[] {
  return itemsOf(architecture).map((item) => item.id)
}

/** Turn a position on the diagram into one relative to a parent box. */
function relativeTo(architecture: Architecture, parent: string | null, x: number, y: number): [number, number] {
  const origin = parent === null ? null : absoluteRect(architecture, parent)
  return [cells(x - (origin?.x ?? 0)), cells(y - (origin?.y ?? 0))]
}

export interface NewBox {
  name: string
  /** Position on the diagram, not relative to the parent. */
  at: [number, number]
  size?: [number, number]
  parent?: string | null
  offboard?: boolean
  board?: string | null
}

export function addBox(architecture: Architecture, init: NewBox): string {
  const parent = init.parent && findBox(architecture, init.parent) ? init.parent : null
  const id = uniqueId(slugify(init.name, 'box'), takenIds(architecture))
  architecture.boxes.push({
    id,
    name: init.name,
    part: '',
    purpose: '',
    components: [],
    owner: '',
    links: [],
    notes: '',
    parent,
    at: relativeTo(architecture, parent, init.at[0], init.at[1]),
    size: init.size ?? [...DEFAULT_BOX_SIZE],
    color: null,
    border: init.offboard ? 'dashed' : 'solid',
    ref: null,
    offboard: init.offboard ?? false,
    board: init.board ?? null,
  })
  return id
}

export function addNote(architecture: Architecture, init: { at: [number, number]; size?: [number, number]; parent?: string | null; text?: string }): string {
  const parent = init.parent && findBox(architecture, init.parent) ? init.parent : null
  const id = uniqueId('note', takenIds(architecture))
  architecture.notes.push({
    id,
    text: init.text ?? '',
    parent,
    at: relativeTo(architecture, parent, init.at[0], init.at[1]),
    size: init.size ?? [...DEFAULT_NOTE_SIZE],
  })
  return id
}

/** Put items at new positions. The positions are as stored: relative to each item's parent. */
export function moveItems(architecture: Architecture, moves: { id: string; at: [number, number] }[]): void {
  for (const move of moves) {
    const item = findItem(architecture, move.id)
    if (item) item.at = [cells(move.at[0]), cells(move.at[1])]
  }
}

/**
 * Give an item a new place and size, rounded to whole cells. Resizing from the top or
 * the left moves its corner; what is inside stays where it is on the diagram.
 */
export function resizeItem(architecture: Architecture, id: string, at: [number, number], size: [number, number]): void {
  const item = findItem(architecture, id)
  if (!item) return
  const next: [number, number] = [cells(at[0]), cells(at[1])]
  const dx = next[0] - item.at[0]
  const dy = next[1] - item.at[1]
  item.at = next
  item.size = [Math.max(1, cells(size[0])), Math.max(1, cells(size[1]))]
  if (dx === 0 && dy === 0) return
  for (const child of itemsOf(architecture)) {
    if (child.parent === id) child.at = [child.at[0] - dx, child.at[1] - dy]
  }
}

/**
 * Move an item into a box, or out of every box with null. It stays where it is on the
 * diagram. Returns false when that cannot be: into itself, into something inside it,
 * or into something that is not a box.
 */
export function reparent(architecture: Architecture, id: string, parentId: string | null): boolean {
  const item = findItem(architecture, id)
  if (!item) return false
  if (parentId !== null && (parentId === id || !findBox(architecture, parentId) || descendantsOf(architecture, id).has(parentId))) return false
  if (item.parent === parentId) return true
  const rect = absoluteRect(architecture, id)
  if (!rect) return false
  item.at = relativeTo(architecture, parentId, rect.x, rect.y)
  item.parent = parentId
  return true
}

/**
 * The box an item would sit inside where it now lies: the innermost box that holds its
 * centre and is at least as wide and as high as the item. Null when it lies on no such
 * box. Used when a drag ends, to nest and un-nest. The item itself, what is inside it
 * and everything in `exclude` (what is dragged along with it) are never the answer.
 */
export function dropTarget(architecture: Architecture, id: string, exclude: ReadonlySet<string> = new Set()): string | null {
  const rect = absoluteRect(architecture, id)
  if (!rect) return null
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  const inside = descendantsOf(architecture, id)
  let best: { id: string; depth: number } | null = null
  for (const box of architecture.boxes) {
    if (box.id === id || inside.has(box.id) || exclude.has(box.id)) continue
    const area = absoluteRect(architecture, box.id)
    if (!area || area.w < rect.w || area.h < rect.h) continue
    if (cx < area.x || cx > area.x + area.w || cy < area.y || cy > area.y + area.h) continue
    const depth = ancestorsOf(architecture, box.id).length
    // Of two boxes at the same depth, the later one is drawn on top.
    if (!best || depth >= best.depth) best = { id: box.id, depth }
  }
  return best?.id ?? null
}

/** The innermost box at a point of the diagram. Null when there is none there. */
export function boxAt(architecture: Architecture, x: number, y: number, exclude: ReadonlySet<string> = new Set()): string | null {
  let best: { id: string; depth: number } | null = null
  for (const box of architecture.boxes) {
    if (exclude.has(box.id)) continue
    const area = absoluteRect(architecture, box.id)
    if (!area || x < area.x || x > area.x + area.w || y < area.y || y > area.y + area.h) continue
    const depth = ancestorsOf(architecture, box.id).length
    if (!best || depth >= best.depth) best = { id: box.id, depth }
  }
  return best?.id ?? null
}

/**
 * Where a new box goes when it is asked for at a point: its middle on the point on empty
 * canvas; inside the box under the point, kept within it and clear of its name, when that
 * box has room for it; nowhere (null) when the box under the point is too small to hold it.
 */
export function roomAt(architecture: Architecture, x: number, y: number, size: [number, number] = DEFAULT_BOX_SIZE): [number, number] | null {
  const [w, h] = size
  const at: [number, number] = [cells(x - w / 2), cells(y - h / 2)]
  const holder = boxAt(architecture, x, y)
  const area = holder === null ? undefined : absoluteRect(architecture, holder)
  if (!area || holder === null) return at
  if (!hasRoomFor(architecture, holder, size)) return null
  return [clamp(at[0], area.x + 1, area.x + area.w - w - 1), clamp(at[1], area.y + 1, area.y + area.h - h - 1)]
}

/** Of the items named, those that are not inside another of them. Moving these moves the rest along. */
export function topLevel(architecture: Architecture, ids: Iterable<string>): string[] {
  const all = new Set(ids)
  return [...all].filter((id) => findItem(architecture, id) && !ancestorsOf(architecture, id).some((ancestor) => all.has(ancestor)))
}

/**
 * The end of a drag: put the items at their new positions (as stored, relative to
 * each one's parent), then nest each into the box it was dropped on, or take it out
 * of the box it was dragged out of. Items dragged together never nest into each other.
 */
export function placeItems(architecture: Architecture, moves: { id: string; at: [number, number] }[]): void {
  moveItems(architecture, moves)
  const dragged = new Set<string>()
  for (const move of moves) {
    dragged.add(move.id)
    for (const inner of descendantsOf(architecture, move.id)) dragged.add(inner)
  }
  for (const id of topLevel(architecture, moves.map((move) => move.id))) {
    reparent(architecture, id, dropTarget(architecture, id, dragged))
  }
}

/** Remove boxes and notes with everything inside them and every line that touches them, and the lines named. */
export function removeItems(architecture: Architecture, itemIds: Iterable<string>, lineIds: Iterable<string> = []): void {
  const gone = new Set<string>()
  for (const id of itemIds) {
    if (!findItem(architecture, id)) continue
    gone.add(id)
    for (const inner of descendantsOf(architecture, id)) gone.add(inner)
  }
  const lines = new Set(lineIds)
  architecture.boxes = architecture.boxes.filter((box) => !gone.has(box.id))
  architecture.notes = architecture.notes.filter((note) => !gone.has(note.id))
  architecture.lines = architecture.lines.filter((line) => !lines.has(line.id) && !gone.has(line.from) && !gone.has(line.to))
}

export interface NewLine {
  from: string
  to: string
  from_side?: Side | null
  to_side?: Side | null
}

/** Draw a line between two boxes. Null when it cannot be: an end that is not a box, or both ends the same box. */
export function addLine(architecture: Architecture, init: NewLine): string | null {
  if (init.from === init.to || !findBox(architecture, init.from) || !findBox(architecture, init.to)) return null
  const id = uniqueId('line', architecture.lines.map((line) => line.id))
  architecture.lines.push({
    id,
    from: init.from,
    from_side: init.from_side ?? null,
    to: init.to,
    to_side: init.to_side ?? null,
    label: '',
    kind: null,
    arrows: 'both',
    style: 'solid',
    connection: null,
  })
  return id
}

/** Auto-connect: a line from the first box to each of the others, sides left to be chosen from where the boxes sit. */
export function hubLines(architecture: Architecture, boxIds: string[]): string[] {
  const [hub, ...others] = [...new Set(boxIds)].filter((id) => findBox(architecture, id))
  if (hub === undefined) return []
  return others.flatMap((other) => addLine(architecture, { from: hub, to: other }) ?? [])
}

/** Change the id of a box or note, and every parent and line that names it. False when the new id is unusable. */
export function renameItem(architecture: Architecture, id: string, nextId: string): boolean {
  if (!/^[a-z][a-z0-9_]*$/.test(nextId) || nextId.length > 40) return false
  if (nextId === id) return true
  const item = findItem(architecture, id)
  if (!item || findItem(architecture, nextId)) return false
  item.id = nextId
  for (const other of itemsOf(architecture)) if (other.parent === id) other.parent = nextId
  for (const line of architecture.lines) {
    if (line.from === id) line.from = nextId
    if (line.to === id) line.to = nextId
  }
  return true
}

/** A device or bus got a new id: boxes linked to it follow. */
export function retargetRef(architecture: Architecture, type: 'device' | 'bus', id: string, nextId: string): void {
  for (const box of architecture.boxes) {
    if (box.ref?.type === type && box.ref.id === id) box.ref = { type, id: nextId }
  }
}

/** A connection got a new name: lines tied to it follow. */
export function renameLineConnection(architecture: Architecture, id: string, nextId: string): void {
  for (const line of architecture.lines) if (line.connection === id) line.connection = nextId
}

/** The board left a connection: its lines stay, no longer tied to it. */
export function clearLineConnection(architecture: Architecture, id: string): void {
  for (const line of architecture.lines) if (line.connection === id) line.connection = null
}

// ---- Geometry of lines ----

/** The sides two boxes turn to each other, chosen from where they sit. */
export function autoSides(a: Rect, b: Rect): [Side, Side] {
  // Positive when the boxes are apart along that axis.
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w))
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h))
  const dx = b.x + b.w / 2 - (a.x + a.w / 2)
  const dy = b.y + b.h / 2 - (a.y + a.h / 2)
  const horizontal = gapX >= 0 || gapY >= 0 ? gapX >= gapY : Math.abs(dx) >= Math.abs(dy)
  if (horizontal) return dx >= 0 ? ['right', 'left'] : ['left', 'right']
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

export interface SegmentEnd {
  /** Names the box across everything laid out together, so ends on one side of one box can share it. */
  key: string
  rect: Rect
  /** Null: choose the side from where the two boxes sit. */
  side: Side | null
}

/** A line to lay out: between two rectangles that are in one coordinate space. */
export interface Segment {
  id: string
  from: SegmentEnd
  to: SegmentEnd
}

export interface SegmentLayout {
  fromSide: Side
  toSide: Side
  /** Where the line meets the box: cells from the middle of the side, along x for top and bottom, along y for left and right. */
  fromOffset: number
  toOffset: number
  /** Place among the lines that join the same two sides, centred on 0. Shifts the middle stretch so parallel lines do not hide each other. */
  lane: number
}

const vertical = (side: Side) => side === 'left' || side === 'right'

/** The stretch of a rectangle that a side runs along: y for left and right, x for top and bottom. */
function span(rect: Rect, side: Side): [number, number] {
  return vertical(side) ? [rect.y, rect.y + rect.h] : [rect.x, rect.x + rect.w]
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value))

/** Lines want to be this far apart where they meet a box, in cells. */
const SPACING = 1
/** Lines keep this far from the corners of a box, when the side is long enough. */
const CORNER = 0.5

/**
 * Where each line meets its two boxes. Lines between sides that face each other run
 * straight where the boxes overlap; several lines between the same two sides run in
 * parallel; and lines that share a side of a box are spread along it.
 */
export function layoutSegments(segments: Segment[]): Map<string, SegmentLayout> {
  interface Planned {
    segment: Segment
    fromSide: Side
    toSide: Side
    from: number
    to: number
    lane: number
  }

  const planned: Planned[] = segments.map((segment) => {
    const [autoFrom, autoTo] = autoSides(segment.from.rect, segment.to.rect)
    return { segment, fromSide: segment.from.side ?? autoFrom, toSide: segment.to.side ?? autoTo, from: 0, to: 0, lane: 0 }
  })

  // Lines that join the same two sides of the same two boxes, in either direction, form a bundle.
  const bundles = new Map<string, Planned[]>()
  for (const plan of planned) {
    const a = `${plan.segment.from.key}/${plan.fromSide}`
    const b = `${plan.segment.to.key}/${plan.toSide}`
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    const list = bundles.get(key)
    if (list) list.push(plan)
    else bundles.set(key, [plan])
  }

  for (const bundle of bundles.values()) {
    bundle.forEach((plan, index) => {
      plan.lane = index - (bundle.length - 1) / 2
      const [fromLo, fromHi] = span(plan.segment.from.rect, plan.fromSide)
      const [toLo, toHi] = span(plan.segment.to.rect, plan.toSide)
      const fromMid = (fromLo + fromHi) / 2
      const toMid = (toLo + toHi) / 2
      if (vertical(plan.fromSide) !== vertical(plan.toSide)) {
        // Around a corner: each end starts from the middle of its own side.
        plan.from = fromMid + plan.lane * SPACING
        plan.to = toMid + plan.lane * SPACING
        return
      }
      const lo = Math.max(fromLo, toLo)
      const hi = Math.min(fromHi, toHi)
      if (hi > lo) {
        // The sides overlap: both ends at the same height, so the line is straight.
        const step = Math.min(SPACING, (hi - lo) / (bundle.length + 1))
        plan.from = plan.to = (lo + hi) / 2 + plan.lane * step
      } else {
        plan.from = clamp(toMid, fromLo, fromHi) + plan.lane * SPACING
        plan.to = clamp(fromMid, toLo, toHi) + plan.lane * SPACING
      }
    })
  }

  // Ends that share a side of a box are kept apart, in the order they asked for.
  interface End {
    plan: Planned
    which: 'from' | 'to'
    order: number
  }
  const sides = new Map<string, { rect: Rect; side: Side; ends: End[] }>()
  planned.forEach((plan, order) => {
    for (const which of ['from', 'to'] as const) {
      const end = plan.segment[which]
      const side = which === 'from' ? plan.fromSide : plan.toSide
      const key = `${end.key}/${side}`
      const entry = sides.get(key)
      if (entry) entry.ends.push({ plan, which, order })
      else sides.set(key, { rect: end.rect, side, ends: [{ plan, which, order }] })
    }
  })

  for (const { rect, side, ends } of sides.values()) {
    const [start, finish] = span(rect, side)
    const margin = finish - start > 2 * CORNER ? CORNER : 0
    const lo = start + margin
    const hi = finish - margin
    ends.sort((a, b) => a.plan[a.which] - b.plan[b.which] || a.order - b.order)
    const gap = ends.length > 1 ? Math.min(SPACING, (hi - lo) / (ends.length - 1)) : 0
    const placed: number[] = []
    ends.forEach((end, index) => {
      const wanted = clamp(end.plan[end.which], lo, hi)
      placed.push(index === 0 ? wanted : Math.max(wanted, (placed[index - 1] ?? lo) + gap))
    })
    // Pushed past the far corner: walk back from there.
    for (let index = placed.length - 1; index >= 0; index--) {
      const limit = index === placed.length - 1 ? hi : (placed[index + 1] ?? hi) - gap
      placed[index] = Math.min(placed[index] ?? limit, limit)
    }
    ends.forEach((end, index) => {
      end.plan[end.which] = placed[index] ?? (lo + hi) / 2
    })
  }

  // Keeping ends apart can push one end of a straight line off its mark. Where the other end
  // has its side to itself and room for it, that end follows, and the line is straight again.
  for (const plan of planned) {
    if (vertical(plan.fromSide) !== vertical(plan.toSide) || plan.from === plan.to) continue
    const follows = (which: 'from' | 'to', value: number): boolean => {
      const end = plan.segment[which]
      const side = which === 'from' ? plan.fromSide : plan.toSide
      if (sides.get(`${end.key}/${side}`)?.ends.length !== 1) return false
      const [start, finish] = span(end.rect, side)
      const margin = finish - start > 2 * CORNER ? CORNER : 0
      return value >= start + margin && value <= finish - margin
    }
    if (follows('to', plan.from)) plan.to = plan.from
    else if (follows('from', plan.to)) plan.from = plan.to
  }

  const out = new Map<string, SegmentLayout>()
  for (const plan of planned) {
    const [fromLo, fromHi] = span(plan.segment.from.rect, plan.fromSide)
    const [toLo, toHi] = span(plan.segment.to.rect, plan.toSide)
    out.set(plan.segment.id, {
      fromSide: plan.fromSide,
      toSide: plan.toSide,
      fromOffset: plan.from - (fromLo + fromHi) / 2,
      toOffset: plan.to - (toLo + toHi) / 2,
      lane: plan.lane,
    })
  }
  return out
}

/**
 * The lines of a board as segments to lay out. Lines with an end that does not exist
 * are left out. `shift` moves everything, for a board drawn somewhere on a larger plane.
 * `rectOf` replaces the stored places of the boxes, for a drag that is still going on.
 */
export function lineSegments(
  architecture: Architecture,
  options: { keyPrefix?: string; shift?: [number, number]; only?: ReadonlySet<string>; rectOf?: (id: string) => Rect | null } = {},
): Segment[] {
  const { keyPrefix = '', shift = [0, 0], only } = options
  // While something is being dragged, the caller knows better than the config where the boxes are.
  const rectOf = options.rectOf ?? ((id: string) => absoluteRect(architecture, id))
  const end = (id: string, side: Side | null): SegmentEnd | null => {
    if (only && !only.has(id)) return null
    const rect = findBox(architecture, id) ? rectOf(id) : null
    return rect ? { key: keyPrefix + id, rect: { ...rect, x: rect.x + shift[0], y: rect.y + shift[1] }, side } : null
  }
  return architecture.lines.flatMap((line) => {
    const from = end(line.from, line.from_side)
    const to = end(line.to, line.to_side)
    return from && to && line.from !== line.to ? [{ id: keyPrefix + line.id, from, to }] : []
  })
}

// ---- Board-to-board connections on the diagram ----

/**
 * The end of a line that is on the board, when exactly one of its ends is off-board.
 * Null otherwise: such a line draws nothing that leaves the board.
 */
export function onboardEnd(architecture: Architecture, line: ArchLine): string | null {
  const fromOff = isOffboard(architecture, line.from)
  const toOff = isOffboard(architecture, line.to)
  if (fromOff === toOff) return null
  return fromOff ? line.to : line.from
}

/** The box a named connection attaches to on this board: the on-board end of the first line tied to it. */
export function attachBox(architecture: Architecture, connectionId: string): string | null {
  for (const line of architecture.lines) {
    if (line.connection !== connectionId) continue
    const box = onboardEnd(architecture, line)
    if (box !== null && findBox(architecture, box)) return box
  }
  return null
}

// ---- Checks ----

function duplicates(values: string[]): string[] {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const value of values) (seen.has(value) ? repeated : seen).add(value)
  return [...repeated]
}

/** Checks on a board's own diagram. That an off-board box names a real board is checked across boards, in system.ts. */
export function validateArchitecture(board: Board): Issue[] {
  const architecture = board.architecture
  const issues: Issue[] = []
  const items = itemsOf(architecture)

  for (const id of duplicates(items.map((item) => item.id))) {
    issues.push({ severity: 'error', code: 'arch-duplicate-id', boxId: id, message: `Architecture: more than one box or note has the id ${id}.` })
  }
  for (const id of duplicates(architecture.lines.map((line) => line.id))) {
    issues.push({ severity: 'error', code: 'arch-duplicate-id', lineId: id, message: `Architecture: more than one line has the id ${id}.` })
  }

  for (const item of items) {
    const what = isBox(item) ? 'box' : 'note'
    if (item.parent === null) continue
    if (!findBox(architecture, item.parent)) {
      issues.push({ severity: 'error', code: 'arch-parent-unknown', boxId: item.id, message: `Architecture ${what} ${item.id}: there is no box ${item.parent} for it to sit inside.` })
      continue
    }
    // Walk up from the parent; arriving back at the item means the boxes contain each other.
    const seen = new Set<string>()
    for (let at: string | null = item.parent; at !== null && !seen.has(at); at = findBox(architecture, at)?.parent ?? null) {
      if (at === item.id) {
        issues.push({ severity: 'error', code: 'arch-parent-loop', boxId: item.id, message: `Architecture ${what} ${item.id}: it sits inside itself.` })
        break
      }
      seen.add(at)
    }
  }

  for (const box of architecture.boxes) {
    if (box.ref === null) continue
    if (box.ref.type === 'mcu') {
      if (board.mcu === null) {
        issues.push({ severity: 'warning', code: 'arch-ref-unknown', boxId: box.id, message: `Architecture box ${box.id}: it is linked to the MCU, but no MCU is chosen.` })
      }
      continue
    }
    const { type, id } = box.ref
    const exists = type === 'device' ? board.devices.some((device) => device.id === id) : board.buses.some((bus) => bus.id === id)
    if (!exists) {
      issues.push({ severity: 'warning', code: 'arch-ref-unknown', boxId: box.id, message: `Architecture box ${box.id}: the ${type} ${id} it is linked to does not exist.` })
    }
  }

  const joined = connectionIdsOf(board)
  for (const line of architecture.lines) {
    const missing = [line.from, line.to].filter((end) => !findBox(architecture, end))
    for (const end of new Set(missing)) {
      issues.push({ severity: 'error', code: 'arch-line-end-unknown', lineId: line.id, message: `Architecture line ${line.id}: there is no box ${end}.` })
    }
    if (line.from === line.to) {
      issues.push({ severity: 'error', code: 'arch-line-self', lineId: line.id, message: `Architecture line ${line.id}: it joins box ${line.from} to itself.` })
    }
    if (line.connection === null) continue
    if (!joined.has(line.connection)) {
      issues.push({
        severity: 'warning',
        code: 'arch-connection-unknown',
        lineId: line.id,
        message: `Architecture line ${line.id}: it is tied to connection ${line.connection}, which this board is not on.`,
      })
    }
    if (missing.length === 0 && line.from !== line.to && onboardEnd(architecture, line) === null) {
      const both = isOffboard(architecture, line.from)
      issues.push({
        severity: 'warning',
        code: 'arch-connection-ends',
        lineId: line.id,
        message: `Architecture line ${line.id}: it is tied to connection ${line.connection}, but ${both ? 'both of its ends are' : 'neither of its ends is'} off-board. Exactly one must be.`,
      })
    }
  }

  return issues
}
