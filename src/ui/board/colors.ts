// Categorical colours for buses: Tailwind 400 shades as fills (dark text reads on all
// of them in both themes) with the matching 600 shade for lines. Red and amber are
// left out because they mean error and warning.

export interface BusColor {
  fill: string
  line: string
}

const PALETTE: BusColor[] = [
  { fill: '#60a5fa', line: '#2563eb' }, // blue
  { fill: '#34d399', line: '#059669' }, // emerald
  { fill: '#a78bfa', line: '#7c3aed' }, // violet
  { fill: '#fb923c', line: '#ea580c' }, // orange
  { fill: '#22d3ee', line: '#0891b2' }, // cyan
  { fill: '#f472b6', line: '#db2777' }, // pink
  { fill: '#a3e635', line: '#65a30d' }, // lime
  { fill: '#818cf8', line: '#4f46e5' }, // indigo
  { fill: '#2dd4bf', line: '#0d9488' }, // teal
  { fill: '#facc15', line: '#ca8a04' }, // yellow
]

export function busColor(index: number): BusColor {
  return PALETTE[index % PALETTE.length] ?? { fill: '#9ca3af', line: '#4b5563' }
}

/** Colour of each bus on a board, by bus id. */
export function busColors(buses: { id: string }[]): Map<string, BusColor> {
  return new Map(buses.map((bus, index) => [bus.id, busColor(index)]))
}
