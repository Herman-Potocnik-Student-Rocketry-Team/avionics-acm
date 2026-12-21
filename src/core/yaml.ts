// Reading and writing board configs. The writer is canonical: one board always
// produces the same text, so a file that is loaded and exported without edits
// is byte-identical and pull-request diffs show only real changes.

import { Document, Lexer, isMap, isSeq, parse as parseYamlText, type YAMLMap } from 'yaml'
import { orderRoles } from './protocols'
import { BoardSchema, CustomMcuSchema, formatSchemaErrors, type Board, type BoardConnection, type Bus, type Device, type DirectPin } from './schema'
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

function deviceToPlain(device: Device): Map<string, unknown> {
  const out = new Map<string, unknown>([
    ['id', device.id],
    ['name', device.name],
  ])
  if (device.part !== '') out.set('part', device.part)
  out.set('protocol', device.protocol)
  if (device.bus !== null) out.set('bus', device.bus)
  if (device.address !== null) out.set('address', device.address)
  if (device.links.length > 0) {
    out.set(
      'links',
      device.links.map(
        (link) =>
          new Map([
            ['label', link.label],
            ['url', link.url],
          ]),
      ),
    )
  }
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
