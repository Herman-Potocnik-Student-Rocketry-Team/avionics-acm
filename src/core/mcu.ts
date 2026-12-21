// Normalised MCU pin description, and the parser that builds it from ST's
// STM32_open_pin_data XML (mcu/<RefName>.xml plus mcu/IP/GPIO-<Version>_Modes.xml).

import { XMLParser } from 'fast-xml-parser'
import { naturalCompare } from './util'

export type PinType = 'io' | 'power' | 'reset' | 'boot' | 'mono' | 'nc' | 'other'

export interface McuSignal {
  /** ST signal name verbatim, e.g. SPI1_SCK. */
  name: string
  /** Alternate-function number. Absent for analog signals and on families without AF numbers (F1). */
  af?: number
}

export interface McuPin {
  /** Short id used in configs: PA5, PC14, PC2_C. Non-I/O pins keep their ST name. */
  id: string
  /** Full ST name, e.g. "PC14-OSC32_IN (OSC32_IN)". */
  name: string
  /** Package position: "41" on leaded packages, "A1" on ball grids. */
  position: string
  type: PinType
  /** True when the pin can be a plain GPIO (input, output, EXTI, analog). */
  gpio: boolean
  signals: McuSignal[]
}

export type McuSource = { kind: 'st'; repo: string; tag: string } | { kind: 'custom' }

export interface McuDef {
  ref: string
  family: string
  line: string
  package: string
  core: string
  source: McuSource
  pins: McuPin[]
}

export interface PinDataSource {
  repo: string
  tag: string
  commit: string
}

/** Signals per full ST pin name, with their AF number where the family has one. */
export type AfTable = Map<string, Map<string, number | undefined>>

export interface RawMcu {
  ref: string
  family: string
  line: string
  package: string
  core: string
  gpioVersion: string | null
  pins: { name: string; position: string; type: string; gpio: boolean; signals: string[] }[]
}

const ARRAY_TAGS = new Set([
  'Pin',
  'Signal',
  'IP',
  'Core',
  'GPIO_Pin',
  'PinSignal',
  'SpecificParameter',
  'PossibleValue',
  'RemapBlock',
])

function xmlParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseTagValue: false,
    parseAttributeValue: false,
    isArray: (name) => ARRAY_TAGS.has(name),
  })
}

type Xml = Record<string, unknown>

function asArray(value: unknown): Xml[] {
  return Array.isArray(value) ? (value as Xml[]) : []
}

function attr(node: Xml, name: string): string {
  const value = node[name]
  return typeof value === 'string' ? value : ''
}

/** Short pin id for an ST pin name, or null when the name is not a port pin. */
export function shortPinId(name: string): string | null {
  const match = /^P[A-Z]\d+(?:_C)?/.exec(name)
  return match ? match[0] : null
}

export function mcuXmlPath(ref: string): string {
  return `mcu/${ref}.xml`
}

export function gpioModesPath(gpioVersion: string): string {
  return `mcu/IP/GPIO-${gpioVersion}_Modes.xml`
}

/** File name for a generated MCU definition. RefNames can contain parentheses. */
export function generatedFileName(ref: string): string {
  return `${ref.replace(/[^A-Za-z0-9_-]/g, '_')}.json`
}

/** URL of a file in ST's repository at the pinned tag. Every path segment is fully percent-encoded. */
export function pinDataUrl(source: PinDataSource, path: string): string {
  const encoded = path
    .split('/')
    .map((segment) =>
      encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    )
    .join('/')
  return `https://raw.githubusercontent.com/${source.repo}/${source.tag}/${encoded}`
}

export function parseMcuXml(xml: string): RawMcu {
  const doc = xmlParser().parse(xml) as Xml
  const mcu = doc.Mcu as Xml | undefined
  if (!mcu || typeof mcu !== 'object') throw new Error('Not an MCU description: no <Mcu> element')

  const gpioIp = asArray(mcu.IP).find((ip) => attr(ip, 'Name') === 'GPIO')
  const cores = Array.isArray(mcu.Core) ? (mcu.Core as unknown[]).map(String) : []

  const pins = asArray(mcu.Pin).map((pin) => {
    const signalNames = asArray(pin.Signal).map((signal) => attr(signal, 'Name'))
    return {
      name: attr(pin, 'Name'),
      position: attr(pin, 'Position'),
      type: attr(pin, 'Type'),
      gpio: signalNames.includes('GPIO'),
      signals: signalNames.filter((name) => name !== '' && name !== 'GPIO'),
    }
  })
  if (pins.length === 0) throw new Error('MCU description has no <Pin> elements')

  return {
    ref: attr(mcu, 'RefName'),
    family: attr(mcu, 'Family'),
    line: attr(mcu, 'Line'),
    package: attr(mcu, 'Package'),
    core: cores.join(' + '),
    gpioVersion: gpioIp ? attr(gpioIp, 'Version') || null : null,
    pins,
  }
}

function afNumber(pinSignal: Xml): number | undefined {
  for (const parameter of asArray(pinSignal.SpecificParameter)) {
    if (attr(parameter, 'Name') !== 'GPIO_AF') continue
    for (const value of Array.isArray(parameter.PossibleValue) ? parameter.PossibleValue : []) {
      const match = /^GPIO_AF(\d+)_/.exec(String(value))
      if (match) return Number(match[1])
    }
  }
  return undefined
}

export function parseGpioModesXml(xml: string): AfTable {
  const doc = xmlParser().parse(xml) as Xml
  // <IP> is also a repeated element of the MCU file, so the parser returns it as a list here too.
  const ip = asArray(doc.IP)[0]
  if (!ip) throw new Error('Not a GPIO modes description: no <IP> element')

  const table: AfTable = new Map()
  for (const gpioPin of asArray(ip.GPIO_Pin)) {
    const signals = new Map<string, number | undefined>()
    for (const pinSignal of asArray(gpioPin.PinSignal)) {
      signals.set(attr(pinSignal, 'Name'), afNumber(pinSignal))
    }
    table.set(attr(gpioPin, 'Name'), signals)
  }
  return table
}

const PIN_TYPES: Record<string, PinType> = {
  'I/O': 'io',
  Power: 'power',
  Reset: 'reset',
  Boot: 'boot',
  MonoIO: 'mono',
  NC: 'nc',
}

/** Combine the two parsed files. AF data is joined on the full ST pin name; short ids are derived afterwards. */
export function buildMcuDef(raw: RawMcu, af: AfTable | null, source: McuSource): McuDef {
  const seen = new Set<string>()
  const pins: McuPin[] = raw.pins.map((pin) => {
    const type = PIN_TYPES[pin.type] ?? 'other'
    let id = type === 'io' ? (shortPinId(pin.name) ?? pin.name) : pin.name
    if (type === 'io') {
      if (seen.has(id)) id = `${id}@${pin.position}`
      seen.add(id)
    }
    const afBySignal = af?.get(pin.name)
    const signals = pin.signals
      .map((name): McuSignal => {
        const number = afBySignal?.get(name)
        return number === undefined ? { name } : { name, af: number }
      })
      .sort((a, b) => naturalCompare(a.name, b.name))
    return { id, name: pin.name, position: pin.position, type, gpio: pin.gpio, signals }
  })
  return {
    ref: raw.ref,
    family: raw.family,
    line: raw.line,
    package: raw.package,
    core: raw.core,
    source,
    pins,
  }
}

/** I/O pins of the MCU file that have no entry in the GPIO modes file. Empty when the join is complete. */
export function unresolvedIoPins(raw: RawMcu, af: AfTable): string[] {
  return raw.pins.filter((pin) => pin.type === 'I/O' && !af.has(pin.name)).map((pin) => pin.name)
}
