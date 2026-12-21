// Works out how to draw a package from its name and pin positions.

import type { McuDef, McuPin } from './mcu'

export type PackageLayout =
  | {
      kind: 'quad'
      perSide: number
      /** left: top to bottom, bottom: left to right, right: bottom to top, top: right to left. */
      left: McuPin[]
      bottom: McuPin[]
      right: McuPin[]
      top: McuPin[]
      /** Exposed pad, when the package has one. */
      center: McuPin[]
    }
  | {
      kind: 'dual'
      perSide: number
      /** left: top to bottom, right: bottom to top. */
      left: McuPin[]
      right: McuPin[]
      center: McuPin[]
    }
  | { kind: 'grid'; rows: string[]; cols: number[]; cells: Map<string, McuPin> }
  | { kind: 'list' }

const QUAD_NAME = /QFP|QFN|LCC/
const DUAL_NAME = /SO|DIP|DFN|DFPN/

function splitBall(position: string): { row: string; col: number } | null {
  const match = /^([A-Z]{1,2})(\d{1,2})$/.exec(position)
  return match?.[1] && match[2] ? { row: match[1], col: Number(match[2]) } : null
}

export function packageLayout(def: McuDef): PackageLayout {
  const pins = def.pins
  if (pins.length === 0) return { kind: 'list' }

  if (!pins.every((pin) => /^\d+$/.test(pin.position))) {
    const cells = new Map<string, McuPin>()
    const rows = new Set<string>()
    const cols = new Set<number>()
    for (const pin of pins) {
      const ball = splitBall(pin.position)
      if (!ball || cells.has(pin.position)) return { kind: 'list' }
      cells.set(pin.position, pin)
      rows.add(ball.row)
      cols.add(ball.col)
    }
    return {
      kind: 'grid',
      rows: [...rows].sort((a, b) => a.length - b.length || a.localeCompare(b)),
      cols: [...cols].sort((a, b) => a - b),
      cells,
    }
  }

  const ordered = [...pins].sort((a, b) => Number(a.position) - Number(b.position))
  const contiguous = ordered.every((pin, index) => Number(pin.position) === index + 1)
  if (!contiguous) return { kind: 'list' }

  const name = def.package.toUpperCase()
  const quadName = QUAD_NAME.test(name)
  const dualName = !quadName && DUAL_NAME.test(name)

  let body = ordered
  let center: McuPin[] = []
  // Leadless packages list the exposed pad as one extra pin after the perimeter pins.
  if ((quadName && (ordered.length - 1) % 4 === 0) || (dualName && ordered.length % 2 === 1)) {
    body = ordered.slice(0, -1)
    center = ordered.slice(-1)
  }
  const n = body.length

  const quad = quadName ? n % 4 === 0 : !dualName && n >= 32 && n % 4 === 0
  if (quad && n >= 4) {
    const k = n / 4
    return {
      kind: 'quad',
      perSide: k,
      left: body.slice(0, k),
      bottom: body.slice(k, 2 * k),
      right: body.slice(2 * k, 3 * k),
      top: body.slice(3 * k),
      center,
    }
  }
  if (n % 2 === 0 && n >= 2) {
    const k = n / 2
    return { kind: 'dual', perSide: k, left: body.slice(0, k), right: body.slice(k), center }
  }
  return { kind: 'list' }
}
