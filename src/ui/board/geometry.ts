// Turns a package layout into drawing coordinates, and places device cards beside the chip.

import { packageLayout } from '../../core/layout'
import type { McuDef, McuPin } from '../../core/mcu'
import { signalName } from '../../core/protocols'
import type { Board } from '../../core/schema'
import type { BusColor } from './colors'

export type Dir = 'left' | 'right' | 'up' | 'down' | 'none'

export interface PinGeom {
  pin: McuPin
  shape: 'rect' | 'circle'
  /** rect: top-left corner and size. circle: centre, with w as the radius. */
  x: number
  y: number
  w: number
  h: number
  /** Centre of the pin's own text, and whether it is turned to read bottom-to-top. */
  tx: number
  ty: number
  vertical: boolean
  /** Where wires attach, and which way is outward. */
  ax: number
  ay: number
  dir: Dir
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface ChipGeom {
  kind: 'quad' | 'dual' | 'grid'
  pins: PinGeom[]
  body: Box
  /** Body, pins and room for labels. */
  bounds: Box
  axes: { text: string; x: number; y: number }[]
  pin1: { x: number; y: number } | null
}

const PITCH = 16
const PIN_L = 40
const PIN_T = 12
const MARGIN = 12
const LABEL_ROOM = 122
const CELL = 30
const BALL_R = 12

function sidePin(pin: McuPin, side: Dir, along: number, edge: number): PinGeom {
  switch (side) {
    case 'left':
      return { pin, shape: 'rect', x: -edge - PIN_L, y: along - PIN_T / 2, w: PIN_L, h: PIN_T, tx: -edge - PIN_L / 2, ty: along, vertical: false, ax: -edge - PIN_L, ay: along, dir: 'left' }
    case 'right':
      return { pin, shape: 'rect', x: edge, y: along - PIN_T / 2, w: PIN_L, h: PIN_T, tx: edge + PIN_L / 2, ty: along, vertical: false, ax: edge + PIN_L, ay: along, dir: 'right' }
    case 'down':
      return { pin, shape: 'rect', x: along - PIN_T / 2, y: edge, w: PIN_T, h: PIN_L, tx: along, ty: edge + PIN_L / 2, vertical: true, ax: along, ay: edge + PIN_L, dir: 'down' }
    default:
      return { pin, shape: 'rect', x: along - PIN_T / 2, y: -edge - PIN_L, w: PIN_T, h: PIN_L, tx: along, ty: -edge - PIN_L / 2, vertical: true, ax: along, ay: -edge - PIN_L, dir: 'up' }
  }
}

function centerPad(pins: McuPin[]): PinGeom[] {
  return pins.map((pin) => ({ pin, shape: 'rect', x: -22, y: 18, w: 44, h: 14, tx: 0, ty: 25, vertical: false, ax: 0, ay: 25, dir: 'none' }))
}

/** Null when the package cannot be drawn and the table view should be used instead. */
export function chipGeometry(def: McuDef): ChipGeom | null {
  const layout = packageLayout(def)

  if (layout.kind === 'quad') {
    const half = (layout.perSide * PITCH + 2 * MARGIN) / 2
    const at = (i: number) => -half + MARGIN + i * PITCH + PITCH / 2
    const reach = half + PIN_L + LABEL_ROOM
    return {
      kind: 'quad',
      pins: [
        ...layout.left.map((pin, i) => sidePin(pin, 'left', at(i), half)),
        ...layout.bottom.map((pin, i) => sidePin(pin, 'down', at(i), half)),
        ...layout.right.map((pin, i) => sidePin(pin, 'right', -at(i), half)),
        ...layout.top.map((pin, i) => sidePin(pin, 'up', -at(i), half)),
        ...centerPad(layout.center),
      ],
      body: { x: -half, y: -half, w: 2 * half, h: 2 * half },
      bounds: { x: -reach, y: -reach, w: 2 * reach, h: 2 * reach },
      axes: [],
      pin1: { x: -half + 12, y: -half + 12 },
    }
  }

  if (layout.kind === 'dual') {
    const halfW = 64
    const halfH = (layout.perSide * PITCH + 2 * MARGIN) / 2
    const at = (i: number) => -halfH + MARGIN + i * PITCH + PITCH / 2
    const reach = halfW + PIN_L + LABEL_ROOM
    return {
      kind: 'dual',
      pins: [
        ...layout.left.map((pin, i) => sidePin(pin, 'left', at(i), halfW)),
        ...layout.right.map((pin, i) => sidePin(pin, 'right', -at(i), halfW)),
        ...centerPad(layout.center),
      ],
      body: { x: -halfW, y: -halfH, w: 2 * halfW, h: 2 * halfH },
      bounds: { x: -reach, y: -halfH - 16, w: 2 * reach, h: 2 * halfH + 32 },
      axes: [],
      pin1: { x: -halfW + 12, y: -halfH + 12 },
    }
  }

  if (layout.kind === 'grid') {
    const x0 = (-(layout.cols.length - 1) * CELL) / 2
    const y0 = (-(layout.rows.length - 1) * CELL) / 2
    const pins: PinGeom[] = []
    layout.rows.forEach((row, r) => {
      layout.cols.forEach((col, c) => {
        const pin = layout.cells.get(`${row}${col}`)
        if (!pin) return
        const x = x0 + c * CELL
        const y = y0 + r * CELL
        pins.push({ pin, shape: 'circle', x, y, w: BALL_R, h: BALL_R, tx: x, ty: y, vertical: false, ax: x, ay: y, dir: 'none' })
      })
    })
    const body = { x: x0 - CELL * 0.75, y: y0 - CELL * 0.75, w: (layout.cols.length + 0.5) * CELL, h: (layout.rows.length + 0.5) * CELL }
    return {
      kind: 'grid',
      pins,
      body,
      bounds: { x: body.x - 28, y: body.y - 28, w: body.w + 44, h: body.h + 44 },
      axes: [
        ...layout.cols.map((col, c) => ({ text: String(col), x: x0 + c * CELL, y: body.y - 10 })),
        ...layout.rows.map((row, r) => ({ text: row, x: body.x - 12, y: y0 + r * CELL })),
      ],
      pin1: null,
    }
  }

  return null
}

export interface CardRow {
  key: string
  /** Name of the line on the device, e.g. SCK or CS. */
  name: string
  /** MCU pin it goes to, or null while unassigned. */
  pin: string | null
  /** Set for lines that belong to the device's bus. */
  color: BusColor | null
  y: number
}

export interface CardGeom extends Box {
  deviceId: string
  side: 'left' | 'right'
  title: string
  sub: string
  color: BusColor | null
  rows: CardRow[]
}

const CARD_W = 168
const CARD_HEAD = 36
const CARD_ROW = 14
const CARD_PAD = 6
const CARD_GAP = 12
const COLUMN_GAP = 44

/** Device cards in a column on each side of the chip, each on the side where most of its pins are. */
export function layoutCards(board: Board, chip: ChipGeom, colors: Map<string, BusColor>): CardGeom[] {
  const anchor = new Map(chip.pins.map((geom) => [geom.pin.id, geom]))
  const busById = new Map(board.buses.map((bus) => [bus.id, bus]))

  const drafts = board.devices.map((device) => {
    const bus = device.bus ? busById.get(device.bus) : undefined
    const color = bus ? (colors.get(bus.id) ?? null) : null
    const rows: Omit<CardRow, 'y'>[] = []
    if (bus) {
      for (const [role, pin] of Object.entries(bus.pins)) {
        if (pin !== null) rows.push({ key: `bus:${role}`, name: bus.instance ? signalName(bus.instance, role) : role, pin, color })
      }
    }
    device.pins.forEach((devicePin, index) => rows.push({ key: `pin:${index}`, name: devicePin.name, pin: devicePin.pin, color: null }))
    const anchors = rows.flatMap((row) => (row.pin ? (anchor.get(row.pin) ?? []) : []))
    const mean = (pick: (geom: PinGeom) => number) => (anchors.length ? anchors.reduce((sum, geom) => sum + pick(geom), 0) / anchors.length : null)
    return { device, color, rows, meanX: mean((geom) => geom.ax), meanY: mean((geom) => geom.ay), h: CARD_HEAD + rows.length * CARD_ROW + CARD_PAD }
  })

  const columns: Record<'left' | 'right', typeof drafts> = { left: [], right: [] }
  const height = (side: 'left' | 'right') => columns[side].reduce((sum, draft) => sum + draft.h + CARD_GAP, 0)
  for (const draft of drafts.filter((d) => d.meanX !== null)) columns[(draft.meanX ?? 0) < 0 ? 'left' : 'right'].push(draft)
  for (const draft of drafts.filter((d) => d.meanX === null)) columns[height('left') <= height('right') ? 'left' : 'right'].push(draft)

  const cards: CardGeom[] = []
  for (const side of ['left', 'right'] as const) {
    const column = columns[side].sort((a, b) => (a.meanY ?? Infinity) - (b.meanY ?? Infinity))
    const x = side === 'left' ? chip.bounds.x - COLUMN_GAP - CARD_W : chip.bounds.x + chip.bounds.w + COLUMN_GAP
    let y = -(height(side) - CARD_GAP) / 2
    for (const draft of column) {
      cards.push({
        deviceId: draft.device.id,
        side,
        x,
        y,
        w: CARD_W,
        h: draft.h,
        title: draft.device.name,
        sub: draft.device.part || draft.device.protocol.toUpperCase(),
        color: draft.color,
        rows: draft.rows.map((row, index) => ({ ...row, y: y + CARD_HEAD + index * CARD_ROW + CARD_ROW / 2 })),
      })
      y += draft.h + CARD_GAP
    }
  }
  return cards
}

export function unionBox(boxes: Box[], pad = 0): Box {
  const x1 = Math.min(...boxes.map((box) => box.x)) - pad
  const y1 = Math.min(...boxes.map((box) => box.y)) - pad
  const x2 = Math.max(...boxes.map((box) => box.x + box.w)) + pad
  const y2 = Math.max(...boxes.map((box) => box.y + box.h)) + pad
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

const OUTWARD: Record<Dir, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], none: [0, 0] }

/**
 * Curve from a card row to a chip pin, leaving both ends at a right angle.
 * A pin on the top or bottom edge is reached around the package corner nearest the card,
 * so the wire does not cut across the pins of the side edge.
 */
export function wirePath(card: CardGeom, row: CardRow, pin: PinGeom, body: Box): string {
  const sx = card.side === 'left' ? card.x + card.w : card.x
  const sy = row.y
  const toward = card.side === 'left' ? 1 : -1
  const [ox, oy] = OUTWARD[pin.dir]
  const pull = Math.min(90, Math.max(30, Math.hypot(pin.ax - sx, pin.ay - sy) / 3))
  const direct = `M${sx},${sy} C${sx + toward * pull},${sy} ${pin.ax + ox * pull},${pin.ay + oy * pull} ${pin.ax},${pin.ay}`
  if (oy === 0) return direct

  // Rows of one card take slightly different tracks, so their wires stay apart at the corner.
  const spread = Math.max(0, Math.min(1, (sy - card.y) / Math.max(1, card.h))) * 14
  const wx = (toward > 0 ? body.x - PIN_L : body.x + body.w + PIN_L) - toward * (10 + spread)
  const wy = oy > 0 ? body.y + body.h : body.y
  const fall = (wy - sy) * oy
  const run = (wx - sx) * toward
  if (fall <= 8 || run <= 8) return direct
  const ease = Math.min(60, fall / 2)
  return (
    `M${sx},${sy} C${sx + toward * Math.min(pull, run)},${sy} ${wx},${wy - oy * ease} ${wx},${wy}` +
    ` C${wx},${wy + oy * (PIN_L + 30 + spread)} ${pin.ax},${pin.ay + oy * (30 + spread)} ${pin.ax},${pin.ay}`
  )
}
