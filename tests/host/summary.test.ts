import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMcuDef, parseMcuXml } from '../../src/core/mcu'
import {
  compareBySize,
  decodeSummaries,
  emptyNeeds,
  encodeSummaries,
  findParts,
  hasNeeds,
  matchesNeeds,
  needsOfBoard,
  packageKind,
  stringifySummaryFile,
  summariseMcu,
  type McuNeeds,
  type McuSummary,
  type PartRow,
  type SummaryFile,
} from '../../src/core/summary'
import { parseCustomMcuYaml } from '../../src/core/yaml'
import { board, fixture, loadFixtureMcu } from './helpers'

const ROOT = join(import.meta.dirname, '..', '..')
const readJson = <T>(path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as T

const h753 = summariseMcu(loadFixtureMcu('STM32H753ZITx').def)
const h750 = summariseMcu(loadFixtureMcu('STM32H750XBHx').def)
const f103 = summariseMcu(loadFixtureMcu('STM32F103C(8-B)Tx').def)

const needs = (partial: Omit<Partial<McuNeeds>, 'offers'> & { offers?: Partial<McuNeeds['offers']> } = {}): McuNeeds => {
  const base = emptyNeeds()
  return { ...base, ...partial, offers: { ...base.offers, ...partial.offers } }
}

describe('part summary', () => {
  it('counts what the flight computer part offers', () => {
    expect(h753).toMatchObject({ ref: 'STM32H753ZITx', family: 'STM32H7', package: 'LQFP144', pins: 144, io: 114, canFd: 2, adc: 28 })
    expect(h753.offers).toEqual({ spi: 6, i2c: 4, uart: 9, can: 2, sdmmc: 2, qspi: 1, usb: 2 })
  })

  it('tells classic CAN from CAN FD', () => {
    expect(f103.offers.can).toBe(1)
    expect(f103.canFd).toBe(0)
    expect(h750.canFd).toBe(h750.offers.can)
  })

  it('counts instances the way the fit table does', () => {
    const { index } = loadFixtureMcu('STM32H753ZITx')
    for (const [kind, count] of Object.entries(h753.offers)) expect(count).toBe(index.instances.get(kind as keyof typeof h753.offers)?.size ?? 0)
    expect(h753.io).toBe(index.ioCount)
  })

  it('needs no alternate-function numbers: the part file alone gives the same summary', () => {
    for (const ref of ['STM32H753ZITx', 'STM32H750XBHx', 'STM32F103C(8-B)Tx']) {
      const { raw, def } = loadFixtureMcu(ref)
      expect(summariseMcu(buildMcuDef(raw, null, def.source))).toEqual(summariseMcu(def))
    }
  })

  it('counts ADC inputs by pin, and not pins that are only a negative input', () => {
    const def = parseMcuXml(fixture('st/mcu/STM32H753ZITx.xml'))
    const onlyNegative = def.pins.filter((pin) => pin.type === 'I/O' && pin.signals.some((s) => /^ADC\d*_INN\d+$/.test(s)) && !pin.signals.some((s) => /^ADC\d*_INP?\d+$/.test(s)))
    const anyAdcInput = def.pins.filter((pin) => pin.type === 'I/O' && pin.signals.some((s) => /^ADC\d*_IN[PN]?\d+$/.test(s)))
    expect(h753.adc).toBe(anyAdcInput.length - onlyNegative.length)
  })

  it('knows every spelling of an ADC input in the data', () => {
    const withSignals = (signals: string[]) =>
      summariseMcu({ ref: 'X', family: 'STM32X', line: '', package: 'LQFP4', core: '', source: { kind: 'custom' }, pins: signals.map((name, i) => ({ id: `PA${i}`, name: `PA${i}`, position: String(i + 1), type: 'io', gpio: true, signals: [{ name }] })) }).adc
    expect(withSignals(['ADC_IN0', 'ADC1_IN13', 'ADC12_INP4', 'ADC1_VINP0', 'ADC_IN11b'])).toBe(5)
    expect(withSignals(['ADC1_INN1', 'ADC1_VINM0', 'ADC1_EXTI11', 'SDADC1_AIN6P', 'ADC1_PGA_VIN'])).toBe(0)
  })

  it('summarises a hand-written part', () => {
    const summary = summariseMcu(parseCustomMcuYaml(fixture('custom/example-module.yaml')))
    expect(summary).toMatchObject({ ref: 'custom:example-module', package: 'MODULE4', pins: 4, io: 2, adc: 1 })
    expect(summary.offers.spi).toBe(1)
  })
})

describe('package families', () => {
  it('sorts package names into families', () => {
    expect(packageKind('LQFP144')).toBe('qfp')
    expect(packageKind('UFQFPN32')).toBe('qfn')
    expect(packageKind('VFQFPN68')).toBe('qfn')
    expect(packageKind('UQFN20')).toBe('qfn')
    expect(packageKind('TFBGA240')).toBe('bga')
    expect(packageKind('UFBGA176')).toBe('bga')
    expect(packageKind('WLCSP12')).toBe('wlcsp')
    expect(packageKind('EWLCSP66')).toBe('wlcsp')
    expect(packageKind('TSSOP20')).toBe('so')
    expect(packageKind('SO8N')).toBe('so')
    expect(packageKind('LGA86')).toBe('other')
  })
})

describe('what a board needs of its MCU', () => {
  it('takes the buses a board lists as the fewest instances', () => {
    const fromBoard = needsOfBoard(
      board({
        buses: [
          { id: 'a', kind: 'spi' },
          { id: 'b', kind: 'spi' },
          { id: 'c', kind: 'can' },
          { id: 'd', kind: 'other' },
        ],
      }),
    )
    expect(fromBoard.offers).toEqual({ spi: 2, i2c: 0, uart: 0, can: 1, sdmmc: 0, qspi: 0, usb: 0 })
    expect(hasNeeds(fromBoard)).toBe(true)
    expect(hasNeeds(needsOfBoard(board()))).toBe(false)
  })

  it('accepts a part that offers at least what is needed', () => {
    expect(matchesNeeds(h753, needs())).toBe(true)
    expect(matchesNeeds(h753, needs({ offers: { spi: 6, uart: 9 }, adc: 28, io: 114 }))).toBe(true)
    expect(matchesNeeds(h753, needs({ offers: { spi: 7 } }))).toBe(false)
    expect(matchesNeeds(h753, needs({ adc: 29 }))).toBe(false)
    expect(matchesNeeds(h753, needs({ io: 115 }))).toBe(false)
  })

  it('counts only CAN FD when asked to', () => {
    expect(matchesNeeds(f103, needs({ offers: { can: 1 } }))).toBe(true)
    expect(matchesNeeds(f103, needs({ offers: { can: 1 }, canFdOnly: true }))).toBe(false)
    expect(matchesNeeds(h753, needs({ offers: { can: 2 }, canFdOnly: true }))).toBe(true)
    // The tick alone asks for nothing.
    expect(matchesNeeds(f103, needs({ canFdOnly: true }))).toBe(true)
  })

  it('filters by package family and by MCU family', () => {
    expect(matchesNeeds(h753, needs({ package: 'qfp' }))).toBe(true)
    expect(matchesNeeds(h750, needs({ package: 'qfp' }))).toBe(false)
    expect(matchesNeeds(h750, needs({ package: 'bga' }))).toBe(true)
    expect(matchesNeeds(h753, needs({ family: 'STM32H7' }))).toBe(true)
    expect(matchesNeeds(f103, needs({ family: 'STM32H7' }))).toBe(false)
    expect(hasNeeds(needs({ package: 'qfp' }))).toBe(true)
  })

  it('puts the smallest part first', () => {
    expect([h753, f103, h750].sort(compareBySize).map((s) => s.ref)).toEqual(['STM32F103C(8-B)Tx', 'STM32H753ZITx', 'STM32H750XBHx'])
  })
})

describe('the list of parts to choose from', () => {
  const summaries = new Map<string, McuSummary>([h753, h750, f103].map((s) => [s.ref, s]))
  const custom: PartRow[] = [{ ref: 'custom:example-module', summary: summariseMcu(parseCustomMcuYaml(fixture('custom/example-module.yaml'))), custom: true }]
  const catalogue = { refs: ['STM32F103C(8-B)Tx', 'STM32H750XBHx', 'STM32H753ZITx', 'STM32X000Unread'], summaries, custom }
  const refs = (list: { rows: PartRow[] }) => list.rows.map((row) => row.ref)

  it('lists everything by name while there are no needs, also parts nothing is known about', () => {
    const list = findParts(catalogue, '', emptyNeeds(), 80)
    expect(refs(list)).toEqual(['custom:example-module', 'STM32F103C(8-B)Tx', 'STM32H750XBHx', 'STM32H753ZITx', 'STM32X000Unread'])
    expect(list.matches).toBe(5)
    expect(list.rows.at(-1)?.summary).toBeNull()
  })

  it('finds by name as before', () => {
    expect(refs(findParts(catalogue, 'h753', emptyNeeds(), 80))).toEqual(['STM32H753ZITx'])
    expect(refs(findParts(catalogue, 'F103CB', emptyNeeds(), 80))).toEqual(['STM32F103C(8-B)Tx'])
    expect(refs(findParts(catalogue, 'example', emptyNeeds(), 80))).toEqual(['custom:example-module'])
  })

  it('keeps only parts that offer what is needed, smallest first', () => {
    const list = findParts(catalogue, '', needs({ offers: { can: 1 } }), 80)
    expect(refs(list)).toEqual(['STM32F103C(8-B)Tx', 'STM32H753ZITx', 'STM32H750XBHx'])
    expect(refs(findParts(catalogue, '', needs({ offers: { can: 1 }, canFdOnly: true }), 80))).toEqual(['STM32H753ZITx', 'STM32H750XBHx'])
  })

  it('keeps a hand-written part in the list when it offers what is needed', () => {
    expect(refs(findParts(catalogue, '', needs({ offers: { spi: 1 } }), 80))).toEqual(['custom:example-module', 'STM32F103C(8-B)Tx', 'STM32H753ZITx', 'STM32H750XBHx'])
    expect(refs(findParts(catalogue, '', needs({ offers: { spi: 2 } }), 80))).not.toContain('custom:example-module')
  })

  it('combines the name with the needs', () => {
    expect(refs(findParts(catalogue, 'h7', needs({ package: 'qfp' }), 80))).toEqual(['STM32H753ZITx'])
  })

  it('reports how many fit when the list is cut short', () => {
    const list = findParts(catalogue, '', needs({ offers: { can: 1 } }), 2)
    expect(list.rows).toHaveLength(2)
    expect(list.matches).toBe(3)
  })
})

describe('pin-data/mcu-summary.json', () => {
  const index = readJson<{ tag: string; refs: string[] }>('pin-data/mcu-index.json')
  const file = readJson<SummaryFile>('pin-data/mcu-summary.json')
  const decoded = decodeSummaries(file)

  it('is from the same pin data release as the part list', () => {
    expect(file.tag).toBe(index.tag)
    expect(file.tag).toBe(readJson<{ tag: string }>('pin-data/source.json').tag)
  })

  it('accounts for every part of the list, once', () => {
    const known = [...decoded.map((summary) => summary.ref), ...file.unreadable].sort()
    expect(known).toEqual([...index.refs].sort())
    expect(new Set(known).size).toBe(known.length)
  })

  it('holds what the app computes for the same part', () => {
    const byRef = new Map(decoded.map((summary) => [summary.ref, summary]))
    for (const summary of [h753, h750, f103]) expect(byRef.get(summary.ref)).toEqual(summary)
  })

  it('has plausible numbers in every row', () => {
    for (const summary of decoded) {
      expect(summary.pins, summary.ref).toBeGreaterThan(0)
      expect(summary.io, summary.ref).toBeGreaterThan(0)
      expect(summary.canFd, summary.ref).toBeLessThanOrEqual(summary.offers.can)
      expect(summary.adc, summary.ref).toBeLessThanOrEqual(summary.io)
      expect(summary.family, summary.ref).toMatch(/^STM32/)
    }
  })

  it('survives being written and read back', () => {
    const again = JSON.parse(stringifySummaryFile(encodeSummaries(file.tag, decoded, file.unreadable))) as SummaryFile
    expect(again).toEqual(file)
  })
})
