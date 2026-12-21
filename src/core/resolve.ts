// Lookups derived from an MCU definition and a board config: which peripheral
// instances exist, which pins can carry a signal, and what each pin is used for.

import type { McuDef, McuPin } from './mcu'
import { COUNTED_KINDS, isGpioFunction, signalName, splitSignal, type BusKind } from './protocols'
import type { Board } from './schema'
import { naturalCompare } from './util'

export interface McuIndex {
  def: McuDef
  pinById: Map<string, McuPin>
  /** Signal name to the ids of the pins that offer it. */
  pinsBySignal: Map<string, string[]>
  /** Bus kind to instance to the roles that instance has. */
  instances: Map<BusKind, Map<string, string[]>>
  ioCount: number
}

export function indexMcu(def: McuDef): McuIndex {
  const pinById = new Map<string, McuPin>()
  const pinsBySignal = new Map<string, string[]>()
  const roleSets = new Map<BusKind, Map<string, Set<string>>>()
  let ioCount = 0

  for (const pin of def.pins) {
    if (pin.type !== 'io') continue
    ioCount++
    pinById.set(pin.id, pin)
    for (const signal of pin.signals) {
      const list = pinsBySignal.get(signal.name)
      if (list) list.push(pin.id)
      else pinsBySignal.set(signal.name, [pin.id])

      const split = splitSignal(signal.name)
      if (!split) continue
      let byInstance = roleSets.get(split.kind)
      if (!byInstance) roleSets.set(split.kind, (byInstance = new Map()))
      let roles = byInstance.get(split.instance)
      if (!roles) byInstance.set(split.instance, (roles = new Set()))
      roles.add(split.role)
    }
  }

  const instances = new Map<BusKind, Map<string, string[]>>()
  for (const [kind, byInstance] of roleSets) {
    const sorted = new Map<string, string[]>()
    for (const instance of [...byInstance.keys()].sort(naturalCompare)) {
      sorted.set(instance, [...(byInstance.get(instance) ?? [])].sort(naturalCompare))
    }
    instances.set(kind, sorted)
  }
  return { def, pinById, pinsBySignal, instances, ioCount }
}

export function instancesOf(mcu: McuIndex, kind: BusKind): string[] {
  return [...(mcu.instances.get(kind)?.keys() ?? [])]
}

export function rolesOf(mcu: McuIndex, kind: BusKind, instance: string): string[] {
  return mcu.instances.get(kind)?.get(instance) ?? []
}

/** Pins that can carry `function`: a GPIO mode or an ST signal name. */
export function pinsForFunction(mcu: McuIndex, fn: string): McuPin[] {
  if (isGpioFunction(fn)) return [...mcu.pinById.values()].filter((pin) => pin.gpio)
  return (mcu.pinsBySignal.get(fn) ?? []).flatMap((pinId) => mcu.pinById.get(pinId) ?? [])
}

export function pinSupports(pin: McuPin, fn: string): boolean {
  if (pin.type !== 'io') return false
  if (isGpioFunction(fn)) return pin.gpio
  return pin.signals.some((signal) => signal.name === fn)
}

export function afOf(pin: McuPin, signal: string): number | undefined {
  return pin.signals.find((candidate) => candidate.name === signal)?.af
}

export type PinUse =
  | { type: 'bus'; busId: string; role: string; function: string; label: string }
  | { type: 'device'; deviceId: string; pinName: string; index: number; function: string; label: string }
  | { type: 'direct'; index: number; function: string; label: string }

/** Every use of every MCU pin on the board. A pin with more than one entry is contested. */
export function pinUsage(board: Board): Map<string, PinUse[]> {
  const usage = new Map<string, PinUse[]>()
  const add = (pin: string, use: PinUse) => {
    const list = usage.get(pin)
    if (list) list.push(use)
    else usage.set(pin, [use])
  }
  for (const bus of board.buses) {
    for (const [role, pin] of Object.entries(bus.pins)) {
      if (pin === null) continue
      const fn = bus.instance ? signalName(bus.instance, role) : role
      add(pin, { type: 'bus', busId: bus.id, role, function: fn, label: fn })
    }
  }
  for (const device of board.devices) {
    device.pins.forEach((devicePin, index) => {
      if (devicePin.pin === null) return
      add(devicePin.pin, {
        type: 'device',
        deviceId: device.id,
        pinName: devicePin.name,
        index,
        function: devicePin.function,
        label: `${device.name} ${devicePin.name}`,
      })
    })
  }
  board.pins.forEach((direct, index) => {
    add(direct.pin, { type: 'direct', index, function: direct.function, label: direct.label || direct.function })
  })
  return usage
}

export function usedPinCount(board: Board): number {
  return pinUsage(board).size
}

/** Buses the board declares per kind, whether or not an instance has been chosen. */
export function needsByKind(board: Board): Map<BusKind, number> {
  const needs = new Map<BusKind, number>()
  for (const bus of board.buses) needs.set(bus.kind, (needs.get(bus.kind) ?? 0) + 1)
  return needs
}

export interface KindFit {
  kind: BusKind
  needed: number
  /** Instances the MCU offers. Null when no MCU is chosen or loaded. */
  offered: number | null
  /** Instances already chosen by buses of this kind. */
  assigned: string[]
}

/** Needs against supply for each counted bus kind. */
export function fitByKind(board: Board, mcu: McuIndex | null): KindFit[] {
  const needs = needsByKind(board)
  return COUNTED_KINDS.map((kind) => ({
    kind,
    needed: needs.get(kind) ?? 0,
    offered: mcu ? instancesOf(mcu, kind).length : null,
    assigned: board.buses.flatMap((bus) => (bus.kind === kind && bus.instance ? [bus.instance] : [])).sort(naturalCompare),
  }))
}

export interface InstanceOption {
  instance: string
  /** Bus that already uses the instance, if any. */
  takenBy: string | null
  /** Of the kind's expected roles, how many still have a free pin, and how many there are. */
  freeRoles: number
  totalRoles: number
}

/** Instances a bus of `kind` could use, with how workable each still is. `forBusId` is the bus being edited. */
export function instanceOptions(
  board: Board,
  mcu: McuIndex,
  kind: BusKind,
  expectedRoles: readonly string[],
  forBusId: string | null,
): InstanceOption[] {
  const usage = pinUsage(board)
  return instancesOf(mcu, kind).map((instance) => {
    const takenBy = board.buses.find((bus) => bus.instance === instance && bus.id !== forBusId)?.id ?? null
    const roles = expectedRoles.filter((role) => mcu.pinsBySignal.has(signalName(instance, role)))
    const freeRoles = roles.filter((role) =>
      (mcu.pinsBySignal.get(signalName(instance, role)) ?? []).some((pinId) => {
        const uses = usage.get(pinId) ?? []
        return uses.every((use) => use.type === 'bus' && use.busId === forBusId)
      }),
    ).length
    return { instance, takenBy, freeRoles, totalRoles: roles.length }
  })
}
