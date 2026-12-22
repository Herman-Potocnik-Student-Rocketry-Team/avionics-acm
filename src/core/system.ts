// Connections between boards. A connection has no file of its own: each board
// names the connections it is on, and ends with the same name on different
// boards are the same connection, like net labels across schematic sheets.
//
// As everywhere in this tool, the checks cover physical consistency only.

import { BUS_KINDS, KINDS, type BusKind } from './protocols'
import type { Board } from './schema'
import type { Issue } from './validate'

/** A bus kind, or one of the kinds that need no MCU peripheral. `other` belongs to both. */
export type ConnectionKind = BusKind | 'signal' | 'power' | 'rf'

/** Order in which kinds are listed: buses between MCUs first, then single lines, power, RF. */
export const CONNECTION_KINDS: readonly ConnectionKind[] = ['can', 'uart', 'spi', 'i2c', 'usb', 'sdmmc', 'qspi', 'signal', 'power', 'rf', 'other']

export const CONNECTION_KIND_LABELS: Record<ConnectionKind, string> = {
  can: KINDS.can.label,
  uart: KINDS.uart.label,
  spi: KINDS.spi.label,
  i2c: KINDS.i2c.label,
  usb: KINDS.usb.label,
  sdmmc: KINDS.sdmmc.label,
  qspi: KINDS.qspi.label,
  signal: 'Signal line',
  power: 'Power rail',
  rf: 'RF link',
  other: 'Other',
}

/** True for kinds whose end on a board is a bus on an MCU peripheral. */
export function isBusConnectionKind(kind: ConnectionKind): kind is Exclude<BusKind, 'other'> {
  return kind !== 'other' && (BUS_KINDS as readonly string[]).includes(kind)
}

/** Buses of a board that are not on any connection yet and could be its end of one of `kind`. */
export function attachableBuses(board: Board, kind: ConnectionKind): Board['buses'] {
  return isBusConnectionKind(kind) ? board.buses.filter((bus) => bus.kind === kind && bus.connection === null) : []
}

/** How one board is attached to a connection. */
export type ConnectionEnd =
  | {
      type: 'bus'
      busId: string
      label: string
      instance: string | null
      /** Role and pin, in the order the config lists them. A null pin is deliberately not connected. */
      pins: [role: string, pin: string | null][]
      /** Names of the devices on that bus, e.g. the transceiver. */
      devices: string[]
      notes: string
    }
  | { type: 'pin'; pin: string; function: string; label: string; notes: string }
  /** Listed under the board's `connections`: no MCU pin on this board (yet). */
  | { type: 'entry'; notes: string }

export interface ConnectionMember {
  boardId: string
  boardName: string
  team: string
  kind: ConnectionKind
  end: ConnectionEnd
}

export interface Connection {
  id: string
  /** The kind its members agree on. When they disagree, the first member's. */
  kind: ConnectionKind
  /** True when members disagree on the kind. */
  mixed: boolean
  members: ConnectionMember[]
  /** Boards on the connection, each once, in the order the boards were given. */
  boardIds: string[]
}

/** Every connection named by any of the boards, ordered by kind and then name. */
export function buildConnections(boards: Board[]): Connection[] {
  const byId = new Map<string, ConnectionMember[]>()
  const add = (id: string, member: ConnectionMember) => {
    const list = byId.get(id)
    if (list) list.push(member)
    else byId.set(id, [member])
  }

  for (const board of boards) {
    const who = { boardId: board.id, boardName: board.name, team: board.team }
    for (const bus of board.buses) {
      if (bus.connection === null) continue
      add(bus.connection, {
        ...who,
        kind: bus.kind,
        end: {
          type: 'bus',
          busId: bus.id,
          label: bus.label,
          instance: bus.instance,
          pins: Object.entries(bus.pins),
          devices: board.devices.filter((device) => device.bus === bus.id).map((device) => device.name),
          notes: bus.notes,
        },
      })
    }
    for (const direct of board.pins) {
      if (direct.connection === null) continue
      add(direct.connection, {
        ...who,
        kind: 'signal',
        end: { type: 'pin', pin: direct.pin, function: direct.function, label: direct.label, notes: direct.notes },
      })
    }
    for (const entry of board.connections) {
      add(entry.id, { ...who, kind: entry.kind, end: { type: 'entry', notes: entry.notes } })
    }
  }

  const connections = [...byId].map(([id, members]): Connection => {
    // `other` says nothing about what the wires carry, so it agrees with any kind.
    const kinds = [...new Set(members.map((member) => member.kind).filter((kind) => kind !== 'other'))]
    return {
      id,
      kind: kinds[0] ?? 'other',
      mixed: kinds.length > 1,
      members,
      boardIds: [...new Set(members.map((member) => member.boardId))],
    }
  })
  const rank = (kind: ConnectionKind) => CONNECTION_KINDS.indexOf(kind)
  return connections.sort((a, b) => rank(a.kind) - rank(b.kind) || a.id.localeCompare(b.id))
}

/** Every board-to-board connection the board has an end on. */
export function connectionIdsOf(board: Board): Set<string> {
  return new Set([
    ...board.buses.flatMap((bus) => bus.connection ?? []),
    ...board.pins.flatMap((pin) => pin.connection ?? []),
    ...board.connections.map((entry) => entry.id),
  ])
}

/** An issue that involves more than one board, attributed to one of them. */
export interface SystemIssue extends Issue {
  boardId: string
}

function where(member: ConnectionMember): Pick<Issue, 'busId' | 'pin'> {
  if (member.end.type === 'bus') return { busId: member.end.busId }
  if (member.end.type === 'pin') return { pin: member.end.pin }
  return {}
}

/**
 * Checks across boards. Each issue is repeated for every board it concerns, so it
 * shows up in that board's own list and, in CI, under that board's file.
 */
export function validateSystem(boards: Board[]): SystemIssue[] {
  const issues: SystemIssue[] = []

  for (const connection of buildConnections(boards)) {
    const { id, members, boardIds } = connection
    // One line per board: its first end stands for it.
    const firstOf = boardIds.map((boardId) => members.find((member) => member.boardId === boardId)!)

    if (connection.mixed) {
      // "CAN / CAN FD on fc, rfc; UART on ground": which boards hold which kind of end.
      const kinds = [...new Set(members.map((member) => member.kind))].filter((kind) => kind !== 'other')
      const boardsByKind = kinds
        .map((kind) => {
          const on = [...new Set(members.filter((member) => member.kind === kind).map((member) => member.boardId))]
          return `${CONNECTION_KIND_LABELS[kind]} on ${on.join(', ')}`
        })
        .join('; ')
      for (const member of firstOf) {
        issues.push({
          severity: 'error',
          code: 'connection-kind-mismatch',
          boardId: member.boardId,
          connectionId: id,
          ...where(member),
          message: `Connection ${id}: its ends are not the same kind (${boardsByKind}).`,
        })
      }
    }

    if (boardIds.length === 1) {
      const member = firstOf[0]!
      issues.push({
        severity: 'open',
        code: 'connection-single',
        boardId: member.boardId,
        connectionId: id,
        ...where(member),
        message: `Connection ${id}: no other board is on it yet.`,
      })
    }

    if (!connection.mixed && connection.kind === 'uart' && boardIds.length > 2) {
      for (const member of firstOf) {
        issues.push({
          severity: 'warning',
          code: 'connection-uart-multi',
          boardId: member.boardId,
          connectionId: id,
          ...where(member),
          message: `Connection ${id} joins ${boardIds.length} boards (${boardIds.join(', ')}); a UART normally joins two.`,
        })
      }
    }
  }

  // An off-board box can say which board it stands for. Whether that board exists is only known here.
  const known = new Set(boards.map((board) => board.id))
  for (const board of boards) {
    for (const box of board.architecture.boxes) {
      if (!box.offboard || box.board === null) continue
      if (box.board === board.id) {
        issues.push({ severity: 'warning', code: 'arch-board-unknown', boardId: board.id, boxId: box.id, message: `Architecture box ${box.id}: it is off-board but stands for this board itself.` })
      } else if (!known.has(box.board)) {
        issues.push({ severity: 'warning', code: 'arch-board-unknown', boardId: board.id, boxId: box.id, message: `Architecture box ${box.id}: there is no board ${box.board} for it to stand for.` })
      }
    }
  }

  return issues
}

/**
 * The cross-board issues a proposal for one board will meet in CI. A proposal changes
 * one file, so it is checked against the other boards as they are published, not
 * against drafts of them that only exist in someone's browser.
 */
export function validateProposal(board: Board, publishedOthers: Board[]): SystemIssue[] {
  const others = publishedOthers.filter((other) => other.id !== board.id)
  return validateSystem([board, ...others]).filter((issue) => issue.boardId === board.id)
}
