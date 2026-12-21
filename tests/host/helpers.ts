import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildMcuDef, gpioModesPath, mcuXmlPath, parseGpioModesXml, parseMcuXml, type AfTable, type McuDef, type RawMcu } from '../../src/core/mcu'
import { indexMcu, type McuIndex } from '../../src/core/resolve'
import { BoardSchema, type Board } from '../../src/core/schema'

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')

export function fixture(path: string): string {
  return readFileSync(join(FIXTURES, path), 'utf8')
}

export interface LoadedMcu {
  raw: RawMcu
  af: AfTable
  def: McuDef
  index: McuIndex
}

const cache = new Map<string, LoadedMcu>()

/** An MCU from the ST files committed under fixtures/st, parsed the same way the app does it. */
export function loadFixtureMcu(ref: string): LoadedMcu {
  let loaded = cache.get(ref)
  if (!loaded) {
    const raw = parseMcuXml(fixture(`st/${mcuXmlPath(ref)}`))
    if (!raw.gpioVersion) throw new Error(`${ref} has no GPIO IP entry`)
    const af = parseGpioModesXml(fixture(`st/${gpioModesPath(raw.gpioVersion)}`))
    const def = buildMcuDef(raw, af, { kind: 'st', repo: 'STMicroelectronics/STM32_open_pin_data', tag: 'fixture' })
    loaded = { raw, af, def, index: indexMcu(def) }
    cache.set(ref, loaded)
  }
  return loaded
}

/** A board with defaults filled in, so tests only spell out what they are about. */
export function board(partial: Record<string, unknown> = {}): Board {
  return BoardSchema.parse({
    schema: 1,
    id: 'test',
    name: 'Test board',
    team: 'Test',
    mcu: { ref: 'STM32H753ZITx', pin_data: 'fixture' },
    buses: [],
    devices: [],
    pins: [],
    ...partial,
  })
}
