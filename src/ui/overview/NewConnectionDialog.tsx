import { useState } from 'react'
import { attachableBuses, CONNECTION_KIND_LABELS, type Connection, type ConnectionKind } from '../../core/system'
import { createConnection, isValidId, tidyId } from '../../state/actions'
import type { BoardStatus } from '../../state/hooks'
import { Dialog, Field } from '../common'

/** Kinds offered when creating a connection. SD and QSPI buses do not run between boards. */
const OFFERED: ConnectionKind[] = ['can', 'uart', 'spi', 'i2c', 'usb', 'signal', 'power', 'rf', 'other']

const EXAMPLE: Partial<Record<ConnectionKind, string>> = {
  can: 'avionics_can',
  uart: 'fc_rfc_uart',
  spi: 'fc_daq_spi',
  i2c: 'sensor_i2c',
  usb: 'debug_usb',
  signal: 'arm',
  power: 'rail_5v',
  rf: 'telemetry_rf',
  other: 'umbilical',
}

const WHAT_EACH_BOARD_GETS: Partial<Record<ConnectionKind, string>> = {
  signal: 'Each board gets the line as a need. Its team then gives it an MCU pin.',
  power: 'No MCU pin is involved. Each board just records that it is on the rail.',
  rf: 'No MCU pin is involved. Each board just records that it is on the link.',
  other: 'Each board records that it is on it, with notes.',
}

export function NewConnectionDialog({
  statuses,
  existing,
  presetBoardIds = [],
  onClose,
  onCreated,
}: {
  statuses: BoardStatus[]
  existing: Connection[]
  /** Boards that start ticked. */
  presetBoardIds?: string[]
  onClose: () => void
  onCreated: (connectionId: string) => void
}) {
  const [kind, setKind] = useState<ConnectionKind>('can')
  const [name, setName] = useState('')
  /** Board id to the bus it joins through; an empty string means a new need. */
  const [chosen, setChosen] = useState<Record<string, string>>(() => Object.fromEntries(presetBoardIds.map((boardId) => [boardId, ''])))

  const boards = statuses.flatMap((status) => status.board ?? [])
  const taken = existing.some((connection) => connection.id === name)
  const count = Object.keys(chosen).length
  const ready = isValidId(name) && !taken && count > 0

  // When a board has exactly one bus that fits, that bus is the obvious end; otherwise it gets a new need.
  const defaultVia = (boardId: string, forKind: ConnectionKind): string => {
    const board = boards.find((candidate) => candidate.id === boardId)
    const buses = board ? attachableBuses(board, forKind) : []
    return buses.length === 1 ? (buses[0]?.id ?? '') : ''
  }

  const changeKind = (next: ConnectionKind) => {
    setKind(next)
    setChosen(Object.fromEntries(Object.keys(chosen).map((boardId) => [boardId, defaultVia(boardId, next)])))
  }

  const toggle = (boardId: string, on: boolean) => {
    const next = { ...chosen }
    if (on) next[boardId] = defaultVia(boardId, kind)
    else delete next[boardId]
    setChosen(next)
  }

  return (
    <Dialog
      title="New connection between boards"
      narrow
      onClose={onClose}
      footer={
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready}
          onClick={() => {
            createConnection(
              name,
              kind,
              Object.entries(chosen).map(([boardId, busId]) => ({ boardId, viaBusId: busId || null })),
            )
            onCreated(name)
          }}
        >
          Create connection
        </button>
      }
    >
      <Field label="What it is">
        <select className="select" value={kind} onChange={(event) => changeKind(event.target.value as ConnectionKind)}>
          {OFFERED.map((option) => (
            <option key={option} value={option}>
              {CONNECTION_KIND_LABELS[option]}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label="Name"
        hint={
          taken
            ? 'A connection with this name exists. Select it in the chart to add boards to it.'
            : name !== '' && !isValidId(name)
              ? 'Must start with a letter.'
              : 'Boards are joined by this name, so it is the same in every board file.'
        }
      >
        <input className="input mono" autoFocus value={name} aria-invalid={taken || (name !== '' && !isValidId(name))} placeholder={EXAMPLE[kind]} onChange={(event) => setName(tidyId(event.target.value))} />
      </Field>
      <fieldset className="check-list">
        <legend className="field-label">Boards on it</legend>
        {boards.map((board) => {
          const buses = attachableBuses(board, kind)
          const on = board.id in chosen
          return (
            <div key={board.id} className="check-row">
              <label className="row grow">
                <input type="checkbox" checked={on} onChange={(event) => toggle(board.id, event.target.checked)} />
                <span className="truncate">{board.name}</span>
              </label>
              {on && buses.length > 0 && (
                <select className="select input-sm" style={{ width: 'auto' }} aria-label={`How ${board.name} joins`} value={chosen[board.id] ?? ''} onChange={(event) => setChosen({ ...chosen, [board.id]: event.target.value })}>
                  {buses.map((bus) => (
                    <option key={bus.id} value={bus.id}>
                      Its bus {bus.label || bus.id}
                      {bus.instance ? ` (${bus.instance})` : ''}
                    </option>
                  ))}
                  <option value="">A new bus need</option>
                </select>
              )}
            </div>
          )
        })}
      </fieldset>
      <p className="small muted">
        {WHAT_EACH_BOARD_GETS[kind] ?? `Each board gets a ${CONNECTION_KIND_LABELS[kind]} bus as a need, unless it joins through a bus it already has. Its team then chooses the instance and pins.`}{' '}
        {count === 1 ? 'With one board the connection stays an open item until another joins.' : ''} The change is a draft on each board until it is proposed.
      </p>
    </Dialog>
  )
}
