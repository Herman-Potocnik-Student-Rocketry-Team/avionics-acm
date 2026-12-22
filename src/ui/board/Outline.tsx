import { useState } from 'react'
import { BUS_KINDS, KINDS, type BusKind } from '../../core/protocols'
import { usedPinCount } from '../../core/resolve'
import { attachableBuses, CONNECTION_KIND_LABELS, type Connection, type ConnectionMember } from '../../core/system'
import { addBus, addDevice, joinConnection } from '../../state/actions'
import { useAllBoardStatuses, useSystem, type BoardStatus } from '../../state/hooks'
import { useStore, type Selection } from '../../state/store'
import { kindColor } from '../overview/kinds'
import { NewConnectionDialog } from '../overview/NewConnectionDialog'
import { busColors } from './colors'
import { McuPicker } from './McuPicker'

/** The dialog needs every board; it is only mounted while open, so the board tab does not load them otherwise. */
function NewConnectionFromBoard({ boardId, existing, onClose }: { boardId: string; existing: Connection[]; onClose: () => void }) {
  const statuses = useAllBoardStatuses()
  return <NewConnectionDialog statuses={statuses} existing={existing} presetBoardIds={[boardId]} onClose={onClose} onCreated={onClose} />
}

export function Outline({ boardId, status, selection }: { boardId: string; status: BoardStatus; selection: Selection }) {
  const select = useStore((state) => state.select)
  const [picker, setPicker] = useState(false)
  const [naming, setNaming] = useState(false)
  const system = useSystem()
  const board = status.board
  if (!board) return null

  // This board's ends of board-to-board connections, and the connections it could still join.
  const ends = system.connections.flatMap((connection) =>
    connection.members.filter((member) => member.boardId === boardId).map((member) => ({ connection, member })),
  )
  const joinable = system.connections.filter((connection) => !connection.boardIds.includes(boardId))
  const nameOf = (id: string) => system.boards.find((candidate) => candidate.id === id)?.name ?? id
  const endSelection = (connection: Connection, member: ConnectionMember): Selection =>
    member.end.type === 'bus'
      ? { type: 'bus', busId: member.end.busId }
      : member.end.type === 'pin'
        ? { type: 'pin', pin: member.end.pin }
        : { type: 'connection', connectionId: connection.id }
  const sameSelection = (a: Selection, b: Selection) => JSON.stringify(a) === JSON.stringify(b)
  const join = (connection: Connection) => {
    // A single bus of the right kind that is not on a connection yet is taken to be the end; otherwise a new need is added.
    const buses = attachableBuses(board, connection.kind)
    joinConnection(boardId, connection.id, connection.kind, buses.length === 1 ? (buses[0]?.id ?? null) : null)
  }

  const colors = busColors(board.buses)
  const used = usedPinCount(board)
  const total = status.mcu?.ioCount ?? 0
  const loose = board.devices.filter((device) => !board.buses.some((bus) => bus.id === device.bus))
  const isBus = (busId: string) => selection?.type === 'bus' && selection.busId === busId
  const isDevice = (deviceId: string) => selection?.type === 'device' && selection.deviceId === deviceId

  const deviceItem = (device: (typeof board.devices)[number], nested: boolean) => (
    <li key={device.id}>
      <button
        type="button"
        className={nested ? 'outline-item outline-sub' : 'outline-item'}
        aria-current={isDevice(device.id)}
        onClick={() => select(boardId, { type: 'device', deviceId: device.id })}
      >
        <span className="grow truncate">{device.name}</span>
        <span className="small muted truncate">{device.part}</span>
      </button>
    </li>
  )

  return (
    <nav className="panel panel-left" aria-label="Board contents">
      <div className="panel-section">
        <button type="button" className="outline-item" style={{ margin: '0 -0.5rem', width: 'calc(100% + 1rem)' }} aria-current={selection === null} onClick={() => select(boardId, null)}>
          <span className="grow">
            <span className="panel-heading">{board.name}</span>
            <br />
            <span className="small muted">{board.team}</span>
          </span>
        </button>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">MCU</span>
          <button type="button" className="btn btn-sm" onClick={() => setPicker(true)}>
            {board.mcu ? 'Change' : 'Choose MCU'}
          </button>
        </div>
        {board.mcu ? (
          <>
            <div className="mono" style={{ fontSize: '0.875rem' }}>
              {board.mcu.ref}
            </div>
            {status.mcu && (
              <>
                <div className="small muted">
                  {status.mcu.def.package} · {used} of {total} I/O pins used
                </div>
                <div className="meter" style={{ marginTop: '0.5rem' }}>
                  <div style={{ width: `${total ? Math.min(100, (used / total) * 100) : 0}%` }} />
                </div>
              </>
            )}
          </>
        ) : (
          <div className="empty">Undecided. List the buses and devices the board needs first if you like.</div>
        )}
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Buses</span>
          <select
            className="select input-sm"
            style={{ width: 'auto' }}
            aria-label="Add a bus"
            value=""
            onChange={(event) => event.target.value && addBus(boardId, event.target.value as BusKind)}
          >
            <option value="">+ Bus</option>
            {BUS_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KINDS[kind].label}
              </option>
            ))}
          </select>
        </div>
        {board.buses.length === 0 && <div className="empty">No buses yet. Add the ones this board needs: SPI, I2C, UART, CAN.</div>}
        <ul className="outline-list">
          {board.buses.map((bus) => (
            <li key={bus.id}>
              <button type="button" className="outline-item" aria-current={isBus(bus.id)} onClick={() => select(boardId, { type: 'bus', busId: bus.id })}>
                <i className="swatch" style={{ background: colors.get(bus.id)?.fill }} />
                <span className="grow truncate">{bus.label || bus.id}</span>
                <span className="mono muted">{bus.instance ?? KINDS[bus.kind].label}</span>
              </button>
              <ul className="outline-list" style={{ margin: 0 }}>
                {board.devices.filter((device) => device.bus === bus.id).map((device) => deviceItem(device, true))}
              </ul>
            </li>
          ))}
        </ul>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Devices</span>
          <button type="button" className="btn btn-sm" onClick={() => addDevice(boardId)}>
            + Device
          </button>
        </div>
        {board.devices.length === 0 && <div className="empty">No devices yet. Add sensors, radios, memories and what they connect to.</div>}
        {board.devices.length > 0 && loose.length === 0 && <div className="empty">All devices are on a bus.</div>}
        <ul className="outline-list">{loose.map((device) => deviceItem(device, false))}</ul>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Direct pins</span>
        </div>
        {board.pins.length === 0 && <div className="empty">LEDs, PWM, debug and other pins used on their own. Select a pin on the chip to add one.</div>}
        <ul className="outline-list">
          {board.pins.map((direct) => (
            <li key={direct.pin}>
              <button
                type="button"
                className="outline-item"
                aria-current={selection?.type === 'pin' && selection.pin === direct.pin}
                onClick={() => select(boardId, { type: 'pin', pin: direct.pin })}
              >
                <span className="mono">{direct.pin}</span>
                <span className="grow truncate">{direct.label || direct.function}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Connections</span>
          <select
            className="select input-sm"
            style={{ width: 'auto', maxWidth: '9.5rem' }}
            aria-label="Add a connection to other boards"
            value=""
            onChange={(event) => {
              if (event.target.value === '+') setNaming(true)
              else {
                const connection = joinable.find((candidate) => candidate.id === event.target.value)
                if (connection) join(connection)
              }
            }}
          >
            <option value="">+ Connection</option>
            {joinable.map((connection) => (
              <option key={connection.id} value={connection.id}>
                Join {connection.id} · {connection.boardIds.map(nameOf).join(', ')}
              </option>
            ))}
            <option value="+">New connection…</option>
          </select>
        </div>
        {ends.length === 0 && <div className="empty">Buses, signal lines, power rails and RF links that run to other boards.</div>}
        <ul className="outline-list">
          {ends.map(({ connection, member }, index) => {
            const target = endSelection(connection, member)
            const via = member.end.type === 'bus' ? `bus ${member.end.busId}` : member.end.type === 'pin' ? member.end.pin : CONNECTION_KIND_LABELS[member.kind]
            return (
              <li key={`${connection.id}/${index}`}>
                <button type="button" className="outline-item" aria-current={sameSelection(selection, target)} onClick={() => select(boardId, target)}>
                  <i className="swatch" style={{ background: kindColor(connection.kind).fill, borderRadius: '9999px' }} />
                  <span className="mono grow truncate">{connection.id}</span>
                  <span className="small muted truncate">{via}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {picker && <McuPicker boardId={boardId} current={board.mcu?.ref ?? null} onClose={() => setPicker(false)} />}
      {naming && <NewConnectionFromBoard boardId={boardId} existing={system.connections} onClose={() => setNaming(false)} />}
    </nav>
  )
}
