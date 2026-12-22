// The combined plane: every board's diagram in a frame of its own, and the
// board-to-board connections drawn between the frames. Everything here is derived:
// the only thing a board stores for the plane is where its frame sits.
//
// Sizes and positions are grid cells, as in architecture.ts.

import { attachBox, contentBounds, legendRect, onboardIds, unionRect, type Rect } from './architecture'
import type { Board } from './schema'
import type { Connection, ConnectionKind } from './system'

/** Height of the strip at the top of a frame that names the board. */
export const FRAME_HEADER = 3
/** Space between the edge of a frame and what is drawn in it. */
export const FRAME_PAD = 1
/** Smallest inside of a frame, so a board without a diagram is still something to see and grab. */
export const FRAME_MIN: [number, number] = [14, 6]
/** Space between frames that have no saved position. Room for the name of a connection that crosses it. */
export const FRAME_GAP = 6

export interface PlaneFrame {
  boardId: string
  /** Top-left corner on the plane. */
  at: [number, number]
  size: [number, number]
  /** False when the position was made up because the board has none saved. */
  placed: boolean
  /** True when the board has nothing to show: no box or note of its own. */
  empty: boolean
  /** Add this to a position on the board's own diagram to get the position inside the frame. */
  shift: [number, number]
  /** Boxes and notes shown on the plane: everything but off-board boxes and what is inside them. */
  shown: Set<string>
  /** The legend block inside the frame. Null when the board has no legend. */
  legend: Rect | null
}

/** Where a connection attaches on a board: a box of its diagram, or with null the frame itself. */
export interface PlaneEnd {
  boardId: string
  boxId: string | null
}

export interface PlaneLink {
  id: string
  connectionId: string
  kind: ConnectionKind
  from: PlaneEnd
  /** Null for a connection with only one board on it so far: drawn as an open stub. */
  to: PlaneEnd | null
}

export interface Plane {
  frames: PlaneFrame[]
  links: PlaneLink[]
}

function frameOf(board: Board): Omit<PlaneFrame, 'at' | 'placed'> {
  const architecture = board.architecture
  const shown = onboardIds(architecture)
  const drawn = contentBounds(architecture, shown)
  const legend = legendRect(architecture, shown)
  const content = unionRect([drawn, legend].flatMap((rect) => rect ?? []))
  const inner: [number, number] = [Math.max(FRAME_MIN[0], content?.w ?? 0), Math.max(FRAME_MIN[1], content?.h ?? 0)]
  const shift: [number, number] = [FRAME_PAD - (content?.x ?? 0), FRAME_HEADER + FRAME_PAD - (content?.y ?? 0)]
  return {
    boardId: board.id,
    size: [inner[0] + 2 * FRAME_PAD, FRAME_HEADER + inner[1] + 2 * FRAME_PAD],
    empty: drawn === null,
    shift,
    shown,
    legend: legend ? { ...legend, x: legend.x + shift[0], y: legend.y + shift[1] } : null,
  }
}

/**
 * A frame for each board, in the order given. A board without a saved position gets
 * a slot in a row. Every board has a slot whether it uses it or not, so placing one
 * board does not make the others jump.
 */
export function planeFrames(boards: Board[]): PlaneFrame[] {
  let x = 0
  return boards.map((board) => {
    const frame = frameOf(board)
    const slot: [number, number] = [x, 0]
    x += frame.size[0] + FRAME_GAP
    const saved = board.architecture.frame
    return { ...frame, at: saved ? [saved[0], saved[1]] : slot, placed: saved !== null }
  })
}

/** How far apart two frames are: the empty space between them, 0 when they touch or overlap. */
function apart(a: PlaneFrame, b: PlaneFrame): number {
  const dx = Math.max(0, b.at[0] - (a.at[0] + a.size[0]), a.at[0] - (b.at[0] + b.size[0]))
  const dy = Math.max(0, b.at[1] - (a.at[1] + a.size[1]), a.at[1] - (b.at[1] + b.size[1]))
  return Math.hypot(dx, dy)
}

/**
 * The lines between boards. A connection of two boards is one line. One of more boards
 * is drawn with one line fewer than it has boards: starting from the first board on the
 * plane (the leftmost, or the topmost where the boards are spread out more up and down),
 * the board nearest to those already joined is joined to the one it is nearest to, until
 * all are. For boards in a row or in a column that is a chain from each board to the
 * next. A board with others around it gets a line to each, and no line has to go
 * the long way round past a board it does not belong to. Which board is joined to which
 * carries no meaning; it only keeps the lines short.
 */
export function planeLinks(boards: Board[], frames: PlaneFrame[], connections: Connection[]): PlaneLink[] {
  const boardById = new Map(boards.map((board) => [board.id, board]))
  const frameById = new Map(frames.map((frame, index) => [frame.boardId, { frame, index }]))
  const links: PlaneLink[] = []

  for (const connection of connections) {
    const members = connection.boardIds.flatMap((boardId) => {
      const board = boardById.get(boardId)
      const entry = frameById.get(boardId)
      if (!board || !entry) return []
      const end: PlaneEnd = { boardId: board.id, boxId: attachBox(board.architecture, connection.id) }
      return [{ end, frame: entry.frame, index: entry.index, x: entry.frame.at[0] + entry.frame.size[0] / 2, y: entry.frame.at[1] + entry.frame.size[1] / 2 }]
    })
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values)
    const sideways = spread(members.map((member) => member.x)) >= spread(members.map((member) => member.y))
    members.sort((a, b) => (sideways ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x) || a.index - b.index)

    const first = members[0]
    if (!first) continue
    const link = (from: PlaneEnd, to: PlaneEnd | null) => links.push({ id: `${connection.id}:${links.filter((each) => each.connectionId === connection.id).length}`, connectionId: connection.id, kind: connection.kind, from, to })
    if (members.length === 1) {
      link(first.end, null)
      continue
    }
    const joined = [first]
    const waiting = members.slice(1)
    while (waiting.length > 0) {
      // The shortest step from a joined board to one that is not. Of equal steps, the earlier boards in the order above.
      let best: { from: (typeof members)[number]; at: number; distance: number } | null = null
      for (const from of joined) {
        waiting.forEach((to, at) => {
          const distance = apart(from.frame, to.frame)
          if (best === null || distance < best.distance) best = { from, at, distance }
        })
      }
      const step = best as { from: (typeof members)[number]; at: number } | null
      const next = step ? waiting.splice(step.at, 1)[0] : undefined
      if (!step || !next) break
      link(step.from.end, next.end)
      joined.push(next)
    }
  }
  return links
}

export function buildPlane(boards: Board[], connections: Connection[]): Plane {
  const frames = planeFrames(boards)
  return { frames, links: planeLinks(boards, frames, connections) }
}
