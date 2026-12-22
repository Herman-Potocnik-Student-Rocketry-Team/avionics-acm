// Categorical colours: Tailwind 400 shades as fills (dark text reads on all of them in
// both themes) with the matching 600 shade for lines. Buses take them in order; a box
// of the architecture diagram is given one by name. Red and amber are left out because
// they mean error and warning.

import { BOX_COLORS, type BoxColor } from '../../core/schema'

export interface BusColor {
  fill: string
  line: string
}

const NAMED: Record<BoxColor, BusColor> = {
  blue: { fill: '#60a5fa', line: '#2563eb' },
  emerald: { fill: '#34d399', line: '#059669' },
  violet: { fill: '#a78bfa', line: '#7c3aed' },
  orange: { fill: '#fb923c', line: '#ea580c' },
  cyan: { fill: '#22d3ee', line: '#0891b2' },
  pink: { fill: '#f472b6', line: '#db2777' },
  lime: { fill: '#a3e635', line: '#65a30d' },
  indigo: { fill: '#818cf8', line: '#4f46e5' },
  teal: { fill: '#2dd4bf', line: '#0d9488' },
  yellow: { fill: '#facc15', line: '#ca8a04' },
}

const PALETTE: BusColor[] = BOX_COLORS.map((name) => NAMED[name])

/** The colour a box of the architecture diagram is stored with, by name. */
export function boxColor(name: BoxColor): BusColor {
  return NAMED[name]
}

export function busColor(index: number): BusColor {
  return PALETTE[index % PALETTE.length] ?? { fill: '#9ca3af', line: '#4b5563' }
}

/** Colour of each bus on a board, by bus id. */
export function busColors(buses: { id: string }[]): Map<string, BusColor> {
  return new Map(buses.map((bus, index) => [bus.id, busColor(index)]))
}
