// One colour per kind of connection, so a CAN bus looks the same wherever it is drawn.
// Same palette as the bus colours on the chip; red and amber stay reserved for errors and warnings.

import type { CSSProperties } from 'react'
import type { ConnectionKind } from '../../core/system'

interface KindColor {
  fill: string
  line: string
}

const COLORS: Record<ConnectionKind, KindColor> = {
  can: { fill: '#60a5fa', line: '#2563eb' }, // blue
  uart: { fill: '#34d399', line: '#059669' }, // emerald
  spi: { fill: '#a78bfa', line: '#7c3aed' }, // violet
  i2c: { fill: '#22d3ee', line: '#0891b2' }, // cyan
  usb: { fill: '#818cf8', line: '#4f46e5' }, // indigo
  sdmmc: { fill: '#2dd4bf', line: '#0d9488' }, // teal
  qspi: { fill: '#a3e635', line: '#65a30d' }, // lime
  signal: { fill: '#9ca3af', line: '#4b5563' }, // gray
  power: { fill: '#fb923c', line: '#ea580c' }, // orange
  rf: { fill: '#f472b6', line: '#db2777' }, // pink
  other: { fill: '#d1d5db', line: '#6b7280' }, // light gray
}

export function kindColor(kind: ConnectionKind): KindColor {
  return COLORS[kind]
}

/** Inline custom properties that the rail chart styles read. */
export function kindVars(kind: ConnectionKind): CSSProperties {
  const color = COLORS[kind]
  return { '--kind-fill': color.fill, '--kind-line': color.line } as CSSProperties
}
