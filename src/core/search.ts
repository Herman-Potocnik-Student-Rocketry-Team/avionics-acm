// Search over ST RefNames. Many files cover several parts under one grouped
// name, e.g. STM32G474R(B-C-E)Tx, so a query is matched against each expansion.

import type { McuDef, McuPin } from './mcu'
import type { PinUse } from './resolve'
import { naturalCompare } from './util'

/** STM32G474R(B-C-E)Tx -> STM32G474RBTx, STM32G474RCTx, STM32G474RETx. */
export function expandRef(ref: string): string[] {
  let results = ['']
  for (const part of ref.split(/(\([^)]*\))/)) {
    if (part === '') continue
    const options = part.startsWith('(') ? part.slice(1, -1).split('-') : [part]
    results = results.flatMap((prefix) => options.map((option) => prefix + option))
    if (results.length > 256) return [ref]
  }
  return results
}

function normalise(text: string): string {
  return text.toUpperCase().replace(/[\s_-]+/g, '')
}

/**
 * True when the query names this part. Accepts fragments (H753ZI), names without the
 * package suffix, and full order codes (STM32H753ZIT6), where the trailing x is a wildcard.
 */
export function matchesQuery(ref: string, query: string): boolean {
  const q = normalise(query)
  if (q === '') return true
  return expandRef(ref).some((expansion) => {
    const name = normalise(expansion)
    if (name.includes(q)) return true
    const stem = name.replace(/X$/, '').replace(/^STM32/, '')
    return stem.length >= 6 && q.includes(stem)
  })
}

export function searchMcus(refs: readonly string[], query: string, limit = 60): string[] {
  const q = normalise(query)
  const matches = refs.filter((ref) => matchesQuery(ref, query))
  const rank = (ref: string) => (normalise(ref).startsWith(q) || normalise(ref).startsWith(`STM32${q}`) ? 0 : 1)
  return matches.sort((a, b) => rank(a) - rank(b) || naturalCompare(a, b)).slice(0, limit)
}

/**
 * Pins that a search text finds in the chip view, the way the CubeMX pinout search does:
 * by pin name (PA12), by a signal the pin can carry (I2C1_SDA), or by what the pin is
 * used for on this board (a label, a device, a bus). The text may be a fragment, and
 * case, spaces, underscores and dashes do not matter. Empty text finds nothing.
 */
export function findPins(def: McuDef, usage: ReadonlyMap<string, PinUse[]>, query: string): Set<McuPin> {
  const q = normalise(query)
  const found = new Set<McuPin>()
  if (q === '') return found
  const hit = (text: string) => normalise(text).includes(q)
  for (const pin of def.pins) {
    if (hit(pin.id) || hit(pin.name)) {
      found.add(pin)
      continue
    }
    if (pin.type !== 'io') continue
    const uses = usage.get(pin.id) ?? []
    const used = uses.some(
      (use) => hit(use.label) || hit(use.function) || (use.type === 'bus' && hit(use.busId)) || (use.type === 'device' && (hit(use.deviceId) || hit(use.pinName))),
    )
    if (used || pin.signals.some((signal) => hit(signal.name))) found.add(pin)
  }
  return found
}
