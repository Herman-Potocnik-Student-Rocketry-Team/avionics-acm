// A part reduced to what choosing between parts needs: its package, its pin counts and how
// many of each peripheral it offers. The peripherals are counted by the same code as the
// fit table on the Overview, so the two cannot disagree.

import type { McuDef } from './mcu'
import { COUNTED_KINDS, type BusKind } from './protocols'
import { indexMcu, needsByKind } from './resolve'
import type { Board } from './schema'
import { matchesQuery, searchMcus } from './search'
import { naturalCompare } from './util'

export type CountedKind = Exclude<BusKind, 'other'>

export const SUMMARY_KINDS = COUNTED_KINDS as readonly CountedKind[]

export interface McuSummary {
  ref: string
  family: string
  package: string
  /** Pins, pads or balls of the package, of any type. */
  pins: number
  io: number
  /** Peripheral instances per bus kind. */
  offers: Record<CountedKind, number>
  /** Of the CAN instances, those that are CAN FD. */
  canFd: number
  /** I/O pins that can be an ADC input. */
  adc: number
}

/**
 * A single-ended or positive ADC input, in each spelling ST's data uses: ADC_IN0, ADC1_IN5,
 * ADC12_INP4, ADC1_VINP0 (STM32WB0, STM32WL3) and ADC_IN11b (STM32L1). Not ADC1_INN1 or
 * ADC1_VINM0, which are only negative inputs, and not the sigma-delta SDADC inputs.
 */
const ADC_INPUT = /^ADC\d*_V?INP?\d+b?$/

export function summariseMcu(def: McuDef): McuSummary {
  const index = indexMcu(def)
  const offers = Object.fromEntries(SUMMARY_KINDS.map((kind) => [kind, index.instances.get(kind)?.size ?? 0])) as Record<CountedKind, number>
  return {
    ref: def.ref,
    family: def.family,
    package: def.package,
    pins: new Set(def.pins.map((pin) => pin.position)).size,
    io: index.ioCount,
    offers,
    canFd: [...(index.instances.get('can')?.keys() ?? [])].filter((instance) => instance.startsWith('FDCAN')).length,
    adc: [...index.pinById.values()].filter((pin) => pin.signals.some((signal) => ADC_INPUT.test(signal.name))).length,
  }
}

// ---- Package families ----

export const PACKAGE_KINDS = ['qfp', 'qfn', 'bga', 'wlcsp', 'so', 'other'] as const
export type PackageKind = (typeof PACKAGE_KINDS)[number]

export const PACKAGE_KIND_LABELS: Record<PackageKind, string> = {
  qfp: 'QFP, leads on four sides',
  qfn: 'QFN, pads under the edge',
  bga: 'BGA, ball grid',
  wlcsp: 'WLCSP, chip-scale',
  so: 'SO / TSSOP, leads on two sides',
  other: 'Other',
}

export function packageKind(name: string): PackageKind {
  const upper = name.toUpperCase()
  if (/CSP/.test(upper)) return 'wlcsp'
  if (/BGA/.test(upper)) return 'bga'
  // UFQFPN and VFQFPN are no-lead packages, despite the "QFP" in the name.
  if (/QFN|QFPN|DFN|DFPN/.test(upper)) return 'qfn'
  if (/QFP/.test(upper)) return 'qfp'
  if (/SO|DIP/.test(upper)) return 'so'
  return 'other'
}

// ---- What a board needs of its MCU ----

export interface McuNeeds {
  /** Fewest instances of each bus kind. */
  offers: Record<CountedKind, number>
  /** Count only CAN FD instances towards the CAN need. */
  canFdOnly: boolean
  /** Fewest ADC inputs. */
  adc: number
  /** Fewest I/O pins. */
  io: number
  package: PackageKind | null
  family: string | null
}

export function emptyNeeds(): McuNeeds {
  return {
    offers: Object.fromEntries(SUMMARY_KINDS.map((kind) => [kind, 0])) as Record<CountedKind, number>,
    canFdOnly: false,
    adc: 0,
    io: 0,
    package: null,
    family: null,
  }
}

/** The buses a board lists, as the fewest instances its MCU must offer. */
export function needsOfBoard(board: Board): McuNeeds {
  const needs = emptyNeeds()
  const byKind = needsByKind(board)
  for (const kind of SUMMARY_KINDS) needs.offers[kind] = byKind.get(kind) ?? 0
  return needs
}

/** Whether the needs rule any part out. */
export function hasNeeds(needs: McuNeeds): boolean {
  return SUMMARY_KINDS.some((kind) => needs.offers[kind] > 0) || needs.adc > 0 || needs.io > 0 || needs.package !== null || needs.family !== null
}

/**
 * Whether a part offers at least what is needed. This is necessary, not sufficient: two
 * peripherals of a part can want the same pins, which only shows once pins are assigned.
 */
export function matchesNeeds(summary: McuSummary, needs: McuNeeds): boolean {
  for (const kind of SUMMARY_KINDS) {
    const offered = kind === 'can' && needs.canFdOnly ? summary.canFd : summary.offers[kind]
    if (offered < needs.offers[kind]) return false
  }
  if (summary.adc < needs.adc || summary.io < needs.io) return false
  if (needs.package !== null && packageKind(summary.package) !== needs.package) return false
  if (needs.family !== null && summary.family !== needs.family) return false
  return true
}

/** Smallest part first: fewest package pins, then fewest I/O pins, then by name. */
export function compareBySize(a: McuSummary, b: McuSummary): number {
  return a.pins - b.pins || a.io - b.io || naturalCompare(a.ref, b.ref)
}

// ---- The list a board chooses its MCU from ----

export interface PartRow {
  ref: string
  /** Null when nothing is known about the part: its description could not be read. */
  summary: McuSummary | null
  /** A hand-written definition from pin-data/custom/. */
  custom: boolean
}

export interface PartCatalogue {
  /** Every ST part, by name. */
  refs: readonly string[]
  summaries: ReadonlyMap<string, McuSummary>
  custom: readonly PartRow[]
}

export interface PartList {
  /** The parts to show, hand-written ones first. No more ST parts than the limit. */
  rows: PartRow[]
  /** How many parts fit, before the limit. */
  matches: number
}

/**
 * The parts named by the search text that offer at least what is needed. With no needs
 * they are ordered by how well the name matches; with needs, smallest part first. A part
 * nothing is known about is listed only while there are no needs.
 */
export function findParts(catalogue: PartCatalogue, query: string, needs: McuNeeds, limit: number): PartList {
  const filtering = hasNeeds(needs)
  const fits = (row: PartRow) => !filtering || (row.summary !== null && matchesNeeds(row.summary, needs))
  const text = query.trim().toLowerCase()
  const custom = catalogue.custom.filter((row) => row.ref.toLowerCase().includes(text) && fits(row))

  const row = (ref: string): PartRow => ({ ref, summary: catalogue.summaries.get(ref) ?? null, custom: false })
  let st: PartRow[]
  if (filtering) {
    st = catalogue.refs
      .filter((ref) => matchesQuery(ref, query))
      .map(row)
      .filter(fits)
      .sort((a, b) => (a.summary && b.summary ? compareBySize(a.summary, b.summary) : 0))
  } else {
    st = searchMcus(catalogue.refs, query, Infinity).map(row)
  }
  return { rows: [...custom, ...st.slice(0, limit)], matches: custom.length + st.length }
}

// ---- The committed file, pin-data/mcu-summary.json: one compact row per part ----

const COLUMNS = ['ref', 'family', 'package', 'pins', 'io', ...SUMMARY_KINDS, 'canFd', 'adc'] as const

export interface SummaryFile {
  tag: string
  columns: string[]
  rows: (string | number)[][]
  /** Parts whose description could not be read. They stay choosable, with nothing known about them. */
  unreadable: string[]
}

export function encodeSummaries(tag: string, summaries: readonly McuSummary[], unreadable: readonly string[]): SummaryFile {
  const rows = [...summaries]
    .sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
    .map((s) => [s.ref, s.family, s.package, s.pins, s.io, ...SUMMARY_KINDS.map((kind) => s.offers[kind]), s.canFd, s.adc])
  return { tag, columns: [...COLUMNS], rows, unreadable: [...unreadable].sort() }
}

export function decodeSummaries(file: SummaryFile): McuSummary[] {
  const at = (name: string) => {
    const index = file.columns.indexOf(name)
    if (index < 0) throw new Error(`The part summary has no "${name}" column`)
    return index
  }
  const columns = { ref: at('ref'), family: at('family'), package: at('package'), pins: at('pins'), io: at('io'), canFd: at('canFd'), adc: at('adc') }
  const kindColumns = SUMMARY_KINDS.map((kind) => [kind, at(kind)] as const)
  return file.rows.map((row) => ({
    ref: String(row[columns.ref]),
    family: String(row[columns.family]),
    package: String(row[columns.package]),
    pins: Number(row[columns.pins]),
    io: Number(row[columns.io]),
    offers: Object.fromEntries(kindColumns.map(([kind, index]) => [kind, Number(row[index])])) as Record<CountedKind, number>,
    canFd: Number(row[columns.canFd]),
    adc: Number(row[columns.adc]),
  }))
}

/** The file as text: one row per line, so a new pin data release reads as a diff of parts. */
export function stringifySummaryFile(file: SummaryFile): string {
  const rows = file.rows.map((row) => `  ${JSON.stringify(row)}`).join(',\n')
  return `{\n "tag": ${JSON.stringify(file.tag)},\n "columns": ${JSON.stringify(file.columns)},\n "rows": [\n${rows}\n ],\n "unreadable": ${JSON.stringify(file.unreadable)}\n}\n`
}
