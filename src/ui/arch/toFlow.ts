// From a board's architecture to what the canvas draws: nodes for boxes, notes and
// the legend, edges for lines. The config stays the source of truth; everything here
// is derived from it on each change.

import type { Edge, Node } from '@xyflow/react'
import { ancestorsOf, autoSides, findBox, isOffboard, itemsOf, layoutSegments, legendRect, lineSegments, type Item, type Rect, type Segment, type SegmentLayout } from '../../core/architecture'
import { FRAME_GAP, type Plane, type PlaneEnd } from '../../core/plane'
import { KINDS } from '../../core/protocols'
import { usedPinCount, type McuIndex } from '../../core/resolve'
import { PROTOCOL_LABELS, type ArchBox, type ArchLine, type ArchNote, type Architecture, type Board, type BoxRef, type LegendEntry, type LineKind, type Side } from '../../core/schema'
import type { Connection, ConnectionKind } from '../../core/system'
import type { Issue } from '../../core/validate'

/** One grid cell on screen, in pixels at zoom 1. */
export const GRID = 20

export const LEGEND_ID = '__legend'

/** What a box linked to the pin-level config shows from it. */
export type RefInfo = {
  title: string
  detail: string[]
  /** The item it is linked to is not there. */
  missing: boolean
}

export function refInfo(board: Board, mcu: McuIndex | null, ref: BoxRef): RefInfo {
  if (ref.type === 'mcu') {
    if (!board.mcu) return { title: 'No MCU chosen', detail: [], missing: true }
    return { title: board.mcu.ref, detail: mcu ? [mcu.def.package, `${usedPinCount(board)} of ${mcu.ioCount} I/O pins used`] : [], missing: false }
  }
  if (ref.type === 'bus') {
    const bus = board.buses.find((candidate) => candidate.id === ref.id)
    if (!bus) return { title: `No bus ${ref.id}`, detail: [], missing: true }
    const pins = Object.entries(bus.pins).flatMap(([role, pin]) => (pin ? [`${role} ${pin}`] : []))
    const devices = board.devices.filter((device) => device.bus === bus.id).length
    return {
      title: bus.instance ?? `${KINDS[bus.kind].label} bus`,
      detail: [pins.join(' · '), devices > 0 ? `${devices} device${devices === 1 ? '' : 's'}` : '', bus.connection ? `to other boards: ${bus.connection}` : ''].filter((text) => text !== ''),
      missing: false,
    }
  }
  const device = board.devices.find((candidate) => candidate.id === ref.id)
  if (!device) return { title: `No device ${ref.id}`, detail: [], missing: true }
  const bus = board.buses.find((candidate) => candidate.id === device.bus)
  return {
    title: device.part || device.name,
    detail: [`${PROTOCOL_LABELS[device.protocol]}${bus ? ` on ${bus.instance ?? (bus.label || bus.id)}` : ''}`, device.address ? `address ${device.address}` : ''].filter((text) => text !== ''),
    missing: false,
  }
}

export type Finding = { severity: 'error' | 'warning'; message: string }

export type BoxData = {
  box: ArchBox
  /** Has boxes or notes inside: drawn as a frame with its name in the corner. */
  group: boolean
  /** Off-board itself, or inside an off-board box. */
  offboard: boolean
  /** Name of the board an off-board box stands for. Null when it stands for no particular board. */
  stands: string | null
  link: RefInfo | null
  findings: Finding[]
  editable: boolean
  /** Something is being dragged over it and would be nested into it. */
  dropTarget: boolean
  /** Connect would draw its lines from this box. */
  hub: boolean
}

export type NoteData = { note: ArchNote; findings: Finding[]; editable: boolean }
export type LegendData = { entries: LegendEntry[] }
export type FrameData = {
  boardId: string
  name: string
  team: string
  mcu: string | null
  /** Has no box or note of its own to show. */
  empty: boolean
  draft: boolean
  errors: number
  warnings: number
}

export type BoxNodeType = Node<BoxData, 'box'>
export type NoteNodeType = Node<NoteData, 'note'>
export type LegendNodeType = Node<LegendData, 'legend'>
export type FrameNodeType = Node<FrameData, 'frame'>
export type ArchNode = BoxNodeType | NoteNodeType | LegendNodeType | FrameNodeType

export type LineEnd = { x: number; y: number; side: Side }

export type LineData = {
  label: string
  /** Decides the colour. Null: the neutral line colour. */
  kind: ConnectionKind | null
  arrows: 'none' | 'forward' | 'both'
  dashed: boolean
  /** Where the line meets its boxes, in canvas pixels. */
  from: LineEnd
  /** Null for an open stub: the line ends in a hollow dot a short way out. */
  to: LineEnd | null
  lane: number
  severity: 'error' | 'warning' | null
  /** Runs between boards on the combined plane. */
  cross: boolean
  /** Length of an open stub in pixels, when it is not the usual one. */
  reach?: number
  /**
   * For a line between boards: where its middle stretch runs, in pixels along the way
   * it travels. That is in the gap between the two frames, and it is where the name goes.
   */
  bendAt?: number
}

export type LineEdgeType = Edge<LineData, 'line'>

/**
 * The parent to draw an item inside. Null for an item at the top, for one whose parent does not exist, and for one
 * whose chain of parents loops. A box further up that is missing changes nothing: positions are added up the same way.
 */
function drawnParent(architecture: Architecture, item: Item): string | null {
  if (item.parent === null || !findBox(architecture, item.parent)) return null
  const seen = new Set([item.id])
  for (let at: string | null = item.parent; at !== null; at = findBox(architecture, at)?.parent ?? null) {
    if (seen.has(at)) return null
    seen.add(at)
  }
  return item.parent
}

function findingsFor(issues: Issue[], key: 'boxId' | 'lineId', id: string): Finding[] {
  return issues.flatMap((issue) => (issue[key] === id && issue.severity !== 'open' ? [{ severity: issue.severity, message: issue.message }] : []))
}

export interface BoardNodesOptions {
  board: Board
  mcu: McuIndex | null
  issues: Issue[]
  /** Board id to board name, for off-board boxes that stand for a board. */
  boardNames: ReadonlyMap<string, string>
  editable: boolean
  selected?: ReadonlySet<string>
  hub?: string | null
  dropTarget?: string | null
  /** On the combined plane: put in front of every id. */
  prefix?: string
  /** On the combined plane: the frame node everything sits inside. */
  frameId?: string
  /** Added to the position of everything at the top level, in cells. */
  shift?: [number, number]
  /** Draw only these items. */
  only?: ReadonlySet<string>
  /** On the combined plane, where the stacking is set by hand: the level of items at the top, with each level of nesting one higher. */
  zBase?: number
}

/** Nodes for a board's boxes, notes and legend. A parent always comes before what is inside it. */
export function boardNodes(options: BoardNodesOptions): ArchNode[] {
  const { board, mcu, issues, boardNames, editable, selected, hub = null, dropTarget = null, prefix = '', frameId, shift = [0, 0], only, zBase } = options
  const architecture = board.architecture
  const items = itemsOf(architecture).filter((item) => !only || only.has(item.id))
  const groups = new Set(items.flatMap((item) => item.parent ?? []))
  const depth = new Map(items.map((item) => [item.id, ancestorsOf(architecture, item.id).length]))
  const ordered = [...items].sort((a, b) => (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0))

  const nodes: ArchNode[] = ordered.map((item) => {
    const parent = drawnParent(architecture, item)
    const base = {
      id: prefix + item.id,
      position: parent === null ? { x: (item.at[0] + shift[0]) * GRID, y: (item.at[1] + shift[1]) * GRID } : { x: item.at[0] * GRID, y: item.at[1] * GRID },
      width: item.size[0] * GRID,
      height: item.size[1] * GRID,
      ...(parent !== null ? { parentId: prefix + parent } : frameId !== undefined ? { parentId: frameId } : {}),
      ...(zBase !== undefined ? { zIndex: zBase + (depth.get(item.id) ?? 0) } : {}),
      selected: selected?.has(item.id) ?? false,
      draggable: editable,
      selectable: editable,
      deletable: false,
    }
    const findings = findingsFor(issues, 'boxId', item.id)
    if (!('name' in item)) {
      return { ...base, type: 'note', connectable: false, data: { note: item, findings, editable } } satisfies NoteNodeType
    }
    return {
      ...base,
      type: 'box',
      connectable: editable,
      data: {
        box: item,
        group: groups.has(item.id),
        offboard: isOffboard(architecture, item.id),
        stands: item.offboard && item.board !== null ? (boardNames.get(item.board) ?? item.board) : null,
        link: item.ref ? refInfo(board, mcu, item.ref) : null,
        findings,
        editable,
        dropTarget: dropTarget === item.id,
        hub: hub === item.id,
      },
    } satisfies BoxNodeType
  })

  const legend = legendRect(architecture, only)
  if (legend) {
    nodes.push({
      id: prefix + LEGEND_ID,
      type: 'legend',
      position: { x: (legend.x + shift[0]) * GRID, y: (legend.y + shift[1]) * GRID },
      width: legend.w * GRID,
      height: legend.h * GRID,
      ...(frameId !== undefined ? { parentId: frameId } : {}),
      ...(zBase !== undefined ? { zIndex: zBase } : {}),
      draggable: false,
      selectable: false,
      connectable: false,
      deletable: false,
      data: { entries: architecture.legend },
    })
  }
  return nodes
}

/** Where every node is on the canvas right now, in cells: its own position with those of the nodes around it added up. */
export function nodeRects(nodes: ArchNode[]): Map<string, Rect> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const out = new Map<string, Rect>()
  for (const node of nodes) {
    let x = node.position.x
    let y = node.position.y
    const seen = new Set([node.id])
    for (let parent = node.parentId ? byId.get(node.parentId) : undefined; parent && !seen.has(parent.id); parent = parent.parentId ? byId.get(parent.parentId) : undefined) {
      x += parent.position.x
      y += parent.position.y
      seen.add(parent.id)
    }
    out.set(node.id, { x: x / GRID, y: y / GRID, w: (node.width ?? node.measured?.width ?? 0) / GRID, h: (node.height ?? node.measured?.height ?? 0) / GRID })
  }
  return out
}

/** The point on a side of a rectangle, `offset` cells from the middle of that side. In pixels. */
export function sidePoint(rect: Rect, side: Side, offset: number): LineEnd {
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  const [x, y] =
    side === 'left' ? [rect.x, cy + offset] : side === 'right' ? [rect.x + rect.w, cy + offset] : side === 'top' ? [cx + offset, rect.y] : [cx + offset, rect.y + rect.h]
  return { x: x * GRID, y: y * GRID, side }
}

export interface BoardEdgesOptions {
  board: Board
  /** Result of laying out the segments of the lines, by prefixed line id. */
  layout: ReadonlyMap<string, SegmentLayout>
  /** Where a node is right now, by prefixed id, in cells. */
  rectOf: (id: string) => Rect | null
  connections: Connection[]
  issues: Issue[]
  editable: boolean
  selected?: ReadonlySet<string>
  prefix?: string
  /** On the combined plane: the stacking level of every line of the board. */
  zIndex?: number
}

/** The colour a line is drawn in: that of the connection it is tied to, else that of the kind it was given. */
export function lineKind(line: ArchLine, connections: Connection[]): LineKind | null {
  const tied = line.connection !== null ? connections.find((connection) => connection.id === line.connection) : undefined
  return tied?.kind ?? line.kind
}

/** Edges for a board's lines. Lines the layout left out (an end that is missing or not shown) are not drawn. */
export function boardEdges(options: BoardEdgesOptions): LineEdgeType[] {
  const { board, layout, rectOf, connections, issues, editable, selected, prefix = '', zIndex } = options
  return board.architecture.lines.flatMap((line) => {
    const id = prefix + line.id
    const placed = layout.get(id)
    const fromRect = rectOf(prefix + line.from)
    const toRect = rectOf(prefix + line.to)
    if (!placed || !fromRect || !toRect) return []
    const findings = findingsFor(issues, 'lineId', line.id)
    return [
      {
        id,
        type: 'line',
        source: prefix + line.from,
        target: prefix + line.to,
        sourceHandle: placed.fromSide,
        targetHandle: placed.toSide,
        selected: selected?.has(line.id) ?? false,
        selectable: editable,
        focusable: false,
        deletable: false,
        ...(zIndex !== undefined ? { zIndex } : {}),
        data: {
          label: line.label || (line.connection ?? ''),
          kind: lineKind(line, connections),
          arrows: line.arrows,
          dashed: line.style === 'dashed',
          from: sidePoint(fromRect, placed.fromSide, placed.fromOffset),
          to: sidePoint(toRect, placed.toSide, placed.toOffset),
          lane: placed.lane,
          severity: findings.some((finding) => finding.severity === 'error') ? 'error' : findings.length > 0 ? 'warning' : null,
          cross: false,
        },
      } satisfies LineEdgeType,
    ]
  })
}

/**
 * Bring freshly derived nodes together with the ones on the canvas. A node that did
 * not change keeps its identity, and a changed one keeps what the canvas measured, so
 * typing in a field never makes the canvas measure everything again. While a drag or a
 * resize is going on, the canvas knows better than the config where things are.
 */
export function reconcile(previous: ArchNode[], next: ArchNode[], midGesture: boolean): ArchNode[] {
  const before = new Map(previous.map((node) => [node.id, node]))
  return next.map((node) => {
    const old = before.get(node.id)
    if (!old) return node
    const live = midGesture && old.parentId === node.parentId
    const merged = live ? { ...node, position: old.position, width: old.width, height: old.height, dragging: old.dragging, resizing: old.resizing } : node
    if (
      old.type === merged.type &&
      old.parentId === merged.parentId &&
      old.position.x === merged.position.x &&
      old.position.y === merged.position.y &&
      old.width === merged.width &&
      old.height === merged.height &&
      (old.selected ?? false) === (merged.selected ?? false) &&
      old.draggable === merged.draggable &&
      old.selectable === merged.selectable &&
      (old.dragging ?? false) === (merged.dragging ?? false) &&
      (old.resizing ?? false) === (merged.resizing ?? false) &&
      JSON.stringify(old.data) === JSON.stringify(merged.data)
    ) {
      return old
    }
    return { ...merged, measured: old.measured } as ArchNode
  })
}

// ---- The combined plane ----

/** A board as the plane draws it. */
export interface PlaneBoard {
  board: Board
  mcu: McuIndex | null
  issues: Issue[]
  /** Has edits that are not proposed yet. */
  draft: boolean
  errors: number
  warnings: number
}

export const frameNodeId = (boardId: string) => `frame:${boardId}`
/** Put in front of the id of everything inside a board's frame, so ids of different boards never meet. */
const itemPrefix = (boardId: string) => `${boardId}/`
const LINK_PREFIX = 'link:'
export const isLinkEdge = (edgeId: string) => edgeId.startsWith(LINK_PREFIX)
/** The plane link an edge stands for. */
export const linkIdOf = (edgeId: string) => edgeId.slice(LINK_PREFIX.length)

// How the plane is stacked, from the back: the frames, the lines between boards, then what is inside the frames.
// A line between boards that passes a board on its way so runs over that board's frame and behind its boxes,
// like a wire behind the blocks. The lines of the selected connection come to the front, to be followed end to end.
const FRAME_Z = 0
const CROSS_Z = 1
const ITEM_Z = 2
/** Above any depth of nesting. */
const INNER_LINE_Z = 50
const SELECTED_Z = 1000
/** A line between boards bends, and is named, this far past the frame it leaves, in cells: the middle of the gap the plane leaves between boards. */
const BEND_OUT = FRAME_GAP / 2
/** How far past the edge of its frame the stub of a box ends, in pixels. */
const STUB_BEYOND = 24
/** Stubs that leave one side are this far apart, in cells: a row of text on an upright side, room for a name on a level one. */
const STUB_STEP = { upright: 1, level: 6 }

/** A frame for each board with the board's own boxes, notes and legend inside. Nothing inside can be moved or selected here. */
export function planeNodes(plane: Plane, boards: ReadonlyMap<string, PlaneBoard>, boardNames: ReadonlyMap<string, string>): ArchNode[] {
  return plane.frames.flatMap((frame): ArchNode[] => {
    const entry = boards.get(frame.boardId)
    if (!entry) return []
    const { board } = entry
    const id = frameNodeId(board.id)
    const node: FrameNodeType = {
      id,
      type: 'frame',
      position: { x: frame.at[0] * GRID, y: frame.at[1] * GRID },
      width: frame.size[0] * GRID,
      height: frame.size[1] * GRID,
      zIndex: FRAME_Z,
      draggable: true,
      selectable: false,
      connectable: true,
      deletable: false,
      data: { boardId: board.id, name: board.name, team: board.team, mcu: board.mcu?.ref ?? null, empty: frame.empty, draft: entry.draft, errors: entry.errors, warnings: entry.warnings },
    }
    const inside = boardNodes({ board, mcu: entry.mcu, issues: entry.issues, boardNames, editable: false, prefix: itemPrefix(board.id), frameId: id, shift: frame.shift, only: frame.shown, zBase: ITEM_Z })
    return [node, ...inside]
  })
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }
const upright = (side: Side) => side === 'left' || side === 'right'

/** The side of a box that is closest to the edge of the frame around it, and how far that is, in cells. */
function nearestEdge(box: Rect, frame: Rect): { side: Side; distance: number } {
  const distances: [Side, number][] = [
    ['bottom', frame.y + frame.h - (box.y + box.h)],
    ['right', frame.x + frame.w - (box.x + box.w)],
    ['left', box.x - frame.x],
    ['top', box.y - frame.y],
  ]
  let best = distances[0]!
  for (const candidate of distances) if (candidate[1] < best[1]) best = candidate
  return { side: best[0], distance: Math.max(0, best[1]) }
}

export interface PlaneEdgesOptions {
  plane: Plane
  boards: ReadonlyMap<string, PlaneBoard>
  /** Where every node is right now, by node id, in cells. */
  rects: ReadonlyMap<string, Rect>
  connections: Connection[]
  /** The worst finding about a connection. */
  severityOf: (connectionId: string) => 'error' | 'warning' | null
  selectedConnection: string | null
}

/**
 * Every line on the plane: the lines inside each board, and the connections between
 * boards. All of them are laid out together, so a connection that meets a box never
 * lands on the same spot as a line of that board's own diagram.
 */
export function planeEdges(options: PlaneEdgesOptions): LineEdgeType[] {
  const { plane, boards, rects, connections, severityOf, selectedConnection } = options
  const segments: Segment[] = []

  for (const frame of plane.frames) {
    const entry = boards.get(frame.boardId)
    if (!entry) continue
    const prefix = itemPrefix(frame.boardId)
    // The nodes know where everything is right now, also while a frame is being dragged.
    segments.push(...lineSegments(entry.board.architecture, { keyPrefix: prefix, only: frame.shown, rectOf: (id) => rects.get(prefix + id) ?? null }))
  }

  interface Attach {
    /** The node the line meets: a box, or the frame of a board that tied no box to the connection. */
    id: string
    rect: Rect
    frame: Rect
    onFrame: boolean
  }
  const attach = (end: PlaneEnd): Attach | null => {
    const frameId = frameNodeId(end.boardId)
    const frame = rects.get(frameId)
    if (!frame) return null
    const boxId = end.boxId !== null ? itemPrefix(end.boardId) + end.boxId : null
    const box = boxId !== null ? rects.get(boxId) : undefined
    return boxId !== null && box ? { id: boxId, rect: box, frame, onFrame: false } : { id: frameId, rect: frame, frame, onFrame: true }
  }

  interface Drawn {
    link: Plane['links'][number]
    from: Attach
    to: Attach | null
    /** For a stub: how long it is, in pixels. Undefined for the usual length. */
    reach?: number
    /** For a line between two boards: the side of its frame it leaves by, and the room up to the other frame, in cells. */
    leaves?: { side: Side; edge: number; gap: number }
  }
  const drawn: Drawn[] = []
  const stubsBySide = new Map<string, { at: Attach; side: Side; items: Drawn[] }>()

  for (const link of plane.links) {
    const from = attach(link.from)
    if (!from) continue
    if (link.to !== null) {
      const to = attach(link.to)
      if (!to) continue
      // Which way the line runs is decided by where the two boards are, not the two boxes: it leaves its board by
      // the side that faces the other board, and never has to turn around inside a frame.
      const [fromSide, toSide] = autoSides(from.frame, to.frame)
      const leaves =
        fromSide === 'right'
          ? { side: fromSide, edge: from.frame.x + from.frame.w, gap: to.frame.x - (from.frame.x + from.frame.w) }
          : fromSide === 'left'
            ? { side: fromSide, edge: from.frame.x, gap: from.frame.x - (to.frame.x + to.frame.w) }
            : fromSide === 'bottom'
              ? { side: fromSide, edge: from.frame.y + from.frame.h, gap: to.frame.y - (from.frame.y + from.frame.h) }
              : { side: fromSide, edge: from.frame.y, gap: from.frame.y - (to.frame.y + to.frame.h) }
      drawn.push({ link, from, to, leaves })
      segments.push({ id: LINK_PREFIX + link.id, from: { key: from.id, rect: from.rect, side: fromSide }, to: { key: to.id, rect: to.rect, side: toSide } })
      continue
    }
    // No other board yet. From a frame the stub leaves downwards; from a box it leaves towards the nearest edge of the frame and ends just past it.
    const edge = from.onFrame ? null : nearestEdge(from.rect, from.frame)
    const side: Side = edge?.side ?? 'bottom'
    const item: Drawn = { link, from, to: null, ...(edge ? { reach: edge.distance * GRID + STUB_BEYOND } : {}) }
    drawn.push(item)
    const key = `${from.id}/${side}`
    const group = stubsBySide.get(key)
    if (group) group.items.push(item)
    else stubsBySide.set(key, { at: from, side, items: [item] })
  }

  // A stub takes part in the layout as a line to a point straight out from where it would like to leave.
  for (const { at, side, items } of stubsBySide.values()) {
    const { x, y, w, h } = at.rect
    const middle = upright(side) ? y + h / 2 : x + w / 2
    const step = upright(side) ? STUB_STEP.upright : STUB_STEP.level
    items.forEach((item, index) => {
      const wanted = middle + (index - (items.length - 1) / 2) * step
      const far: Rect =
        side === 'bottom' ? { x: wanted, y: y + h + 3, w: 0, h: 0 } : side === 'top' ? { x: wanted, y: y - 3, w: 0, h: 0 } : side === 'right' ? { x: x + w + 3, y: wanted, w: 0, h: 0 } : { x: x - 3, y: wanted, w: 0, h: 0 }
      segments.push({ id: LINK_PREFIX + item.link.id, from: { key: at.id, rect: at.rect, side }, to: { key: `stub:${item.link.id}`, rect: far, side: OPPOSITE[side] } })
    })
  }

  const layout = layoutSegments(segments)
  const rectOf = (id: string) => rects.get(id) ?? null
  const edges: LineEdgeType[] = []

  for (const frame of plane.frames) {
    const entry = boards.get(frame.boardId)
    if (entry) edges.push(...boardEdges({ board: entry.board, layout, rectOf, connections, issues: entry.issues, editable: false, prefix: itemPrefix(frame.boardId), zIndex: INNER_LINE_Z }))
  }

  // Lines that leave one board by the same side bend at different distances from it, so that
  // two of them never run along each other where they turn.
  const bends = new Map<Drawn, number>()
  const leaving = new Map<string, Drawn[]>()
  for (const item of drawn) {
    if (!item.leaves || item.leaves.gap <= 0) continue
    const key = `${item.link.from.boardId}/${item.leaves.side}`
    const list = leaving.get(key)
    if (list) list.push(item)
    else leaving.set(key, [item])
  }
  for (const list of leaving.values()) {
    list.forEach((item, index) => {
      const { side, edge, gap } = item.leaves!
      const room = Math.min(gap, 2 * BEND_OUT)
      const out = (room * (index + 1)) / (list.length + 1)
      bends.set(item, (side === 'right' || side === 'bottom' ? edge + out : edge - out) * GRID)
    })
  }

  for (const item of drawn) {
    const { link, from, to, reach } = item
    const id = LINK_PREFIX + link.id
    const placed = layout.get(id)
    if (!placed) continue
    const bendAt = bends.get(item)
    const chosen = link.connectionId === selectedConnection
    edges.push({
      id,
      type: 'line',
      source: from.id,
      target: (to ?? from).id,
      sourceHandle: placed.fromSide,
      targetHandle: to ? placed.toSide : placed.fromSide,
      selected: chosen,
      selectable: true,
      focusable: false,
      deletable: false,
      zIndex: chosen ? SELECTED_Z : CROSS_Z,
      data: {
        label: link.connectionId,
        kind: link.kind,
        arrows: 'none',
        // Wireless links are dashed, as in the rail chart of the Overview.
        dashed: link.kind === 'rf',
        from: sidePoint(from.rect, placed.fromSide, placed.fromOffset),
        to: to ? sidePoint(to.rect, placed.toSide, placed.toOffset) : null,
        lane: placed.lane,
        severity: severityOf(link.connectionId),
        cross: true,
        ...(reach !== undefined ? { reach } : {}),
        ...(bendAt !== undefined ? { bendAt } : {}),
      },
    })
  }
  return edges
}
