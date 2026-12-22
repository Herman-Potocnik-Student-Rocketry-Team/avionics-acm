// Reading and writing board configs. The writer is canonical: one board always
// produces the same text, so a file that is loaded and exported without edits
// is byte-identical and pull-request diffs show only real changes.

import { Document, Lexer, isMap, isSeq, parse as parseYamlText, type YAMLMap } from 'yaml'
import { orderRoles } from './protocols'
import { isEmptyArchitecture } from './architecture'
import {
  BoardSchema,
  CustomMcuSchema,
  formatSchemaErrors,
  type ArchBox,
  type ArchLine,
  type ArchNote,
  type Architecture,
  type Board,
  type BoardConnection,
  type Bus,
  type Device,
  type DeviceLink,
  type DirectPin,
} from './schema'
import { shortPinId, type McuDef } from './mcu'

/** First line of every config. Gives editors with YAML support completion and checks. */
export const MODELINE = '# yaml-language-server: $schema=../schema/board.schema.json'

export interface ParsedBoard {
  board: Board | null
  errors: string[]
}

export function parseBoardYaml(text: string): ParsedBoard {
  let data: unknown
  try {
    data = parseYamlText(text)
  } catch (error) {
    return { board: null, errors: [`YAML: ${error instanceof Error ? error.message : String(error)}`] }
  }
  const result = BoardSchema.safeParse(data)
  if (!result.success) return { board: null, errors: formatSchemaErrors(result.error) }
  return { board: result.data, errors: [] }
}

function busToPlain(bus: Bus): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['id', bus.id],
    ['kind', bus.kind],
  ])
  if (bus.instance !== null) out.set('instance', bus.instance)
  if (bus.label !== '') out.set('label', bus.label)
  if (bus.connection !== null) out.set('connection', bus.connection)
  const roles = orderRoles(bus.kind, Object.keys(bus.pins))
  if (roles.length > 0) out.set('pins', new Map(roles.map((role) => [role, bus.pins[role] ?? null])))
  if (bus.notes !== '') out.set('notes', bus.notes)
  return out
}

function linksToPlain(links: DeviceLink[]): Map<string, unknown>[] {
  return links.map(
    (link) =>
      new Map([
        ['label', link.label],
        ['url', link.url],
      ]),
  )
}

function deviceToPlain(device: Device): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['id', device.id],
    ['name', device.name],
  ])
  if (device.part !== '') out.set('part', device.part)
  out.set('protocol', device.protocol)
  if (device.bus !== null) out.set('bus', device.bus)
  if (device.address !== null) out.set('address', device.address)
  if (device.links.length > 0) out.set('links', linksToPlain(device.links))
  if (device.pins.length > 0) {
    out.set(
      'pins',
      device.pins.map((pin) => {
        const row = new Map<string, unknown>([['name', pin.name]])
        if (pin.pin !== null) row.set('pin', pin.pin)
        row.set('function', pin.function)
        return row
      }),
    )
  }
  if (device.notes !== '') out.set('notes', device.notes)
  return out
}

function directPinToPlain(pin: DirectPin): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['pin', pin.pin],
    ['function', pin.function],
  ])
  if (pin.label !== '') out.set('label', pin.label)
  if (pin.connection !== null) out.set('connection', pin.connection)
  if (pin.notes !== '') out.set('notes', pin.notes)
  return out
}

function boardConnectionToPlain(connection: BoardConnection): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['id', connection.id],
    ['kind', connection.kind],
  ])
  if (connection.notes !== '') out.set('notes', connection.notes)
  return out
}

/** Text of nothing but spaces and line breaks. It is left out like empty text: as a YAML block it would not read back the same. */
const blank = (text: string): boolean => text.trim() === ''

function boxToPlain(box: ArchBox): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['id', box.id],
    ['name', box.name],
  ])
  if (box.part !== '') out.set('part', box.part)
  if (!blank(box.purpose)) out.set('purpose', box.purpose)
  if (box.components.length > 0) out.set('components', box.components)
  if (box.owner !== '') out.set('owner', box.owner)
  if (box.links.length > 0) out.set('links', linksToPlain(box.links))
  if (!blank(box.notes)) out.set('notes', box.notes)
  if (box.parent !== null) out.set('parent', box.parent)
  out.set('at', box.at)
  out.set('size', box.size)
  if (box.color !== null) out.set('color', box.color)
  if (box.border !== 'solid') out.set('border', box.border)
  if (box.ref !== null) {
    const ref = new Map<string, unknown>([['type', box.ref.type]])
    if (box.ref.type !== 'mcu') ref.set('id', box.ref.id)
    out.set('ref', ref)
  }
  if (box.offboard) out.set('offboard', true)
  if (box.board !== null) out.set('board', box.board)
  return out
}

function noteToPlain(note: ArchNote): Map<string, unknown> {
  const out = new Map<string, unknown>([['id', note.id]])
  if (!blank(note.text)) out.set('text', note.text)
  if (note.parent !== null) out.set('parent', note.parent)
  out.set('at', note.at)
  out.set('size', note.size)
  return out
}

function lineToPlain(line: ArchLine): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['id', line.id],
    ['from', line.from],
  ])
  if (line.from_side !== null) out.set('from_side', line.from_side)
  out.set('to', line.to)
  if (line.to_side !== null) out.set('to_side', line.to_side)
  if (line.label !== '') out.set('label', line.label)
  if (line.kind !== null) out.set('kind', line.kind)
  if (line.arrows !== 'none') out.set('arrows', line.arrows)
  if (line.style !== 'solid') out.set('style', line.style)
  if (line.connection !== null) out.set('connection', line.connection)
  return out
}

function architectureToPlain(architecture: Architecture): Map<string, unknown> {
  const out = new Map<string, unknown>()
  if (architecture.frame !== null) out.set('frame', architecture.frame)
  if (architecture.legend.length > 0) {
    out.set(
      'legend',
      architecture.legend.map(
        (entry) =>
          new Map([
            ['color', entry.color],
            ['label', entry.label],
          ]),
      ),
    )
  }
  if (architecture.boxes.length > 0) out.set('boxes', architecture.boxes.map(boxToPlain))
  if (architecture.notes.length > 0) out.set('notes', architecture.notes.map(noteToPlain))
  if (architecture.lines.length > 0) out.set('lines', architecture.lines.map(lineToPlain))
  return out
}

function items(node: unknown): unknown[] {
  return isSeq(node) ? node.items : []
}

function setFlow(node: unknown): void {
  if (isMap(node) || isSeq(node)) node.flow = true
}

/** Canonical text for a board: fixed key order, empty optional fields left out, schema modeline first. */
export function stringifyBoard(board: Board): string {
  const plain = new Map<string, unknown>([
    ['schema', board.schema],
    ['id', board.id],
    ['name', board.name],
    ['team', board.team],
    [
      'mcu',
      board.mcu === null
        ? null
        : new Map([
            ['ref', board.mcu.ref],
            ['pin_data', board.mcu.pin_data],
          ]),
    ],
    ['buses', board.buses.map(busToPlain)],
    ['devices', board.devices.map(deviceToPlain)],
    ['pins', board.pins.map(directPinToPlain)],
  ])
  // Left out when empty, so configs written before connections existed stay byte-identical.
  if (board.connections.length > 0) plain.set('connections', board.connections.map(boardConnectionToPlain))
  // Likewise: a board without a diagram is written exactly as before diagrams existed.
  if (!isEmptyArchitecture(board.architecture)) plain.set('architecture', architectureToPlain(board.architecture))

  const doc = new Document(plain)
  const root = doc.contents as YAMLMap
  // Short, table-like collections are written on one line each.
  for (const bus of items(root.get('buses', true))) {
    if (isMap(bus)) setFlow(bus.get('pins', true))
  }
  for (const device of items(root.get('devices', true))) {
    if (!isMap(device)) continue
    items(device.get('links', true)).forEach(setFlow)
    items(device.get('pins', true)).forEach(setFlow)
  }
  items(root.get('pins', true)).forEach(setFlow)
  items(root.get('connections', true)).forEach(setFlow)
  const architecture = root.get('architecture', true)
  if (isMap(architecture)) {
    // Geometry on one line each, so moving or resizing something is a one-line diff.
    setFlow(architecture.get('frame', true))
    items(architecture.get('legend', true)).forEach(setFlow)
    for (const key of ['boxes', 'notes']) {
      for (const item of items(architecture.get(key, true))) {
        if (!isMap(item)) continue
        setFlow(item.get('at', true))
        setFlow(item.get('size', true))
        setFlow(item.get('ref', true))
        items(item.get('links', true)).forEach(setFlow)
      }
    }
    items(architecture.get('lines', true)).forEach(setFlow)
  }

  return `${MODELINE}\n${doc.toString({ lineWidth: 0, indent: 2 })}`
}

export interface YamlComment {
  line: number
  text: string
}

/** Comments in the file other than the modeline on line 1. The canonical writer cannot keep them. */
export function findComments(text: string): YamlComment[] {
  const comments: YamlComment[] = []
  let offset = 0
  let line = 1
  let nextIsScalar = false
  for (const token of new Lexer().lex(text)) {
    // Zero-width markers the lexer inserts; they are not part of the source.
    if (token === '\x02' || token === '\x18') continue
    if (token === '\x1f') {
      nextIsScalar = true
      continue
    }
    if (!nextIsScalar && token.startsWith('#')) {
      const isModeline = line === 1 && offset === 0 && token.trimEnd() === MODELINE
      if (!isModeline) comments.push({ line, text: token.trimEnd() })
    }
    nextIsScalar = false
    offset += token.length
    for (const char of token) if (char === '\n') line++
  }
  return comments
}

export interface FormatReport {
  canonical: boolean
  comments: YamlComment[]
  /** What the canonical writer produces for this file. Null when the file does not parse. */
  expected: string | null
}

export function checkFormat(text: string): FormatReport {
  const parsed = parseBoardYaml(text)
  const comments = findComments(text)
  if (!parsed.board) return { canonical: false, comments, expected: null }
  const expected = stringifyBoard(parsed.board)
  return { canonical: expected === text, comments, expected }
}

/** Parse a hand-written MCU definition (pin-data/custom/<id>.yaml) into the normalised shape. */
export function parseCustomMcuYaml(text: string): McuDef {
  const result = CustomMcuSchema.safeParse(parseYamlText(text))
  if (!result.success) throw new Error(formatSchemaErrors(result.error).join('; '))
  const custom = result.data
  return {
    ref: custom.ref,
    family: custom.family,
    line: custom.line,
    package: custom.package,
    core: custom.core,
    source: { kind: 'custom' },
    pins: custom.pins.map((pin) => ({
      id: pin.type === 'io' ? (shortPinId(pin.name) ?? pin.name) : pin.name,
      name: pin.name,
      position: pin.position,
      type: pin.type,
      gpio: pin.type === 'io',
      signals: pin.signals.map((signal) => (typeof signal === 'string' ? { name: signal } : signal)),
    })),
  }
}
