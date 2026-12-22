// Design checks on one board. They cover physical consistency only: whether the
// wiring described is possible on the chosen MCU. What a device is for, or how
// important it is, is not this tool's business.

import { validateArchitecture } from './architecture'
import { hasChipSelect } from './device'
import { COUNTED_KINDS, KINDS, signalName, type BusKind } from './protocols'
import { instancesOf, pinSupports, pinUsage, type McuIndex, type PinUse } from './resolve'
import type { Board } from './schema'

/** error: the wiring cannot work. warning: worth a look. open: a decision that is still to be made. */
export type Severity = 'error' | 'warning' | 'open'

export interface Issue {
  severity: Severity
  code: string
  message: string
  busId?: string
  deviceId?: string
  pin?: string
  /** Board-to-board connection the issue is about. */
  connectionId?: string
  /** Box or note of the architecture diagram the issue is about. */
  boxId?: string
  /** Line of the architecture diagram the issue is about. */
  lineId?: string
}

export interface ValidateOptions {
  /** Pin data tag the repository currently pins. A config written against another tag gets a warning. */
  currentTag?: string
}

const BUS_PROTOCOLS: ReadonlySet<string> = new Set(COUNTED_KINDS)

function describeUse(use: PinUse): string {
  if (use.type === 'bus') return `bus ${use.busId} (${use.function})`
  if (use.type === 'device') return `device ${use.deviceId} pin ${use.pinName}`
  return `direct pin "${use.label}"`
}

function normaliseAddress(address: string): string {
  const trimmed = address.trim().toLowerCase()
  const value = /^(0x[0-9a-f]+|\d+)$/.test(trimmed) ? Number(trimmed) : NaN
  return Number.isNaN(value) ? trimmed : String(value)
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const value of values) (seen.has(value) ? repeated : seen).add(value)
  return [...repeated]
}

/**
 * Check a board against its MCU.
 * `mcu` is null when no MCU is chosen, or when the chosen one could not be loaded.
 */
export function validateBoard(board: Board, mcu: McuIndex | null, options: ValidateOptions = {}): Issue[] {
  const issues: Issue[] = []
  const add = (issue: Issue) => issues.push(issue)
  const usage = pinUsage(board)
  const mcuName = mcu?.def.ref ?? board.mcu?.ref ?? ''

  if (board.mcu === null) {
    add({ severity: 'open', code: 'no-mcu', message: 'No MCU chosen yet.' })
    if (usage.size > 0) {
      add({
        severity: 'error',
        code: 'pins-without-mcu',
        message: `${usage.size} pin${usage.size === 1 ? ' is' : 's are'} assigned but the board has no MCU to check them against.`,
      })
    }
  } else if (mcu === null) {
    add({ severity: 'error', code: 'mcu-unknown', message: `MCU ${board.mcu.ref} is not in the pin data.` })
  } else if (
    options.currentTag &&
    mcu.def.source.kind === 'st' &&
    board.mcu.pin_data !== options.currentTag
  ) {
    add({
      severity: 'warning',
      code: 'pin-data-tag',
      message: `Written against pin data ${board.mcu.pin_data}; this repository now uses ${options.currentTag}. Re-check and update mcu.pin_data.`,
    })
  }

  for (const busId of duplicates(board.buses.map((bus) => bus.id))) {
    add({ severity: 'error', code: 'duplicate-id', busId, message: `More than one bus has the id ${busId}.` })
  }
  for (const deviceId of duplicates(board.devices.map((device) => device.id))) {
    add({ severity: 'error', code: 'duplicate-id', deviceId, message: `More than one device has the id ${deviceId}.` })
  }

  // A function on a pin: does the pin exist, and can it do that?
  const checkPin = (pin: string, fn: string, where: Pick<Issue, 'busId' | 'deviceId'>, what: string) => {
    if (!mcu) return
    const mcuPin = mcu.pinById.get(pin)
    if (!mcuPin) {
      add({ severity: 'error', code: 'pin-unknown', pin, ...where, message: `${what}: ${mcuName} has no I/O pin ${pin}.` })
    } else if (!pinSupports(mcuPin, fn)) {
      add({ severity: 'error', code: 'signal-unavailable', pin, ...where, message: `${what}: ${pin} cannot be ${fn} on ${mcuName}.` })
    }
  }

  const busById = new Map(board.buses.map((bus) => [bus.id, bus]))

  for (const bus of board.buses) {
    const where = { busId: bus.id }
    const kindLabel = KINDS[bus.kind].label
    const assigned = Object.entries(bus.pins).filter((entry): entry is [string, string] => entry[1] !== null)

    if (bus.instance === null) {
      add({ severity: 'open', code: 'bus-no-instance', ...where, message: `Bus ${bus.id}: no ${kindLabel} instance chosen yet.` })
      if (assigned.length > 0) {
        add({
          severity: 'error',
          code: 'bus-pins-without-instance',
          ...where,
          message: `Bus ${bus.id}: pins are assigned but no instance is chosen, so they cannot be checked.`,
        })
      }
      continue
    }

    if (mcu && !instancesOf(mcu, bus.kind).includes(bus.instance)) {
      add({
        severity: 'error',
        code: 'instance-unknown',
        ...where,
        message: `Bus ${bus.id}: ${mcuName} has no ${kindLabel} instance ${bus.instance}.`,
      })
      continue
    }

    for (const [role, pin] of assigned) {
      checkPin(pin, signalName(bus.instance, role), where, `Bus ${bus.id} ${role}`)
    }
    for (const role of KINDS[bus.kind].expectedRoles) {
      if (!(role in bus.pins)) {
        add({ severity: 'open', code: 'role-unassigned', ...where, message: `Bus ${bus.id}: ${bus.instance} ${role} has no pin yet.` })
      }
    }
  }

  const busesByInstance = new Map<string, string[]>()
  for (const bus of board.buses) {
    if (bus.instance === null) continue
    busesByInstance.set(bus.instance, [...(busesByInstance.get(bus.instance) ?? []), bus.id])
  }
  for (const [instance, busIds] of busesByInstance) {
    if (busIds.length < 2) continue
    for (const busId of busIds) {
      add({
        severity: 'error',
        code: 'instance-reused',
        busId,
        message: `${instance} is used by ${busIds.length} buses: ${busIds.join(', ')}.`,
      })
    }
  }

  if (mcu) {
    const counts = new Map<BusKind, number>()
    for (const bus of board.buses) counts.set(bus.kind, (counts.get(bus.kind) ?? 0) + 1)
    for (const kind of COUNTED_KINDS) {
      const needed = counts.get(kind) ?? 0
      const offered = instancesOf(mcu, kind).length
      if (needed > offered) {
        add({
          severity: 'error',
          code: 'kind-over-capacity',
          message: `${needed} ${KINDS[kind].label} bus${needed === 1 ? '' : 'es'} needed, but ${mcuName} has ${offered === 0 ? 'none' : `only ${offered}`}.`,
        })
      }
    }
  }

  for (const device of board.devices) {
    const where = { deviceId: device.id }
    const bus = device.bus === null ? undefined : busById.get(device.bus)

    if (device.bus !== null && !bus) {
      add({ severity: 'error', code: 'device-bus-unknown', ...where, message: `Device ${device.id}: there is no bus ${device.bus}.` })
    } else if (bus && bus.kind !== device.protocol) {
      add({
        severity: 'error',
        code: 'device-bus-kind',
        ...where,
        message: `Device ${device.id} speaks ${device.protocol} but bus ${bus.id} is ${bus.kind}.`,
      })
    } else if (!bus && BUS_PROTOCOLS.has(device.protocol)) {
      add({ severity: 'open', code: 'device-no-bus', ...where, message: `Device ${device.id}: not on a bus yet.` })
    }

    for (const name of duplicates(device.pins.map((pin) => pin.name))) {
      add({ severity: 'error', code: 'duplicate-id', ...where, message: `Device ${device.id}: more than one pin is named ${name}.` })
    }
    for (const devicePin of device.pins) {
      if (devicePin.pin === null) {
        add({ severity: 'open', code: 'device-pin-unassigned', ...where, message: `Device ${device.id}: ${devicePin.name} has no MCU pin yet.` })
      } else {
        checkPin(devicePin.pin, devicePin.function, where, `Device ${device.id} ${devicePin.name}`)
      }
    }
    if (device.protocol === 'spi' && !hasChipSelect(device)) {
      add({ severity: 'open', code: 'spi-no-cs', ...where, message: `Device ${device.id}: no chip-select pin yet.` })
    }
  }

  const byBusAddress = new Map<string, string[]>()
  for (const device of board.devices) {
    if (device.protocol !== 'i2c' || device.bus === null || device.address === null) continue
    const key = `${device.bus}\u0000${normaliseAddress(device.address)}`
    byBusAddress.set(key, [...(byBusAddress.get(key) ?? []), device.id])
  }
  for (const [key, deviceIds] of byBusAddress) {
    if (deviceIds.length < 2) continue
    const busId = key.split('\u0000')[0]
    for (const deviceId of deviceIds) {
      add({
        severity: 'warning',
        code: 'i2c-address-clash',
        deviceId,
        message: `Devices ${deviceIds.join(', ')} have the same I2C address on bus ${busId}.`,
      })
    }
  }

  board.pins.forEach((direct) => {
    checkPin(direct.pin, direct.function, {}, `Direct pin ${direct.label || direct.pin}`)
  })

  // This board's own ends of board-to-board connections. What the other boards do is checked in system.ts.
  for (const connectionId of duplicates(board.connections.map((connection) => connection.id))) {
    add({ severity: 'error', code: 'duplicate-id', connectionId, message: `More than one entry under connections is named ${connectionId}.` })
  }
  for (const entry of board.connections) {
    if (entry.kind !== 'signal') continue
    const wired = board.pins.find((direct) => direct.connection === entry.id)
    add(
      wired
        ? {
            severity: 'warning',
            code: 'connection-entry-superseded',
            connectionId: entry.id,
            pin: wired.pin,
            message: `Connection ${entry.id} is on pin ${wired.pin}; its entry under connections is no longer needed.`,
          }
        : {
            severity: 'open',
            code: 'connection-signal-no-pin',
            connectionId: entry.id,
            message: `Connection ${entry.id}: no MCU pin chosen for this signal line yet.`,
          },
    )
  }

  for (const [pin, uses] of usage) {
    if (uses.length < 2) continue
    const list = uses.map(describeUse).join('; ')
    const first = uses[0]
    const sharedLine = uses.every((use) => use.type === 'device' && use.function === first?.function)
    add(
      sharedLine
        ? { severity: 'warning', code: 'pin-shared', pin, message: `${pin} is shared: ${list}.` }
        : { severity: 'error', code: 'pin-conflict', pin, message: `${pin} is used ${uses.length} times: ${list}.` },
    )
  }

  issues.push(...validateArchitecture(board))

  return issues
}

export function countBySeverity(issues: Issue[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { error: 0, warning: 0, open: 0 }
  for (const issue of issues) counts[issue.severity]++
  return counts
}

/** Pins that take part in an error, for highlighting on the chip. */
export function errorPins(issues: Issue[]): Set<string> {
  return new Set(issues.flatMap((issue) => (issue.severity === 'error' && issue.pin ? [issue.pin] : [])))
}
