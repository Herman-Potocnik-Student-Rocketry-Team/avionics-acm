import { useEffect, useRef, useState } from 'react'
import { CONFIG_DIR } from '../../config'
import type { McuPin } from '../../core/mcu'
import { BUS_KINDS, GPIO_FUNCTIONS, KINDS, isGpioFunction, orderRoles, signalName, type BusKind } from '../../core/protocols'
import { afOf, instanceOptions, instancesOf, pinsForFunction, pinUsage, rolesOf, type McuIndex, type PinUse } from '../../core/resolve'
import { DEVICE_PROTOCOLS, PINLESS_KINDS, PROTOCOL_LABELS, type Board, type BoardConnection, type Bus, type Device, type DeviceProtocol, type PinlessKind } from '../../core/schema'
import { CONNECTION_KIND_LABELS, type ConnectionKind } from '../../core/system'
import { naturalCompare } from '../../core/util'
import {
  addBus,
  addDevice,
  assignSignalPin,
  assignSignalToPin,
  isValidId,
  leaveConnection,
  removeBus,
  removeDevice,
  removeDirectPin,
  renameBus,
  renameConnection,
  renameDevice,
  setBusConnection,
  setBusInstance,
  setDeviceName,
  setDeviceProtocol,
  setDirectPin,
  setPinConnection,
  tidyId,
  updateConnectionEntry,
} from '../../state/actions'
import { routeHref, useSystem, type BoardStatus } from '../../state/hooks'
import { useStore, type Selection } from '../../state/store'
import { Field } from '../common'

const GPIO_LABELS: Record<string, string> = {
  GPIO_Input: 'GPIO input',
  GPIO_Output: 'GPIO output',
  GPIO_EXTI: 'GPIO interrupt (EXTI)',
  GPIO_Analog: 'GPIO analog',
}

function useEdit(boardId: string) {
  const edit = useStore((state) => state.edit)
  return (recipe: (board: Board) => void) => edit(boardId, recipe)
}

/** Text field for an id: applied when the field loses focus, rejected with a message when unusable. */
function IdField({ value, onCommit, label = 'Id', hint }: { value: string; onCommit: (next: string) => boolean; label?: string; hint?: string }) {
  const [text, setText] = useState(value)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    setText(value)
    setBad(false)
  }, [value])
  return (
    <Field label={label} hint={bad ? 'Lowercase letters, digits and underscores, starting with a letter, not already used.' : hint}>
      <input
        className="input mono"
        value={text}
        aria-invalid={bad}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          if (text === value) return
          setBad(!onCommit(text))
        }}
      />
    </Field>
  )
}

/**
 * Text input for a value that may not be empty. The field itself can be emptied while
 * typing, so a name can be deleted and retyped. The stored value follows the field
 * whenever there is text. A field left empty is an edit given up: it goes back to what
 * it held when the editing started.
 */
function RequiredText({ value, onCommit, className = 'input', label }: { value: string; onCommit: (next: string) => void; className?: string; label?: string }) {
  const [text, setText] = useState(value)
  const [stored, setStored] = useState(value)
  const before = useRef(value)
  // The stored value changed (our own edit, or another row or device now shows here): show it.
  if (stored !== value) {
    setStored(value)
    setText(value)
  }
  return (
    <input
      className={className}
      aria-label={label}
      value={text}
      onFocus={() => (before.current = value)}
      onChange={(event) => {
        setText(event.target.value)
        if (event.target.value !== '') onCommit(event.target.value)
      }}
      onBlur={() => {
        if (text !== '') return
        // Deleting character by character stored each shorter name on the way; undo that too.
        setText(before.current)
        if (before.current !== value) onCommit(before.current)
      }}
    />
  )
}

function describeUse(use: PinUse): string {
  if (use.type === 'bus') return `${use.function} on bus ${use.busId}`
  if (use.type === 'device') return `${use.label} (${use.function})`
  return `${use.label === use.function ? 'Direct pin' : use.label} (${use.function})`
}

/** Options for choosing an MCU pin that can carry `fn`, flagging pins already used elsewhere. */
function PinOptions({ mcu, fn, usage, current, mine }: { mcu: McuIndex; fn: string; usage: Map<string, PinUse[]>; current: string | null; mine: (use: PinUse) => boolean }) {
  const pins = pinsForFunction(mcu, fn).sort((a, b) => naturalCompare(a.id, b.id))
  return (
    <>
      {current && !pins.some((pin) => pin.id === current) && <option value={current}>{current} · not available</option>}
      {pins.map((pin) => {
        const af = afOf(pin, fn)
        const busy = (usage.get(pin.id) ?? []).some((use) => !mine(use))
        return (
          <option key={pin.id} value={pin.id}>
            {pin.id}
            {af !== undefined ? ` · AF${af}` : ''}
            {busy ? ' · in use' : ''}
          </option>
        )
      })}
    </>
  )
}

/** The other boards on a connection, as links to their tabs. */
function AlsoOn({ boardId, connectionId }: { boardId: string; connectionId: string }) {
  const system = useSystem()
  const others = (system.connections.find((connection) => connection.id === connectionId)?.boardIds ?? []).filter((id) => id !== boardId)
  if (others.length === 0) return <div className="small muted">No other board is on it yet.</div>
  return (
    <div className="small muted">
      Also on:{' '}
      {others.map((id, index) => (
        <span key={id}>
          {index > 0 ? ', ' : ''}
          <a href={routeHref({ view: 'board', id })}>{system.boards.find((board) => board.id === id)?.name ?? id}</a>
        </span>
      ))}
    </div>
  )
}

/**
 * Chooses the board-to-board connection a bus or pin is this board's end of.
 * Existing connections are picked from a list, which is what keeps names from being mistyped.
 */
function ConnectionField({ boardId, value, kind, onChange }: { boardId: string; value: string | null; kind: ConnectionKind; onChange: (connectionId: string | null) => void }) {
  const system = useSystem()
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  useEffect(() => {
    setNaming(false)
    setName('')
  }, [value])

  const options = system.connections.filter((connection) => connection.id === value || connection.kind === kind || connection.kind === 'other')
  const nameOf = (id: string) => system.boards.find((board) => board.id === id)?.name ?? id
  const exists = system.connections.some((connection) => connection.id === name)
  const commit = () => {
    if (isValidId(name)) onChange(name)
  }

  return (
    <>
      <Field label="Connection to other boards">
        <select
          className="select"
          value={naming ? '+' : (value ?? '')}
          onChange={(event) => {
            if (event.target.value === '+') {
              setNaming(true)
            } else {
              setNaming(false)
              onChange(event.target.value || null)
            }
          }}
        >
          <option value="">None, stays on this board</option>
          {options.map((connection) => {
            const others = connection.boardIds.filter((id) => id !== boardId)
            return (
              <option key={connection.id} value={connection.id}>
                {connection.id}
                {others.length > 0 ? ` · ${others.map(nameOf).join(', ')}` : ''}
              </option>
            )
          })}
          <option value="+">New connection…</option>
        </select>
      </Field>
      {naming && (
        <>
          <div className="row">
            <input
              className="input mono"
              autoFocus
              aria-label="Name of the new connection"
              placeholder="name, e.g. avionics_can"
              value={name}
              onChange={(event) => setName(tidyId(event.target.value))}
              onKeyDown={(event) => event.key === 'Enter' && commit()}
            />
            <button type="button" className="btn" disabled={!isValidId(name)} onClick={commit}>
              Add
            </button>
          </div>
          <div className="small muted">{exists ? `${name} exists already; this board joins it.` : 'Other boards join by choosing this name from their list.'}</div>
        </>
      )}
      {value && !naming && <AlsoOn boardId={boardId} connectionId={value} />}
    </>
  )
}

/** An end that uses no MCU pin on this board: a power rail, an RF link, or a signal line still waiting for its pin. */
function ConnectionEntryInspector({ boardId, board, mcu, entry }: { boardId: string; board: Board; mcu: McuIndex | null; entry: BoardConnection }) {
  const [fn, setFn] = useState<string>('GPIO_Output')
  const [pin, setPin] = useState('')
  useEffect(() => setPin(''), [entry.id, fn])
  const usage = pinUsage(board)

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">{CONNECTION_KIND_LABELS[entry.kind]}</h2>
        <IdField label="Name" value={entry.id} hint="Renaming changes it on every board that is on it." onCommit={(next) => renameConnection(entry.id, next)} />
        <Field label="What it is">
          <select className="select" value={entry.kind} onChange={(event) => updateConnectionEntry(boardId, entry.id, (target) => void (target.kind = event.target.value as PinlessKind))}>
            {PINLESS_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {CONNECTION_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </Field>
        <AlsoOn boardId={boardId} connectionId={entry.id} />
      </div>

      {entry.kind === 'signal' && (
        <div className="panel-section stack">
          <span className="section-title">MCU pin</span>
          {!mcu ? (
            <div className="empty">Choose an MCU to give this line a pin.</div>
          ) : (
            <>
              <div className="field-grid">
                <Field label="Function">
                  <select className="select" value={fn} onChange={(event) => setFn(event.target.value)}>
                    {GPIO_FUNCTIONS.map((option) => (
                      <option key={option} value={option}>
                        {GPIO_LABELS[option]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Pin">
                  <select className="select" aria-label={`MCU pin for ${entry.id}`} value={pin} onChange={(event) => setPin(event.target.value)}>
                    <option value="">Undecided</option>
                    <PinOptions mcu={mcu} fn={fn} usage={usage} current={null} mine={() => false} />
                  </select>
                </Field>
              </div>
              <div>
                <button type="button" className="btn" disabled={!pin} onClick={() => assignSignalPin(boardId, entry.id, pin, fn)}>
                  Assign pin
                </button>
              </div>
              <div className="small muted">The line then moves to Direct pins and stays on this connection.</div>
            </>
          )}
        </div>
      )}

      <div className="panel-section stack">
        <Field label="Notes">
          <textarea className="textarea" value={entry.notes} onChange={(event) => updateConnectionEntry(boardId, entry.id, (target) => void (target.notes = event.target.value))} />
        </Field>
        <div>
          <button type="button" className="btn btn-danger" onClick={() => leaveConnection(boardId, entry.id)}>
            Remove from this board
          </button>
        </div>
      </div>
    </>
  )
}

function BoardInspector({ boardId, status }: { boardId: string; status: BoardStatus }) {
  const edit = useEdit(boardId)
  const discard = useStore((state) => state.discardDraft)
  const { board, entry } = status
  if (!board || !entry) return null
  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">Board</h2>
        <Field label="Name">
          <RequiredText value={board.name} onCommit={(next) => edit((draft) => void (draft.name = next))} />
        </Field>
        <Field label="Team">
          <RequiredText value={board.team} onCommit={(next) => edit((draft) => void (draft.team = next))} />
        </Field>
        <div className="small muted">
          File: <span className="mono">{CONFIG_DIR}/{board.id}.yaml</span>
          {board.mcu && (
            <>
              <br />
              Pin data: <span className="mono">{board.mcu.pin_data}</span>
            </>
          )}
        </div>
      </div>
      <div className="panel-section stack">
        {!entry.published && <div className="notice">This board exists only in this browser. Use Propose change to add it to the repository.</div>}
        {entry.published && !entry.draft && <div className="notice">Matches the published config. Any edit starts a local draft.</div>}
        {entry.stale && <div className="notice notice-warning">The published config changed after this draft was started. Compare in Propose change before sending it.</div>}
        {entry.draft && (
          <>
            {entry.published && <div className="notice">Edited in this browser only. Use Propose change to send it for review.</div>}
            <div>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  if (window.confirm(entry.published ? 'Discard your local edits to this board?' : 'Delete this unpublished board?')) {
                    discard(boardId)
                    if (!entry.published) window.location.hash = '#/overview'
                  }
                }}
              >
                {entry.published ? 'Discard draft' : 'Delete board'}
              </button>
            </div>
          </>
        )}
      </div>
      <div className="panel-section small muted">Select a pin, bus or device to see and edit its details.</div>
    </>
  )
}

function PinInspector({ boardId, board, mcu, pinId }: { boardId: string; board: Board; mcu: McuIndex | null; pinId: string }) {
  const edit = useEdit(boardId)
  const select = useStore((state) => state.select)
  const [filter, setFilter] = useState('')
  const pin: McuPin | undefined = mcu?.pinById.get(pinId)
  const uses = pinUsage(board).get(pinId) ?? []
  const direct = board.pins.find((candidate) => candidate.pin === pinId)
  const free = uses.length === 0
  const signals = (pin?.signals ?? []).filter((signal) => signal.name.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <>
      <div className="panel-section">
        <h2 className="panel-heading mono" style={{ fontSize: '1rem' }}>
          {pinId}
        </h2>
        <div className="small muted">
          {pin ? `${pin.name === pin.id ? '' : `${pin.name} · `}position ${pin.position} · ${mcu?.def.package}` : `Not an I/O pin of ${board.mcu?.ref ?? 'this board'}`}
        </div>
      </div>

      <div className="panel-section stack">
        <span className="section-title">Used for</span>
        {free && <div className="empty">Nothing yet.</div>}
        {uses.map((use, index) => (
          <div key={index} className="row">
            <span className="grow">{describeUse(use)}</span>
            {use.type === 'bus' && (
              <button type="button" className="btn btn-sm" onClick={() => select(boardId, { type: 'bus', busId: use.busId })}>
                Open bus
              </button>
            )}
            {use.type === 'device' && (
              <button type="button" className="btn btn-sm" onClick={() => select(boardId, { type: 'device', deviceId: use.deviceId })}>
                Open device
              </button>
            )}
          </div>
        ))}
        {uses.length > 1 && <div className="notice notice-error">This pin has more than one use. Free it everywhere but one.</div>}
      </div>

      {direct && (
        <div className="panel-section stack">
          <span className="section-title">Direct pin</span>
          <Field label="Function">
            <select className="select" value={direct.function} onChange={(event) => setDirectPin(boardId, pinId, event.target.value)}>
              {GPIO_FUNCTIONS.map((fn) => (
                <option key={fn} value={fn}>
                  {GPIO_LABELS[fn]}
                </option>
              ))}
              {!isGpioFunction(direct.function) && !pin?.signals.some((signal) => signal.name === direct.function) && <option value={direct.function}>{direct.function} · not available</option>}
              {pin?.signals.map((signal) => (
                <option key={signal.name} value={signal.name}>
                  {signal.name}
                  {signal.af !== undefined ? ` · AF${signal.af}` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Label" hint="Net or signal name, e.g. LED_STATUS.">
            <input
              className="input"
              value={direct.label}
              onChange={(event) => edit((draft) => draft.pins.forEach((candidate) => candidate.pin === pinId && (candidate.label = event.target.value)))}
            />
          </Field>
          <ConnectionField key={pinId} boardId={boardId} value={direct.connection} kind="signal" onChange={(connectionId) => setPinConnection(boardId, pinId, connectionId)} />
          <Field label="Notes">
            <textarea
              className="textarea"
              value={direct.notes}
              onChange={(event) => edit((draft) => draft.pins.forEach((candidate) => candidate.pin === pinId && (candidate.notes = event.target.value)))}
            />
          </Field>
          <div>
            <button type="button" className="btn btn-danger" onClick={() => removeDirectPin(boardId, pinId)}>
              Free this pin
            </button>
          </div>
        </div>
      )}

      {pin && (
        <div className="panel-section stack">
          <span className="section-title">Use this pin</span>
          {!free && !direct && <div className="notice">Free the pin on its bus or device before giving it another use.</div>}
          {pin.gpio && (
            <div className="inspector-actions">
              {GPIO_FUNCTIONS.map((fn) => (
                <button type="button" key={fn} className="btn btn-sm" disabled={!free} onClick={() => setDirectPin(boardId, pinId, fn)}>
                  {GPIO_LABELS[fn]}
                </button>
              ))}
            </div>
          )}
          {pin.signals.length > 10 && (
            <input className="input input-sm" placeholder={`Filter ${pin.signals.length} signals`} aria-label="Filter signals" value={filter} onChange={(event) => setFilter(event.target.value)} />
          )}
          <div className="signal-list">
            {signals.map((signal) => (
              <div key={signal.name} className="signal-row">
                <span className="mono truncate">{signal.name}</span>
                <span className="mono muted">{signal.af !== undefined ? `AF${signal.af}` : ''}</span>
                <button type="button" className="btn btn-sm" disabled={!free} onClick={() => assignSignalToPin(boardId, pinId, signal.name)}>
                  Use
                </button>
              </div>
            ))}
            {signals.length === 0 && <div className="empty">No signal matches.</div>}
          </div>
        </div>
      )}
    </>
  )
}

function BusInspector({ boardId, board, mcu, bus }: { boardId: string; board: Board; mcu: McuIndex | null; bus: Bus }) {
  const edit = useEdit(boardId)
  const select = useStore((state) => state.select)
  const picking = useStore((state) => state.picking)
  const setPicking = useStore((state) => state.setPicking)
  const [extra, setExtra] = useState<string[]>([])
  useEffect(() => setExtra([]), [bus.id, bus.instance])

  const change = (recipe: (target: Bus) => void) => edit((draft) => draft.buses.forEach((candidate) => candidate.id === bus.id && recipe(candidate)))
  const info = KINDS[bus.kind]
  const usage = pinUsage(board)
  const instances = mcu ? instanceOptions(board, mcu, bus.kind, info.expectedRoles, bus.id) : []
  const available = mcu && bus.instance ? rolesOf(mcu, bus.kind, bus.instance) : []
  const roles = orderRoles(bus.kind, [...info.expectedRoles, ...Object.keys(bus.pins), ...extra])
  const addable = available.filter((role) => !roles.includes(role))
  const devices = board.devices.filter((device) => device.bus === bus.id)

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">{info.label} bus</h2>
        <Field label="Label">
          <input className="input" value={bus.label} placeholder={bus.id} onChange={(event) => change((target) => void (target.label = event.target.value))} />
        </Field>
        <div className="field-grid">
          <IdField value={bus.id} onCommit={(next) => renameBus(boardId, bus.id, next)} />
          <Field label="Kind">
            <select
              className="select"
              value={bus.kind}
              onChange={(event) =>
                change((target) => {
                  target.kind = event.target.value as BusKind
                  target.instance = null
                  target.pins = {}
                })
              }
            >
              {BUS_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KINDS[kind].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Instance" hint={mcu ? undefined : 'Choose an MCU to pick an instance and pins.'}>
          <select
            className="select"
            value={bus.instance ?? ''}
            disabled={!mcu}
            onChange={(event) => setBusInstance(boardId, bus.id, event.target.value || null)}
          >
            <option value="">Undecided</option>
            {bus.instance && !instances.some((option) => option.instance === bus.instance) && <option value={bus.instance}>{bus.instance} · not on this MCU</option>}
            {instances.map((option) => (
              <option key={option.instance} value={option.instance}>
                {option.instance}
                {option.takenBy ? ` · used by ${option.takenBy}` : option.totalRoles > 0 ? ` · ${option.freeRoles} of ${option.totalRoles} lines have a free pin` : ''}
              </option>
            ))}
          </select>
        </Field>
        {mcu && instancesOf(mcu, bus.kind).length === 0 && bus.kind !== 'other' && (
          <div className="notice notice-error">
            {mcu.def.ref} has no {info.label} peripheral.
          </div>
        )}
        <ConnectionField key={bus.id} boardId={boardId} value={bus.connection} kind={bus.kind} onChange={(connectionId) => setBusConnection(boardId, bus.id, connectionId)} />
      </div>

      <div className="panel-section stack">
        <span className="section-title">Pins</span>
        {!bus.instance && <div className="empty">Choose an instance to assign pins.</div>}
        {bus.instance && mcu && (
          <div className="pin-rows">
            {roles.map((role) => {
              const fn = signalName(bus.instance ?? '', role)
              const value = role in bus.pins ? (bus.pins[role] ?? '~') : ''
              const isPicking = picking?.type === 'bus-role' && picking.busId === bus.id && picking.role === role
              return (
                <div key={role} className="pin-row">
                  <span className="mono" title={fn}>
                    {role}
                  </span>
                  <select
                    className="select input-sm"
                    aria-label={`Pin for ${fn}`}
                    value={value}
                    onChange={(event) =>
                      change((target) => {
                        if (event.target.value === '') delete target.pins[role]
                        else target.pins[role] = event.target.value === '~' ? null : event.target.value
                      })
                    }
                  >
                    <option value="">Undecided</option>
                    <option value="~">Not connected</option>
                    <PinOptions mcu={mcu} fn={fn} usage={usage} current={bus.pins[role] ?? null} mine={(use) => use.type === 'bus' && use.busId === bus.id && use.role === role} />
                  </select>
                  <button type="button" className="btn btn-sm" aria-pressed={isPicking} onClick={() => setPicking(isPicking ? null : { type: 'bus-role', busId: bus.id, role })}>
                    Pick
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {addable.length > 0 && (
          <select className="select input-sm" aria-label="Add a signal" value="" onChange={(event) => event.target.value && setExtra([...extra, event.target.value])}>
            <option value="">+ Signal</option>
            {addable.map((role) => (
              <option key={role} value={role}>
                {signalName(bus.instance ?? '', role)}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="panel-section stack">
        <div className="section-head" style={{ margin: 0 }}>
          <span className="section-title">Devices on this bus</span>
          <button type="button" className="btn btn-sm" onClick={() => addDevice(boardId, bus.id)}>
            + Device
          </button>
        </div>
        {devices.length === 0 && <div className="empty">None yet.</div>}
        {devices.map((device) => (
          <button type="button" key={device.id} className="outline-item" style={{ margin: '0 -0.5rem' }} onClick={() => select(boardId, { type: 'device', deviceId: device.id })}>
            <span className="grow truncate">{device.name}</span>
            <span className="small muted">{device.part}</span>
          </button>
        ))}
      </div>

      <div className="panel-section stack">
        <Field label="Notes">
          <textarea className="textarea" value={bus.notes} onChange={(event) => change((target) => void (target.notes = event.target.value))} />
        </Field>
        <div>
          <button type="button" className="btn btn-danger" onClick={() => removeBus(boardId, bus.id)}>
            Delete bus
          </button>
        </div>
      </div>
    </>
  )
}

function DeviceInspector({ boardId, board, mcu, device }: { boardId: string; board: Board; mcu: McuIndex | null; device: Device }) {
  const edit = useEdit(boardId)
  const picking = useStore((state) => state.picking)
  const setPicking = useStore((state) => state.setPicking)
  const change = (recipe: (target: Device) => void) => edit((draft) => draft.devices.forEach((candidate) => candidate.id === device.id && recipe(candidate)))
  const usage = pinUsage(board)
  const onBus = (BUS_KINDS as readonly string[]).includes(device.protocol) && device.protocol !== 'other'
  const buses = board.buses.filter((bus) => bus.kind === device.protocol)

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">Device</h2>
        <Field label="Name">
          <RequiredText value={device.name} onCommit={(next) => setDeviceName(boardId, device.id, next)} />
        </Field>
        <div className="field-grid">
          <IdField value={device.id} onCommit={(next) => renameDevice(boardId, device.id, next)} />
          <Field label="Part number">
            <input className="input" value={device.part} onChange={(event) => change((target) => void (target.part = event.target.value))} />
          </Field>
        </div>
        <div className="field-grid">
          <Field label="Protocol">
            <select
              className="select"
              value={device.protocol}
              onChange={(event) => setDeviceProtocol(boardId, device.id, event.target.value as DeviceProtocol)}
            >
              {DEVICE_PROTOCOLS.map((protocol) => (
                <option key={protocol} value={protocol}>
                  {PROTOCOL_LABELS[protocol]}
                </option>
              ))}
            </select>
          </Field>
          {onBus && (
            <Field label="Bus">
              <select
                className="select"
                value={device.bus ?? ''}
                onChange={(event) => {
                  if (event.target.value === '+') {
                    const selected = useStore.getState().selection[boardId] ?? null
                    const busId = addBus(boardId, device.protocol as BusKind)
                    change((target) => void (target.bus = busId))
                    useStore.getState().select(boardId, selected)
                  } else {
                    change((target) => void (target.bus = event.target.value || null))
                  }
                }}
              >
                <option value="">Not on a bus yet</option>
                {device.bus && !buses.some((bus) => bus.id === device.bus) && <option value={device.bus}>{device.bus} · not a {PROTOCOL_LABELS[device.protocol]} bus</option>}
                {buses.map((bus) => (
                  <option key={bus.id} value={bus.id}>
                    {bus.label || bus.id}
                    {bus.instance ? ` · ${bus.instance}` : ''}
                  </option>
                ))}
                <option value="+">New {PROTOCOL_LABELS[device.protocol]} bus</option>
              </select>
            </Field>
          )}
        </div>
        {device.protocol === 'i2c' && (
          <Field label="I2C address" hint="For example 0x48.">
            <input className="input mono" value={device.address ?? ''} onChange={(event) => change((target) => void (target.address = event.target.value.trim() || null))} />
          </Field>
        )}
      </div>

      <div className="panel-section stack">
        <div className="section-head" style={{ margin: 0 }}>
          <span className="section-title">Device pins</span>
          <button type="button" className="btn btn-sm" onClick={() => change((target) => void target.pins.push({ name: `PIN${target.pins.length + 1}`, pin: null, function: 'GPIO_Input' }))}>
            + Pin
          </button>
        </div>
        <div className="small muted">Lines besides the shared bus lines: chip-select, interrupts, reset, enable.</div>
        <div className="pin-rows">
          {device.pins.map((devicePin, index) => {
            const mcuPin = devicePin.pin ? mcu?.pinById.get(devicePin.pin) : undefined
            const isPicking = picking?.type === 'device-pin' && picking.deviceId === device.id && picking.index === index
            const set = (recipe: (row: Device['pins'][number]) => void) =>
              change((target) => {
                const row = target.pins[index]
                if (row) recipe(row)
              })
            return (
              <div key={index} className="device-pin-row">
                <RequiredText className="input input-sm mono" label="Pin name on the device" value={devicePin.name} onCommit={(next) => set((row) => void (row.name = next))} />
                <select className="select input-sm" aria-label={`Function of ${devicePin.name}`} value={devicePin.function} onChange={(event) => set((row) => void (row.function = event.target.value))}>
                  {GPIO_FUNCTIONS.map((fn) => (
                    <option key={fn} value={fn}>
                      {GPIO_LABELS[fn]}
                    </option>
                  ))}
                  {!isGpioFunction(devicePin.function) && !mcuPin?.signals.some((signal) => signal.name === devicePin.function) && <option value={devicePin.function}>{devicePin.function}</option>}
                  {mcuPin?.signals.map((signal) => (
                    <option key={signal.name} value={signal.name}>
                      {signal.name}
                    </option>
                  ))}
                </select>
                <select className="select input-sm" aria-label={`MCU pin for ${devicePin.name}`} value={devicePin.pin ?? ''} disabled={!mcu} onChange={(event) => set((row) => void (row.pin = event.target.value || null))}>
                  <option value="">Undecided</option>
                  {mcu && (
                    <PinOptions
                      mcu={mcu}
                      fn={devicePin.function}
                      usage={usage}
                      current={devicePin.pin}
                      mine={(use) => use.type === 'device' && use.deviceId === device.id && use.index === index}
                    />
                  )}
                </select>
                <button type="button" className="btn btn-sm" disabled={!mcu} aria-pressed={isPicking} onClick={() => setPicking(isPicking ? null : { type: 'device-pin', deviceId: device.id, index })}>
                  Pick
                </button>
                <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove ${devicePin.name}`} onClick={() => change((target) => void target.pins.splice(index, 1))}>
                  ×
                </button>
              </div>
            )
          })}
        </div>
      </div>

      <div className="panel-section stack">
        <div className="section-head" style={{ margin: 0 }}>
          <span className="section-title">Links</span>
          <button type="button" className="btn btn-sm" onClick={() => change((target) => void target.links.push({ label: 'Datasheet', url: 'https://' }))}>
            + Link
          </button>
        </div>
        {device.links.map((link, index) => (
          <div key={index} className="link-row">
            <RequiredText className="input input-sm" label="Link label" value={link.label} onCommit={(next) => change((target) => void (target.links[index] = { ...link, label: next }))} />
            <RequiredText className="input input-sm" label="Link address" value={link.url} onCommit={(next) => change((target) => void (target.links[index] = { ...link, url: next }))} />
            <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove link ${link.label}`} onClick={() => change((target) => void target.links.splice(index, 1))}>
              ×
            </button>
          </div>
        ))}
        {device.links.some((link) => /^https?:\/\/\S+\.\S+/.test(link.url)) && (
          <div className="small">
            {device.links
              .filter((link) => /^https?:\/\/\S+\.\S+/.test(link.url))
              .map((link) => (
                <a key={link.url} href={link.url} target="_blank" rel="noreferrer" style={{ marginRight: '0.75rem' }}>
                  {link.label}
                </a>
              ))}
          </div>
        )}
        <Field label="Notes">
          <textarea className="textarea" value={device.notes} onChange={(event) => change((target) => void (target.notes = event.target.value))} />
        </Field>
        <div>
          <button type="button" className="btn btn-danger" onClick={() => removeDevice(boardId, device.id)}>
            Delete device
          </button>
        </div>
      </div>
    </>
  )
}

export function Inspector({ boardId, status, selection }: { boardId: string; status: BoardStatus; selection: Selection }) {
  const { board, mcu } = status
  if (!board) return null
  const bus = selection?.type === 'bus' ? board.buses.find((candidate) => candidate.id === selection.busId) : undefined
  const device = selection?.type === 'device' ? board.devices.find((candidate) => candidate.id === selection.deviceId) : undefined
  const entry = selection?.type === 'connection' ? board.connections.find((candidate) => candidate.id === selection.connectionId) : undefined
  return (
    <aside className="panel panel-right" aria-label="Details">
      {bus ? (
        <BusInspector boardId={boardId} board={board} mcu={mcu} bus={bus} />
      ) : device ? (
        <DeviceInspector boardId={boardId} board={board} mcu={mcu} device={device} />
      ) : entry ? (
        <ConnectionEntryInspector boardId={boardId} board={board} mcu={mcu} entry={entry} />
      ) : selection?.type === 'pin' ? (
        <PinInspector boardId={boardId} board={board} mcu={mcu} pinId={selection.pin} />
      ) : (
        <BoardInspector boardId={boardId} status={status} />
      )}
    </aside>
  )
}
