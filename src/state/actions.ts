// Edits to a board. Each one goes through the store, so it lands in the board's draft.

import { PIN_DATA } from '../config'
import { clearLineConnection, renameLineConnection, retargetRef } from '../core/architecture'
import { applyDeviceProtocol, defaultDevicePins } from '../core/device'
import { KINDS, splitSignal, signalName, type BusKind } from '../core/protocols'
import { pinsForFunction, pinUsage, type McuIndex } from '../core/resolve'
import type { Board, BoardConnection, DeviceProtocol, PinlessKind } from '../core/schema'
import { isBusConnectionKind, type ConnectionKind } from '../core/system'
import { slugify, uniqueId } from '../core/util'
import { currentBoard, useStore, type PickTarget } from './store'

const edit = (boardId: string, recipe: (board: Board) => void) => useStore.getState().edit(boardId, recipe)
const select = useStore.getState().select

export function setMcu(boardId: string, ref: string | null): void {
  edit(boardId, (board) => {
    board.mcu = ref === null ? null : { ref, pin_data: ref.startsWith('custom:') ? 'custom' : PIN_DATA.tag }
  })
}

export function addBus(boardId: string, kind: BusKind, instance: string | null = null, pins: Record<string, string> = {}): string {
  let id = ''
  edit(boardId, (board) => {
    id = uniqueId(instance ? slugify(instance, kind) : kind, board.buses.map((bus) => bus.id))
    board.buses.push({ id, kind, instance, label: '', connection: null, pins, notes: '' })
  })
  select(boardId, { type: 'bus', busId: id })
  return id
}

export function removeBus(boardId: string, busId: string): void {
  edit(boardId, (board) => {
    board.buses = board.buses.filter((bus) => bus.id !== busId)
    for (const device of board.devices) if (device.bus === busId) device.bus = null
  })
  select(boardId, null)
}

/** Change a bus id and every reference to it: its devices, and the boxes of the diagram that are linked to it. Returns false when the new id is unusable. */
export function renameBus(boardId: string, busId: string, nextId: string): boolean {
  const board = useStore.getState().boards[boardId]
  const buses = (board?.draft ?? board?.published?.board)?.buses ?? []
  if (!/^[a-z][a-z0-9_]*$/.test(nextId) || nextId.length > 40 || buses.some((bus) => bus.id === nextId)) return false
  edit(boardId, (draft) => {
    for (const bus of draft.buses) if (bus.id === busId) bus.id = nextId
    for (const device of draft.devices) if (device.bus === busId) device.bus = nextId
    retargetRef(draft.architecture, 'bus', busId, nextId)
  })
  select(boardId, { type: 'bus', busId: nextId })
  return true
}

export function addDevice(boardId: string, busId: string | null = null): string {
  let id = ''
  edit(boardId, (board) => {
    const bus = board.buses.find((candidate) => candidate.id === busId)
    const protocol: DeviceProtocol = bus && bus.kind !== 'other' ? bus.kind : bus ? 'other' : 'spi'
    id = uniqueId('device', board.devices.map((device) => device.id))
    board.devices.push({
      id,
      name: 'New device',
      part: '',
      protocol,
      bus: bus?.id ?? null,
      address: null,
      links: [],
      pins: defaultDevicePins(protocol),
      notes: '',
    })
  })
  select(boardId, { type: 'device', deviceId: id })
  return id
}

/** Change what a device speaks. Its CS pin goes when it leaves SPI and comes when it becomes SPI. */
export function setDeviceProtocol(boardId: string, deviceId: string, protocol: DeviceProtocol): void {
  // A pin being picked for this device is addressed by its row, and the rows are about to change.
  useStore.getState().setPicking(null)
  edit(boardId, (board) => {
    const device = board.devices.find((candidate) => candidate.id === deviceId)
    if (device) applyDeviceProtocol(device, protocol)
  })
}

export function removeDevice(boardId: string, deviceId: string): void {
  edit(boardId, (board) => {
    board.devices = board.devices.filter((device) => device.id !== deviceId)
  })
  select(boardId, null)
}

export function renameDevice(boardId: string, deviceId: string, nextId: string): boolean {
  const entry = useStore.getState().boards[boardId]
  const devices = (entry?.draft ?? entry?.published?.board)?.devices ?? []
  if (!/^[a-z][a-z0-9_]*$/.test(nextId) || nextId.length > 40 || devices.some((device) => device.id === nextId)) return false
  edit(boardId, (draft) => {
    for (const device of draft.devices) if (device.id === deviceId) device.id = nextId
    // A box of the diagram that is linked to the device stays linked to it.
    retargetRef(draft.architecture, 'device', deviceId, nextId)
  })
  select(boardId, { type: 'device', deviceId: nextId })
  return true
}

/** Use a pin directly, as a GPIO or for a single signal. Replaces an existing direct use of the pin. */
export function setDirectPin(boardId: string, pinId: string, fn: string): void {
  edit(boardId, (board) => {
    const existing = board.pins.find((direct) => direct.pin === pinId)
    if (existing) existing.function = fn
    else board.pins.push({ pin: pinId, function: fn, label: '', connection: null, notes: '' })
  })
}

export function removeDirectPin(boardId: string, pinId: string): void {
  edit(boardId, (board) => {
    board.pins = board.pins.filter((direct) => direct.pin !== pinId)
  })
}

/**
 * Put a signal on a pin. A signal of a bus peripheral (SPI1_SCK) joins the bus on that
 * instance, creating it if needed; any other signal becomes a direct pin.
 */
export function assignSignalToPin(boardId: string, pinId: string, signal: string): void {
  const split = splitSignal(signal)
  if (!split || split.kind === 'other') {
    setDirectPin(boardId, pinId, signal)
    return
  }
  const entry = useStore.getState().boards[boardId]
  const existing = (entry?.draft ?? entry?.published?.board)?.buses.find((bus) => bus.instance === split.instance)
  if (existing) {
    edit(boardId, (board) => {
      const bus = board.buses.find((candidate) => candidate.id === existing.id)
      if (bus) bus.pins[split.role] = pinId
    })
    select(boardId, { type: 'bus', busId: existing.id })
  } else {
    addBus(boardId, split.kind, split.instance, { [split.role]: pinId })
  }
}

/** The function a pick target needs on the pin, or null when it cannot be resolved yet. */
export function pickFunction(board: Board, target: PickTarget): string | null {
  if (target.type === 'bus-role') {
    const bus = board.buses.find((candidate) => candidate.id === target.busId)
    return bus?.instance ? signalName(bus.instance, target.role) : null
  }
  return board.devices.find((device) => device.id === target.deviceId)?.pins[target.index]?.function ?? null
}

/** Free pins that can take the assignment in progress. */
export function pickCandidates(board: Board, mcu: McuIndex, target: PickTarget): Set<string> {
  const fn = pickFunction(board, target)
  if (!fn) return new Set()
  const usage = pinUsage(board)
  return new Set(
    pinsForFunction(mcu, fn)
      .filter((pin) => (usage.get(pin.id) ?? []).length === 0)
      .map((pin) => pin.id),
  )
}

export function applyPick(boardId: string, target: PickTarget, pinId: string): void {
  edit(boardId, (board) => {
    if (target.type === 'bus-role') {
      const bus = board.buses.find((candidate) => candidate.id === target.busId)
      if (bus) bus.pins[target.role] = pinId
    } else {
      const devicePin = board.devices.find((device) => device.id === target.deviceId)?.pins[target.index]
      if (devicePin) devicePin.pin = pinId
    }
  })
  useStore.getState().setPicking(null)
}

export function kindLabel(kind: BusKind): string {
  return KINDS[kind].label
}

/** True while an id is still the one the app made up, so it may follow the name. */
function isAutoId(id: string, stem: string, previousName: string): boolean {
  const fromName = slugify(previousName, stem)
  return id === stem || new RegExp(`^${stem}_\\d+$`).test(id) || id === fromName || new RegExp(`^${fromName}_\\d+$`).test(id)
}

/** Rename a device. Its id follows the name until someone sets the id by hand. */
export function setDeviceName(boardId: string, deviceId: string, name: string): void {
  if (name === '') return
  let nextId = deviceId
  edit(boardId, (board) => {
    const device = board.devices.find((candidate) => candidate.id === deviceId)
    if (!device) return
    if (isAutoId(device.id, 'device', device.name)) {
      nextId = uniqueId(slugify(name, 'device'), board.devices.filter((other) => other !== device).map((other) => other.id))
      device.id = nextId
      retargetRef(board.architecture, 'device', deviceId, nextId)
    }
    device.name = name
  })
  if (nextId !== deviceId) select(boardId, { type: 'device', deviceId: nextId })
}

/** Choose the peripheral instance of a bus. Clears its pins; an untouched id follows the instance (spi -> spi1). */
export function setBusInstance(boardId: string, busId: string, instance: string | null): void {
  let nextId = busId
  edit(boardId, (board) => {
    const bus = board.buses.find((candidate) => candidate.id === busId)
    if (!bus) return
    if (instance && isAutoId(bus.id, bus.kind, bus.instance ?? bus.kind)) {
      nextId = uniqueId(slugify(instance, bus.kind), board.buses.filter((other) => other !== bus).map((other) => other.id))
      for (const device of board.devices) if (device.bus === bus.id) device.bus = nextId
      bus.id = nextId
      retargetRef(board.architecture, 'bus', busId, nextId)
    }
    bus.instance = instance
    bus.pins = {}
  })
  if (nextId !== busId) select(boardId, { type: 'bus', busId: nextId })
}

// ---- Connections between boards ----

export function isValidId(text: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(text) && text.length <= 40
}

/** Turn what someone types into id characters as they type: "Avionics CAN" becomes "avionics_can". */
export function tidyId(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40)
}

/** Make a bus this board's end of a connection, or take it off with null. */
export function setBusConnection(boardId: string, busId: string, connectionId: string | null): void {
  edit(boardId, (board) => {
    const bus = board.buses.find((candidate) => candidate.id === busId)
    if (bus) bus.connection = connectionId
  })
}

/** Make a direct pin this board's end of a signal line, or take it off with null. */
export function setPinConnection(boardId: string, pinId: string, connectionId: string | null): void {
  edit(boardId, (board) => {
    const direct = board.pins.find((candidate) => candidate.pin === pinId)
    if (!direct) return
    direct.connection = connectionId
    // The pin is now the board's end of the line, so a pin-less entry for it has served its purpose.
    if (connectionId) board.connections = board.connections.filter((entry) => !(entry.id === connectionId && entry.kind === 'signal'))
  })
}

export function addConnectionEntry(boardId: string, connectionId: string, kind: PinlessKind): void {
  edit(boardId, (board) => {
    if (!board.connections.some((entry) => entry.id === connectionId)) board.connections.push({ id: connectionId, kind, notes: '' })
  })
}

export function updateConnectionEntry(boardId: string, connectionId: string, recipe: (entry: BoardConnection) => void): void {
  edit(boardId, (board) => board.connections.forEach((entry) => entry.id === connectionId && recipe(entry)))
}

/**
 * Put a board on a connection. Through `viaBusId` an existing bus becomes its end.
 * Otherwise the end is added as a need: a bus without an instance for a bus kind,
 * an entry under `connections` for the kinds that take no MCU peripheral.
 */
export function joinConnection(boardId: string, connectionId: string, kind: ConnectionKind, viaBusId: string | null = null): void {
  if (viaBusId !== null) {
    setBusConnection(boardId, viaBusId, connectionId)
    select(boardId, { type: 'bus', busId: viaBusId })
  } else if (isBusConnectionKind(kind)) {
    let id = ''
    edit(boardId, (board) => {
      id = uniqueId(kind, board.buses.map((bus) => bus.id))
      board.buses.push({ id, kind, instance: null, label: '', connection: connectionId, pins: {}, notes: '' })
    })
    select(boardId, { type: 'bus', busId: id })
  } else {
    addConnectionEntry(boardId, connectionId, kind)
    select(boardId, { type: 'connection', connectionId })
  }
}

/**
 * Take a board off a connection. A bus that this draft added and that is still an empty
 * need existed only for the connection, so it goes too. Any other bus, and any pin, stays
 * on the board and is detached: a need the team already published is theirs to remove.
 * Lines of the diagram that were tied to the connection stay as plain lines.
 */
export function leaveConnection(boardId: string, connectionId: string): void {
  const publishedBusIds = new Set(useStore.getState().boards[boardId]?.published?.board?.buses.map((bus) => bus.id) ?? [])
  edit(boardId, (board) => {
    const emptyNeed = (bus: Board['buses'][number]) =>
      !publishedBusIds.has(bus.id) &&
      bus.instance === null &&
      Object.keys(bus.pins).length === 0 &&
      bus.label === '' &&
      bus.notes === '' &&
      !board.devices.some((device) => device.bus === bus.id)
    board.buses = board.buses.filter((bus) => !(bus.connection === connectionId && emptyNeed(bus)))
    for (const bus of board.buses) if (bus.connection === connectionId) bus.connection = null
    for (const direct of board.pins) if (direct.connection === connectionId) direct.connection = null
    board.connections = board.connections.filter((entry) => entry.id !== connectionId)
    clearLineConnection(board.architecture, connectionId)
  })
  // Do not leave the board's selection pointing at something that is gone.
  const state = useStore.getState()
  const selected = state.selection[boardId]
  const board = currentBoard(state.boards[boardId])
  const gone =
    (selected?.type === 'connection' && selected.connectionId === connectionId) ||
    (selected?.type === 'bus' && !board?.buses.some((bus) => bus.id === selected.busId))
  if (gone) select(boardId, null)
}

/** Create a connection by putting each chosen board on it. */
export function createConnection(connectionId: string, kind: ConnectionKind, members: { boardId: string; viaBusId: string | null }[]): void {
  for (const member of members) joinConnection(member.boardId, connectionId, kind, member.viaBusId)
}

/** Rename a connection on every board that is on it. Returns false when the new name is unusable. */
export function renameConnection(connectionId: string, nextId: string): boolean {
  if (!isValidId(nextId)) return false
  if (nextId === connectionId) return true
  const state = useStore.getState()
  for (const boardId of state.order) {
    const board = currentBoard(state.boards[boardId])
    if (!board) continue
    const onIt =
      board.buses.some((bus) => bus.connection === connectionId) ||
      board.pins.some((direct) => direct.connection === connectionId) ||
      board.connections.some((entry) => entry.id === connectionId)
    if (!onIt) continue
    edit(boardId, (draft) => {
      for (const bus of draft.buses) if (bus.connection === connectionId) bus.connection = nextId
      for (const direct of draft.pins) if (direct.connection === connectionId) direct.connection = nextId
      // If the board already lists the new name, the renamed entry would be a duplicate.
      const already = draft.connections.some((entry) => entry.id === nextId)
      draft.connections = draft.connections.filter((entry) => !(already && entry.id === connectionId))
      for (const entry of draft.connections) if (entry.id === connectionId) entry.id = nextId
      // Lines of the diagram that are tied to the connection stay tied to it.
      renameLineConnection(draft.architecture, connectionId, nextId)
    })
    const selected = useStore.getState().selection[boardId]
    if (selected?.type === 'connection' && selected.connectionId === connectionId) select(boardId, { type: 'connection', connectionId: nextId })
  }
  return true
}

/** Give a signal line its MCU pin: the pin-less entry becomes a direct pin on the connection. */
export function assignSignalPin(boardId: string, connectionId: string, pinId: string, fn: string): void {
  edit(boardId, (board) => {
    const entry = board.connections.find((candidate) => candidate.id === connectionId)
    const existing = board.pins.find((direct) => direct.pin === pinId)
    if (existing) {
      existing.function = fn
      existing.connection = connectionId
    } else {
      board.pins.push({ pin: pinId, function: fn, label: connectionId, connection: connectionId, notes: entry?.notes ?? '' })
    }
    board.connections = board.connections.filter((candidate) => !(candidate.id === connectionId && candidate.kind === 'signal'))
  })
  select(boardId, { type: 'pin', pin: pinId })
}
