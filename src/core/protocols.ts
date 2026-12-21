// ST's data lists which signals a pin offers, but not which signals make up a bus.
// This hand-maintained table supplies that: per bus kind, how to recognise its
// peripheral instances from signal names and which roles a bus normally needs.

export const BUS_KINDS = ['spi', 'i2c', 'uart', 'can', 'sdmmc', 'qspi', 'usb', 'other'] as const
export type BusKind = (typeof BUS_KINDS)[number]

export interface KindInfo {
  label: string
  /** Matches `<instance>_<role>`; group 1 is the instance, group 2 the role. Null for the catch-all kind. */
  pattern: RegExp | null
  /** Roles a bus of this kind is expected to wire. Others can be added per bus. */
  expectedRoles: readonly string[]
}

export const KINDS: Record<BusKind, KindInfo> = {
  spi: { label: 'SPI', pattern: /^(SPI\d+)_(.+)$/, expectedRoles: ['SCK', 'MISO', 'MOSI'] },
  i2c: { label: 'I2C', pattern: /^(I2C\d+)_(.+)$/, expectedRoles: ['SCL', 'SDA'] },
  uart: { label: 'UART', pattern: /^((?:USART|UART|LPUART)\d+)_(.+)$/, expectedRoles: ['TX', 'RX'] },
  can: { label: 'CAN / CAN FD', pattern: /^((?:FDCAN|CAN)\d*)_(.+)$/, expectedRoles: ['TX', 'RX'] },
  sdmmc: { label: 'SD / MMC', pattern: /^(SDMMC\d+|SDIO)_(.+)$/, expectedRoles: ['CK', 'CMD', 'D0'] },
  qspi: {
    label: 'QSPI / OCTOSPI',
    pattern: /^(QUADSPI\d*|OCTOSPIM_P\d+|OCTOSPI\d+|XSPIM_P\d+|XSPI\d+)_(.+)$/,
    expectedRoles: [],
  },
  usb: { label: 'USB', pattern: /^(USB(?:_OTG_FS|_OTG_HS|_DRD_FS)?\d*)_(.+)$/, expectedRoles: ['DM', 'DP'] },
  other: { label: 'Other peripheral', pattern: null, expectedRoles: [] },
}

/** Bus kinds the fit check counts. `other` has no fixed set of instances. */
export const COUNTED_KINDS = BUS_KINDS.filter((kind) => kind !== 'other')

export const GPIO_FUNCTIONS = ['GPIO_Input', 'GPIO_Output', 'GPIO_EXTI', 'GPIO_Analog'] as const
export type GpioFunction = (typeof GPIO_FUNCTIONS)[number]

export function isGpioFunction(value: string): value is GpioFunction {
  return (GPIO_FUNCTIONS as readonly string[]).includes(value)
}

export interface SplitSignal {
  kind: BusKind
  instance: string
  role: string
}

/** Split an ST signal name into peripheral instance and role: SPI1_SCK -> spi, SPI1, SCK. */
export function splitSignal(name: string): SplitSignal | null {
  for (const kind of COUNTED_KINDS) {
    const match = KINDS[kind].pattern?.exec(name)
    if (match?.[1] && match[2]) return { kind, instance: match[1], role: match[2] }
  }
  const generic = /^([^_]+)_(.+)$/.exec(name)
  if (generic?.[1] && generic[2]) return { kind: 'other', instance: generic[1], role: generic[2] }
  return null
}

export function signalName(instance: string, role: string): string {
  return `${instance}_${role}`
}

/** Canonical role order: the kind's expected roles first, then the rest alphabetically. */
export function orderRoles(kind: BusKind, roles: Iterable<string>): string[] {
  const expected = KINDS[kind].expectedRoles
  const all = [...new Set(roles)]
  const first = expected.filter((role) => all.includes(role))
  const rest = all.filter((role) => !expected.includes(role)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return [...first, ...rest]
}
