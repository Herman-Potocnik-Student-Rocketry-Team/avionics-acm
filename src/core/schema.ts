// The common board config format. One file per board in configs/<id>.yaml.
// The JSON Schema in schema/board.schema.json is generated from this file.

import { z } from 'zod'
import { BUS_KINDS } from './protocols'

export const SCHEMA_VERSION = 1

export const DEVICE_PROTOCOLS = ['spi', 'i2c', 'uart', 'can', 'sdmmc', 'qspi', 'usb', 'gpio', 'analog', 'other'] as const
export type DeviceProtocol = (typeof DEVICE_PROTOCOLS)[number]

export const PROTOCOL_LABELS: Record<DeviceProtocol, string> = {
  spi: 'SPI',
  i2c: 'I2C',
  uart: 'UART',
  can: 'CAN / CAN FD',
  sdmmc: 'SD / MMC',
  qspi: 'QSPI / OCTOSPI',
  usb: 'USB',
  gpio: 'GPIO only',
  analog: 'Analog',
  other: 'Other',
}

const id = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'use lowercase letters, digits and underscores, starting with a letter')
  .max(40)

const text = z.string().default('')

const connectionRef = id
  .nullable()
  .default(null)

/** Kinds of a board's end of a connection that uses no MCU pin on that board. */
export const PINLESS_KINDS = ['signal', 'power', 'rf', 'other'] as const
export type PinlessKind = (typeof PINLESS_KINDS)[number]

export const BusSchema = z.strictObject({
  id: id.describe('Unique within the board. Devices refer to the bus by this id.'),
  kind: z.enum(BUS_KINDS),
  instance: z
    .string()
    .min(1)
    .nullable()
    .default(null)
    .describe('MCU peripheral instance, e.g. SPI1. Leave out while only the need for a bus is known.'),
  label: text,
  connection: connectionRef.describe(
    'Name of the board-to-board connection this bus is this board\'s end of. Ends on other boards with the same name are the same connection.',
  ),
  pins: z
    .record(z.string().min(1), z.string().min(1).nullable())
    .default({})
    .describe('Role to MCU pin, e.g. SCK: PA5. null marks a role as deliberately not connected.'),
  notes: text,
})

export const DevicePinSchema = z.strictObject({
  name: z.string().min(1).describe('Pin name on the device, e.g. CS or INT1.'),
  pin: z.string().min(1).nullable().default(null).describe('MCU pin it connects to. Leave out until decided.'),
  function: z.string().min(1).describe('GPIO_Input, GPIO_Output, GPIO_EXTI, GPIO_Analog, or an ST signal name such as TIM3_CH3.'),
})

export const LinkSchema = z.strictObject({
  label: z.string().min(1),
  url: z.string().min(1),
})

export const DeviceSchema = z.strictObject({
  id: id.describe('Unique within the board.'),
  name: z.string().min(1),
  part: text.describe('Part number, free text.'),
  protocol: z.enum(DEVICE_PROTOCOLS),
  bus: id.nullable().default(null).describe('Id of the bus this device is on.'),
  address: z.string().min(1).nullable().default(null).describe('Bus address where relevant, e.g. "0x48" for I2C.'),
  links: z.array(LinkSchema).default([]),
  pins: z.array(DevicePinSchema).default([]).describe('Device lines to the MCU besides the shared bus lines, e.g. chip-select and interrupts.'),
  notes: text,
})

export const DirectPinSchema = z.strictObject({
  pin: z.string().min(1).describe('MCU pin, e.g. PB0.'),
  function: z.string().min(1).describe('GPIO_Input, GPIO_Output, GPIO_EXTI, GPIO_Analog, or an ST signal name such as TIM3_CH3.'),
  label: text,
  connection: connectionRef.describe('Name of the board-to-board signal line this pin is this board\'s end of.'),
  notes: text,
})

export const BoardConnectionSchema = z.strictObject({
  id: id.describe('Name of the connection, shared with the other boards on it.'),
  kind: z.enum(PINLESS_KINDS).describe('signal: a line whose MCU pin is not chosen yet. power, rf, other: no MCU pin is involved.'),
  notes: text,
})

export const McuRefSchema = z.strictObject({
  ref: z.string().min(1).describe('ST RefName such as STM32H753ZITx, or custom:<id> for a definition in pin-data/custom/.'),
  pin_data: z.string().min(1).describe('Pin data tag the config was written against, or "custom".'),
})

export const BoardSchema = z.strictObject({
  schema: z.literal(SCHEMA_VERSION),
  id: id.describe('Must equal the file name without .yaml.'),
  name: z.string().min(1),
  team: z.string().min(1),
  mcu: McuRefSchema.nullable().describe('null while the MCU is undecided.'),
  buses: z.array(BusSchema).describe('Peripheral buses the board needs or has assigned.'),
  devices: z.array(DeviceSchema).describe('Sensors, radios, memories and other parts wired to the MCU.'),
  pins: z.array(DirectPinSchema).describe('MCU pins used directly, not through a device.'),
  connections: z
    .array(BoardConnectionSchema)
    .default([])
    .describe('Ends of board-to-board connections that use no MCU pin on this board: power rails, RF links, and signal lines whose pin is not chosen yet.'),
})

export type Bus = z.infer<typeof BusSchema>
export type DevicePin = z.infer<typeof DevicePinSchema>
export type DeviceLink = z.infer<typeof LinkSchema>
export type Device = z.infer<typeof DeviceSchema>
export type DirectPin = z.infer<typeof DirectPinSchema>
export type BoardConnection = z.infer<typeof BoardConnectionSchema>
export type McuRef = z.infer<typeof McuRefSchema>
export type Board = z.infer<typeof BoardSchema>

/** Hand-written MCU definition for parts that ST's data does not cover. */
export const CustomMcuSchema = z.strictObject({
  ref: z.string().regex(/^custom:[a-z0-9][a-z0-9_-]*$/, 'must be custom:<id> in lowercase'),
  family: z.string().default('custom'),
  line: text,
  package: z.string().min(1),
  core: text,
  pins: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        position: z.union([z.string().min(1), z.number().int().positive()]).transform(String),
        type: z.enum(['io', 'power', 'reset', 'boot', 'mono', 'nc', 'other']).default('io'),
        signals: z
          .array(z.union([z.string().min(1), z.strictObject({ name: z.string().min(1), af: z.number().int().optional() })]))
          .default([]),
      }),
    )
    .min(1),
})

export function emptyBoard(boardId: string, name: string, team: string): Board {
  return { schema: SCHEMA_VERSION, id: boardId, name, team, mcu: null, buses: [], devices: [], pins: [], connections: [] }
}

/** One readable line per schema problem, with the path to it. */
export function formatSchemaErrors(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('')
    return `${path.replace(/^\./, '') || '(file)'}: ${issue.message}`
  })
}
