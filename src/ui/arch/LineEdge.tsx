import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Position, type EdgeProps } from '@xyflow/react'
import { useContext, type CSSProperties } from 'react'
import type { Side } from '../../core/schema'
import { kindColor } from '../overview/kinds'
import { DiagramActions } from './nodes'
import type { LineEdgeType, LineEnd } from './toFlow'

const POSITION: Record<Side, Position> = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left }
/** Pointing away from the box. */
const NORMAL: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }

const ARROW_LENGTH = 9
const ARROW_WIDTH = 8
/** Distance between the middle stretches of lines that run in parallel. */
const LANE = 10
/** Length of the stub of a connection that has no other board yet. */
const STUB = 44
/** Labels of upright lines that run side by side are this far apart along the line: a line of text and a little air. */
const LABEL_STEP = 18
/** Height of a label, and about how wide one is: its text at some 6 px a character, and its padding. */
const LABEL_HEIGHT = 16
const labelWidth = (text: string) => text.length * 6 + 8

interface Point {
  x: number
  y: number
}

const horizontal = (side: Side) => side === 'left' || side === 'right'

function away(end: LineEnd, distance: number): Point {
  const [nx, ny] = NORMAL[end.side]
  return { x: end.x + nx * distance, y: end.y + ny * distance }
}

/**
 * Where the label of a line between two facing sides goes, so that the labels of lines
 * that run side by side never cover each other: each on its own line where the lines
 * run level, stepped along the line where they run upright.
 */
function labelSpot(a: Point, b: Point, level: boolean, lane: number, shift: number, bendAt?: number): Point {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  if (bendAt !== undefined) {
    // A line between boards is named where it crosses the gap between their frames, clear of what is inside them.
    if (level) return Math.abs(b.y - a.y) < 1 ? { x: bendAt, y: a.y } : { x: bendAt + shift, y: mid.y + lane * LABEL_STEP }
    return Math.abs(b.x - a.x) < 1 ? { x: a.x, y: bendAt + lane * LABEL_STEP } : { x: mid.x, y: bendAt + (shift / LANE) * LABEL_STEP }
  }
  if (level) {
    const sideways = Math.abs(b.y - a.y)
    if (sideways < 1) return mid
    // Bent: on the first stretch when that is the long part, else on the middle stretch. Either way a cell apart.
    if (Math.abs(b.x - a.x) / 2 >= sideways) return { x: (a.x + mid.x + shift) / 2, y: a.y }
    return { x: mid.x + shift, y: mid.y }
  }
  const sideways = Math.abs(b.x - a.x)
  if (sideways < 1) return { x: a.x, y: mid.y + lane * LABEL_STEP }
  if (Math.abs(b.y - a.y) / 2 >= sideways) return { x: a.x, y: (a.y + mid.y) / 2 + lane * LABEL_STEP }
  return { x: mid.x, y: mid.y + (shift / LANE) * LABEL_STEP }
}

/** A filled triangle with its tip where the line meets the box. */
function arrowHead(end: LineEnd): string {
  const [nx, ny] = NORMAL[end.side]
  const bx = end.x + nx * ARROW_LENGTH
  const by = end.y + ny * ARROW_LENGTH
  const half = ARROW_WIDTH / 2
  return `M${end.x},${end.y} L${bx - ny * half},${by + nx * half} L${bx + ny * half},${by - nx * half} Z`
}

/**
 * A line of the diagram: right angles, optional arrowheads, a label in the middle.
 * Where it meets its boxes is worked out for all lines together (core/architecture.ts)
 * and handed in, so parallel lines stay apart.
 */
export function LineEdge({ id, data, selected }: EdgeProps<LineEdgeType>) {
  const actions = useContext(DiagramActions)
  if (!data) return null
  const { from, to } = data
  const color = data.kind ? kindColor(data.kind) : null
  const vars = (color ? { '--kind-fill': color.fill, '--kind-line': color.line } : {}) as CSSProperties

  let path: string
  let labelX: number
  let labelY: number
  let stubEnd: Point | null = null
  /** Set when the label does not fit on the line and goes next to it. */
  let beside: 'above' | 'right' | null = null
  const heads: string[] = []

  if (to === null) {
    // Nothing on the other side yet: a short stub that ends in a hollow dot.
    const reach = data.reach ?? STUB
    stubEnd = away(from, reach)
    path = `M${from.x},${from.y} L${stubEnd.x},${stubEnd.y}`
    const beyond = away(from, reach + 10)
    labelX = beyond.x
    labelY = beyond.y
  } else {
    const startArrow = data.arrows === 'both'
    const endArrow = data.arrows !== 'none'
    // With an arrowhead, the stroke stops just inside it, so its square end never shows past the tip.
    const a = away(from, startArrow ? ARROW_LENGTH - 1 : 0)
    const b = away(to, endArrow ? ARROW_LENGTH - 1 : 0)
    if (startArrow) heads.push(arrowHead(from))
    if (endArrow) heads.push(arrowHead(to))
    // Parallel lines bend at different places. Which one bends first depends on the way they run, so that they never cross.
    const turn = Math.sign((b.x - a.x) * (b.y - a.y)) || 1
    const shift = -data.lane * LANE * turn
    const facing = horizontal(from.side) === horizontal(to.side)
    const level = horizontal(from.side)
    // Where the middle stretch runs: half way, or for a line between boards in the gap between their frames.
    const centerX = (level && data.bendAt !== undefined ? data.bendAt : (a.x + b.x) / 2) + shift
    const centerY = (!level && data.bendAt !== undefined ? data.bendAt : (a.y + b.y) / 2) + shift
    ;[path, labelX, labelY] = getSmoothStepPath({
      sourceX: a.x,
      sourceY: a.y,
      sourcePosition: POSITION[from.side],
      targetX: b.x,
      targetY: b.y,
      targetPosition: POSITION[to.side],
      borderRadius: 6,
      offset: 12,
      ...(facing ? { centerX, centerY } : {}),
    })
    const [nx, ny] = NORMAL[from.side]
    const [mx, my] = NORMAL[to.side]
    // Between sides that face each other the path is out, across, in, and the label can be put on a stretch of its own line.
    if (nx === -mx && ny === -my && (b.x - a.x) * nx + (b.y - a.y) * ny > 0) {
      const spot = labelSpot(a, b, level, data.lane, shift, data.bendAt)
      labelX = spot.x
      labelY = spot.y
      // A label longer than a short straight line would cover all of it, arrowheads included: it goes next to the line.
      const straight = Math.abs(level ? b.y - a.y : b.x - a.x) < 1
      if (straight && data.bendAt === undefined && data.label !== '') {
        const room = Math.abs(level ? b.x - a.x : b.y - a.y) - 8
        if ((level ? labelWidth(data.label) : LABEL_HEIGHT) > room) beside = level ? 'above' : 'right'
      }
    }
  }

  const labelStyle: CSSProperties =
    to === null
      ? { ...vars, transform: `translate(${labelX}px, ${labelY}px) translate(${from.side === 'left' ? '-100%' : from.side === 'right' ? '0' : '-50%'}, ${from.side === 'top' ? '-100%' : from.side === 'bottom' ? '0' : '-50%'})` }
      : { ...vars, transform: `translate(${labelX}px, ${labelY}px) translate(${beside === 'right' ? '4px' : '-50%'}, ${beside === 'above' ? 'calc(-100% - 3px)' : '-50%'})` }

  return (
    <g className="arch-line" data-kind={data.kind ?? undefined} data-cross={data.cross || undefined} data-severity={data.severity ?? undefined} style={vars}>
      <BaseEdge id={id} path={path} interactionWidth={18} className="arch-line-path" strokeDasharray={data.dashed || to === null ? '6 5' : undefined} />
      {heads.map((head, index) => (
        <path key={index} className="arch-line-head" d={head} />
      ))}
      {stubEnd && <circle className="arch-line-open" cx={stubEnd.x} cy={stubEnd.y} r={4.5} />}
      {(data.label !== '' || data.severity !== null) && (
        <EdgeLabelRenderer>
          <div
            className="arch-line-label nodrag nopan"
            data-selected={selected || undefined}
            data-severity={data.severity ?? undefined}
            data-cross={data.cross || undefined}
            data-beside={beside ?? undefined}
            style={labelStyle}
            onClick={(event) => {
              event.stopPropagation()
              actions?.onLineClick?.(id, event.shiftKey || event.metaKey || event.ctrlKey)
            }}
          >
            {data.label}
            {data.severity !== null && <span className={`arch-flag arch-flag-inline arch-flag-${data.severity}`}>!</span>}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  )
}
