import { useEffect, useRef, useState } from 'react'
import { absoluteRect, attachBox, findBox, onboardEnd, reparent } from '../../core/architecture'
import { BOX_COLORS, LINE_ARROWS, LINE_KINDS, SIDES, type ArchBox, type ArchLine, type ArchNote, type Board, type BoxColor, type BoxRef, type LineKind, type Side } from '../../core/schema'
import { CONNECTION_KIND_LABELS, connectionIdsOf } from '../../core/system'
import { connectSelection, editArchitecture, removeSelection, renameArchItem, renameArchLine, selectArch, setBoxName, updateBox, updateLines, updateNote } from '../../state/archActions'
import { routeHref, useAllBoardStatuses, type BoardStatus, type SystemState } from '../../state/hooks'
import { useStore, type ArchSelection, type Selection } from '../../state/store'
import { Field, IdField, RequiredText } from '../common'
import { NewConnectionDialog } from '../overview/NewConnectionDialog'
import { colorVars } from './nodes'
import { refInfo } from './toFlow'

const ARROW_LABELS: Record<(typeof LINE_ARROWS)[number], string> = { none: 'None', forward: 'One way', both: 'Both ways' }
const SIDE_LABELS: Record<Side, string> = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' }

/** One swatch per colour and one for none. The tool gives the colours no meaning; the legend is where a team writes theirs. */
function ColorPicker({ value, onPick }: { value: BoxColor | null | undefined; onPick: (color: BoxColor | null) => void }) {
  return (
    <div className="arch-colors" role="group" aria-label="Colour">
      <button type="button" className="arch-color arch-color-none" aria-pressed={value === null} title="No colour" onClick={() => onPick(null)} />
      {BOX_COLORS.map((color) => (
        <button key={color} type="button" className="arch-color" aria-pressed={value === color} title={color} aria-label={color} style={colorVars(color)} onClick={() => onPick(color)} />
      ))}
    </div>
  )
}

/** A group of buttons of which one is pressed. */
function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T | undefined; options: readonly (readonly [T, string])[]; onPick: (next: T) => void }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="row" role="group" aria-label={label} style={{ gap: '0.25rem' }}>
        {options.map(([option, text]) => (
          <button key={option} type="button" className="btn btn-sm" aria-pressed={value === option} onClick={() => onPick(option)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * A list typed one entry per line. The field keeps what is typed, blank lines and all,
 * while the stored list only ever holds the lines with something on them.
 */
function LinesField({ value, onCommit, placeholder }: { value: string[]; onCommit: (next: string[]) => void; placeholder?: string }) {
  const parse = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  const [text, setText] = useState(value.join('\n'))
  const [stored, setStored] = useState(value)
  if (stored !== value) {
    setStored(value)
    // Changed from elsewhere (undo, another box now shown): show that. Our own typing already matches.
    if (JSON.stringify(parse(text)) !== JSON.stringify(value)) setText(value.join('\n'))
  }
  return (
    <textarea
      className="textarea"
      rows={Math.min(8, Math.max(3, text.split('\n').length))}
      placeholder={placeholder}
      value={text}
      onChange={(event) => {
        setText(event.target.value)
        onCommit(parse(event.target.value))
      }}
    />
  )
}

function refValue(ref: BoxRef | null): string {
  return ref === null ? '' : ref.type === 'mcu' ? 'mcu' : `${ref.type}:${ref.id}`
}

function parseRef(value: string): BoxRef | null {
  if (value === 'mcu') return { type: 'mcu' }
  const [type, id] = value.split(':')
  return (type === 'device' || type === 'bus') && id ? { type, id } : null
}

function BoxInspector({ boardId, status, system, box, focusName, onFocused }: { boardId: string; status: BoardStatus; system: SystemState; box: ArchBox; focusName: boolean; onFocused: () => void }) {
  const board = status.board as Board
  const architecture = board.architecture
  const change = (recipe: (target: ArchBox) => void) => updateBox(boardId, box.id, recipe)
  const nameRef = useRef<HTMLDivElement>(null)
  const parent = box.parent !== null ? findBox(architecture, box.parent) : undefined
  const place = absoluteRect(architecture, box.id)
  const link = box.ref ? refInfo(board, status.mcu, box.ref) : null
  const others = system.boards.filter((candidate) => candidate.id !== boardId)

  // A box that was just placed: its name is the first thing to type.
  useEffect(() => {
    if (!focusName) return
    const input = nameRef.current?.querySelector('input')
    input?.focus()
    input?.select()
    onFocused()
  }, [focusName, onFocused])

  const showInPins = () => {
    if (!box.ref) return
    const target: Selection = box.ref.type === 'device' ? { type: 'device', deviceId: box.ref.id } : box.ref.type === 'bus' ? { type: 'bus', busId: box.ref.id } : null
    useStore.getState().select(boardId, target)
    window.location.hash = routeHref({ view: 'board', id: boardId, mode: 'pins' })
  }

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">{box.offboard ? 'Off-board box' : 'Box'}</h2>
        <div ref={nameRef}>
          <Field label="Name">
            <RequiredText value={box.name} onCommit={(next) => setBoxName(boardId, box.id, next)} />
          </Field>
        </div>
        <div className="field-grid">
          <IdField value={box.id} onCommit={(next) => renameArchItem(boardId, box.id, next)} />
          <Field label="Part number">
            <input className="input" value={box.part} placeholder="STM32H753ZI" onChange={(event) => change((target) => void (target.part = event.target.value))} />
          </Field>
        </div>
        <Field label="Purpose">
          <textarea className="textarea" rows={2} value={box.purpose} placeholder="What this block does" onChange={(event) => change((target) => void (target.purpose = event.target.value))} />
        </Field>
        <Field label="Internal components" hint="One per line.">
          <LinesField value={box.components} placeholder={'Buck converter\nLDO\nCurrent sense'} onCommit={(next) => change((target) => void (target.components = next))} />
        </Field>
        <Field label="Owner">
          <input className="input" value={box.owner} placeholder="Person or sub-team" onChange={(event) => change((target) => void (target.owner = event.target.value))} />
        </Field>
      </div>

      <div className="panel-section stack">
        <span className="section-title">Look</span>
        <ColorPicker value={box.color} onPick={(color) => change((target) => void (target.color = color))} />
        <Choice
          label="Border"
          value={box.border}
          options={[
            ['solid', 'Solid'],
            ['dashed', 'Dashed'],
          ]}
          onPick={(next) => change((target) => void (target.border = next))}
        />
        <div className="small muted">
          {place ? `At ${place.x}, ${place.y} · ${place.w} × ${place.h} cells` : ''}
          {parent ? ` · inside ${parent.name}` : ''}
        </div>
        {parent && (
          <div>
            <button type="button" className="btn btn-sm" onClick={() => editArchitecture(boardId, (target) => void reparent(target, box.id, null))}>
              Take out of {parent.name}
            </button>
          </div>
        )}
      </div>

      <div className="panel-section stack">
        <span className="section-title">Link to the pin view</span>
        <Field label="This box is">
          <select className="select" value={refValue(box.ref)} onChange={(event) => change((target) => void (target.ref = parseRef(event.target.value)))}>
            <option value="">Not linked</option>
            <option value="mcu">The MCU{board.mcu ? ` · ${board.mcu.ref}` : ''}</option>
            {board.devices.length > 0 && (
              <optgroup label="Devices">
                {board.devices.map((device) => (
                  <option key={device.id} value={`device:${device.id}`}>
                    {device.name}
                    {device.part ? ` · ${device.part}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {board.buses.length > 0 && (
              <optgroup label="Buses">
                {board.buses.map((bus) => (
                  <option key={bus.id} value={`bus:${bus.id}`}>
                    {bus.label || bus.id}
                    {bus.instance ? ` · ${bus.instance}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {link?.missing && box.ref && box.ref.type !== 'mcu' && <option value={refValue(box.ref)}>{box.ref.id} · no longer there</option>}
          </select>
        </Field>
        {link && (
          <div className={link.missing ? 'notice notice-warning' : 'notice'}>
            <strong>{link.title}</strong>
            {link.detail.map((line) => (
              <div key={line}>{line}</div>
            ))}
            {link.missing && <div>Link it to something else, or choose Not linked.</div>}
          </div>
        )}
        {link && !link.missing && (
          <div>
            <button type="button" className="btn btn-sm" onClick={showInPins}>
              Show in the pin view
            </button>
          </div>
        )}
        {!link && <div className="small muted">A linked box shows what the pin view knows about the MCU, a device or a bus, and is flagged if that item is removed.</div>}
      </div>

      <div className="panel-section stack">
        <span className="section-title">Off-board</span>
        <label className="row">
          <input
            type="checkbox"
            checked={box.offboard}
            onChange={(event) =>
              change((target) => {
                target.offboard = event.target.checked
                target.border = event.target.checked ? 'dashed' : 'solid'
                if (!event.target.checked) target.board = null
              })
            }
          />
          <span>Stands for something outside this board</span>
        </label>
        {box.offboard && (
          <Field label="Stands for" hint="Off-board boxes are hidden on the combined plane; lines into them become the links between the boards.">
            <select className="select" value={box.board ?? ''} onChange={(event) => change((target) => void (target.board = event.target.value || null))}>
              <option value="">No particular board</option>
              {others.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.name}
                </option>
              ))}
              {box.board !== null && !others.some((other) => other.id === box.board) && <option value={box.board}>{box.board} · no such board</option>}
            </select>
          </Field>
        )}
      </div>

      <div className="panel-section stack">
        <div className="section-head" style={{ margin: 0 }}>
          <span className="section-title">Links</span>
          <button type="button" className="btn btn-sm" onClick={() => change((target) => void target.links.push({ label: 'Datasheet', url: 'https://' }))}>
            + Link
          </button>
        </div>
        {box.links.map((link, index) => (
          <div key={index} className="link-row">
            <RequiredText className="input input-sm" label="Link label" value={link.label} onCommit={(next) => change((target) => void (target.links[index] = { ...link, label: next }))} />
            <RequiredText className="input input-sm" label="Link address" value={link.url} onCommit={(next) => change((target) => void (target.links[index] = { ...link, url: next }))} />
            <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove link ${link.label}`} onClick={() => change((target) => void target.links.splice(index, 1))}>
              ×
            </button>
          </div>
        ))}
        <Field label="Notes">
          <textarea className="textarea" rows={3} value={box.notes} placeholder="Anything else worth knowing. Shown here only, not on the box." onChange={(event) => change((target) => void (target.notes = event.target.value))} />
        </Field>
      </div>

      <div className="panel-section">
        <button type="button" className="btn btn-danger" onClick={() => removeSelection(boardId)}>
          Delete box
        </button>
      </div>
    </>
  )
}

function NoteInspector({ boardId, note, focusText, onFocused }: { boardId: string; note: ArchNote; focusText: boolean; onFocused: () => void }) {
  // Only a note that was just placed takes the cursor. One that is clicked later leaves the keys to the canvas.
  useEffect(() => {
    if (focusText) onFocused()
  }, [focusText, onFocused])

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">Note</h2>
        <Field label="Text">
          <textarea className="textarea" rows={6} autoFocus={focusText} value={note.text} placeholder="Free text on the canvas" onChange={(event) => updateNote(boardId, note.id, (target) => void (target.text = event.target.value))} />
        </Field>
        <IdField value={note.id} onCommit={(next) => renameArchItem(boardId, note.id, next)} />
      </div>
      <div className="panel-section">
        <button type="button" className="btn btn-danger" onClick={() => removeSelection(boardId)}>
          Delete note
        </button>
      </div>
    </>
  )
}

/** The dialog needs every board; it is only mounted while open. */
function NewConnectionForLine({ boardIds, system, onClose, onCreated }: { boardIds: string[]; system: SystemState; onClose: () => void; onCreated: (connectionId: string) => void }) {
  const statuses = useAllBoardStatuses()
  return <NewConnectionDialog statuses={statuses} existing={system.connections} presetBoardIds={boardIds} onClose={onClose} onCreated={onCreated} />
}

function LineInspector({ boardId, board, system, line, focusLabel, onFocused }: { boardId: string; board: Board; system: SystemState; line: ArchLine; focusLabel: boolean; onFocused: () => void }) {
  const architecture = board.architecture
  const [naming, setNaming] = useState(false)
  // Only a line that was just drawn takes the cursor. One that is clicked later leaves Delete and the arrow keys to the canvas.
  useEffect(() => {
    if (focusLabel) onFocused()
  }, [focusLabel, onFocused])
  const change = (recipe: (target: ArchLine) => void) => updateLines(boardId, [line.id], recipe)
  const from = findBox(architecture, line.from)
  const to = findBox(architecture, line.to)
  const leaves = onboardEnd(architecture, line) !== null
  const joined = [...connectionIdsOf(board)].sort()
  const tied = line.connection !== null ? system.connections.find((connection) => connection.id === line.connection) : undefined
  // The plane draws a connection from one block of a board: where the first line tied to it ends. Another line tied to it says so.
  const drawnFrom = line.connection !== null ? attachBox(architecture, line.connection) : null
  const elsewhere = drawnFrom !== null && drawnFrom !== onboardEnd(architecture, line) ? (findBox(architecture, drawnFrom)?.name ?? drawnFrom) : null
  // The board the off-board end stands for, to tick in the new-connection dialog.
  const far = [from, to].find((box) => box?.offboard && box.board)?.board ?? null

  const endButton = (id: string, name: string | undefined) => (
    <button type="button" className="btn btn-sm btn-ghost" onClick={() => selectArch(boardId, { items: [id] })}>
      {name ?? id}
    </button>
  )
  const sideSelect = (label: string, value: Side | null, set: (target: ArchLine, side: Side | null) => void) => (
    <Field label={label}>
      <select className="select" value={value ?? ''} onChange={(event) => change((target) => set(target, (event.target.value || null) as Side | null))}>
        <option value="">Automatic</option>
        {SIDES.map((side) => (
          <option key={side} value={side}>
            {SIDE_LABELS[side]}
          </option>
        ))}
      </select>
    </Field>
  )

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">Line</h2>
        <div className="row" style={{ flexWrap: 'wrap', gap: '0.125rem' }}>
          {endButton(line.from, from?.name)}
          <span className="muted">{line.arrows === 'forward' ? '→' : line.arrows === 'both' ? '↔' : '—'}</span>
          {endButton(line.to, to?.name)}
        </div>
        <Field label="Label">
          <input className="input" autoFocus={focusLabel} value={line.label} placeholder="SPI 1, CS 1, (INT)" onChange={(event) => change((target) => void (target.label = event.target.value))} />
        </Field>
        <Field label="Kind" hint={tied ? `Drawn in the colour of ${tied.id}, the connection it is tied to.` : 'Gives the line the colour that kind has everywhere in the tool.'}>
          <select className="select" value={line.kind ?? ''} onChange={(event) => change((target) => void (target.kind = (event.target.value || null) as LineKind | null))}>
            <option value="">No kind</option>
            {LINE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {CONNECTION_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </Field>
        <Choice label="Arrowheads" value={line.arrows} options={LINE_ARROWS.map((option) => [option, ARROW_LABELS[option]] as const)} onPick={(next) => change((target) => void (target.arrows = next))} />
        {line.arrows === 'forward' && (
          <div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                change((target) => {
                  ;[target.from, target.to] = [target.to, target.from]
                  ;[target.from_side, target.to_side] = [target.to_side, target.from_side]
                })
              }
            >
              Reverse direction
            </button>
          </div>
        )}
        <Choice
          label="Style"
          value={line.style}
          options={[
            ['solid', 'Solid'],
            ['dashed', 'Dashed'],
          ]}
          onPick={(next) => change((target) => void (target.style = next))}
        />
        <div className="field-grid">
          {sideSelect(`Leaves ${from?.name ?? line.from} at`, line.from_side, (target, side) => void (target.from_side = side))}
          {sideSelect(`Meets ${to?.name ?? line.to} at`, line.to_side, (target, side) => void (target.to_side = side))}
        </div>
      </div>

      <div className="panel-section stack">
        <span className="section-title">Between boards</span>
        {leaves || line.connection !== null ? (
          <Field label="Board-to-board connection" hint="On the combined plane this line becomes the link to the other boards on that connection, drawn from its on-board end.">
            <select
              className="select"
              value={line.connection ?? ''}
              onChange={(event) => {
                if (event.target.value === '+') setNaming(true)
                else change((target) => void (target.connection = event.target.value || null))
              }}
            >
              <option value="">Not tied to one</option>
              {joined.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
              {line.connection !== null && !joined.includes(line.connection) && <option value={line.connection}>{line.connection} · this board is not on it</option>}
              <option value="+">New connection…</option>
            </select>
          </Field>
        ) : (
          <div className="small muted">A line that runs to an off-board box can be tied to a connection between boards. This one stays on the board.</div>
        )}
        {elsewhere !== null && (
          <div className="small muted">
            Another line is tied to {line.connection} too. The combined plane draws a connection from one block of a board: here from {elsewhere}, where the first of those lines ends.
          </div>
        )}
      </div>

      <div className="panel-section stack">
        <IdField value={line.id} onCommit={(next) => renameArchLine(boardId, line.id, next)} />
        <div>
          <button type="button" className="btn btn-danger" onClick={() => removeSelection(boardId)}>
            Delete line
          </button>
        </div>
      </div>

      {naming && (
        <NewConnectionForLine
          boardIds={far !== null && far !== boardId ? [boardId, far] : [boardId]}
          system={system}
          onClose={() => setNaming(false)}
          onCreated={(connectionId) => {
            setNaming(false)
            change((target) => void (target.connection = connectionId))
          }}
        />
      )}
    </>
  )
}

function ManyInspector({ boardId, board, selection, onConnected }: { boardId: string; board: Board; selection: ArchSelection; onConnected: (made: string[]) => void }) {
  const architecture = board.architecture
  const boxes = selection.items.flatMap((id) => findBox(architecture, id) ?? [])
  const notes = selection.items.length - boxes.length
  const lines = architecture.lines.filter((line) => selection.lines.includes(line.id))
  const hub = boxes[0]
  const count = (n: number, word: string) => (n === 0 ? [] : [`${n} ${word}${n === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`])
  const same = <T,>(values: T[]): T | undefined => (values.every((value) => value === values[0]) ? values[0] : undefined)
  const changeBoxes = (recipe: (box: ArchBox) => void) =>
    editArchitecture(boardId, (target) => {
      for (const box of target.boxes) if (selection.items.includes(box.id)) recipe(box)
    })
  const changeLines = (recipe: (line: ArchLine) => void) => updateLines(boardId, selection.lines, recipe)

  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">{[...count(boxes.length, 'box'), ...count(notes, 'note'), ...count(lines.length, 'line')].join(', ')} selected</h2>
        {boxes.length >= 2 && hub && (
          <>
            <div>
              <button type="button" className="btn btn-primary" onClick={() => onConnected(connectSelection(boardId))}>
                Connect
              </button>
            </div>
            <div className="small muted">
              Draws a line from {hub.name}, the first box selected, to each of the other {boxes.length - 1}. Sides are chosen from where the boxes sit.
            </div>
          </>
        )}
      </div>
      {boxes.length > 0 && (
        <div className="panel-section stack">
          <span className="section-title">Boxes</span>
          <ColorPicker value={same(boxes.map((box) => box.color))} onPick={(color) => changeBoxes((box) => void (box.color = color))} />
          <Choice
            label="Border"
            value={same(boxes.map((box) => box.border))}
            options={[
              ['solid', 'Solid'],
              ['dashed', 'Dashed'],
            ]}
            onPick={(next) => changeBoxes((box) => void (box.border = next))}
          />
        </div>
      )}
      {lines.length > 0 && (
        <div className="panel-section stack">
          <span className="section-title">Lines</span>
          <Field label="Kind">
            <select className="select" value={same(lines.map((line) => line.kind ?? '')) ?? '?'} onChange={(event) => changeLines((line) => void (line.kind = (event.target.value || null) as LineKind | null))}>
              {same(lines.map((line) => line.kind ?? '')) === undefined && (
                <option value="?" disabled>
                  Mixed
                </option>
              )}
              <option value="">No kind</option>
              {LINE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {CONNECTION_KIND_LABELS[kind]}
                </option>
              ))}
            </select>
          </Field>
          <Choice label="Arrowheads" value={same(lines.map((line) => line.arrows))} options={LINE_ARROWS.map((option) => [option, ARROW_LABELS[option]] as const)} onPick={(next) => changeLines((line) => void (line.arrows = next))} />
          <Choice
            label="Style"
            value={same(lines.map((line) => line.style))}
            options={[
              ['solid', 'Solid'],
              ['dashed', 'Dashed'],
            ]}
            onPick={(next) => changeLines((line) => void (line.style = next))}
          />
        </div>
      )}
      <div className="panel-section">
        <button type="button" className="btn btn-danger" onClick={() => removeSelection(boardId)}>
          Delete selected
        </button>
      </div>
    </>
  )
}

function DiagramInspector({ board }: { board: Board }) {
  const { boxes, notes, lines } = board.architecture
  return (
    <>
      <div className="panel-section stack">
        <h2 className="panel-heading">Architecture</h2>
        <div className="small muted">
          {boxes.length} box{boxes.length === 1 ? '' : 'es'}, {lines.length} line{lines.length === 1 ? '' : 's'}, {notes.length} note{notes.length === 1 ? '' : 's'}. Saved in this board's config file with its pins, and proposed together with them.
        </div>
      </div>
      <div className="panel-section stack small">
        <span className="section-title">How to draw</span>
        <ul className="arch-help">
          <li>
            <strong>Add</strong> a box with + Box, or double-click the canvas. Double-click inside a box to add one in it.
          </li>
          <li>
            <strong>Nest</strong> by dragging a box onto a larger one. Drag it out to free it.
          </li>
          <li>
            <strong>Draw a line</strong> by dragging from a side of a box to another box.
          </li>
          <li>
            <strong>Auto-connect</strong>: Shift-click several boxes, then Connect. Lines run from the first to each of the others.
          </li>
          <li>
            <strong>Other boards</strong>: add an off-board box, draw a line to it and tie that line to a connection.
          </li>
          <li>
            <strong>Keys</strong>: arrows move the selection by one cell, Delete removes it.
          </li>
        </ul>
      </div>
    </>
  )
}

/** A box or note (they share their ids) or a line that was just made. */
export interface Fresh {
  type: 'item' | 'line'
  id: string
}

export function ArchInspector({
  boardId,
  status,
  system,
  selection,
  fresh,
  onFreshTaken,
  onConnected,
}: {
  boardId: string
  status: BoardStatus
  system: SystemState
  selection: ArchSelection
  /** What was just made: its name, text or label takes the focus, once. */
  fresh: Fresh | null
  onFreshTaken: () => void
  /** Auto-connect was used from here: the lines it made. */
  onConnected: (made: string[]) => void
}) {
  const board = status.board
  if (!board) return null
  const architecture = board.architecture
  // The box panel is not keyed by id: the id of a new box follows its name as it is typed, and the field must keep the focus.
  // Ids that are gone (undo, a delete elsewhere) do not count.
  const items = selection.items.filter((id) => findBox(architecture, id) || architecture.notes.some((note) => note.id === id))
  const lines = selection.lines.filter((id) => architecture.lines.some((line) => line.id === id))
  const total = items.length + lines.length
  const box = total === 1 && items[0] !== undefined ? findBox(architecture, items[0]) : undefined
  const note = total === 1 && items[0] !== undefined ? architecture.notes.find((candidate) => candidate.id === items[0]) : undefined
  const line = total === 1 && lines[0] !== undefined ? architecture.lines.find((candidate) => candidate.id === lines[0]) : undefined

  return (
    <aside className="panel panel-right" aria-label="Details">
      {box ? (
        <BoxInspector boardId={boardId} status={status} system={system} box={box} focusName={fresh?.type === 'item' && fresh.id === box.id} onFocused={onFreshTaken} />
      ) : note ? (
        <NoteInspector key={note.id} boardId={boardId} note={note} focusText={fresh?.type === 'item' && fresh.id === note.id} onFocused={onFreshTaken} />
      ) : line ? (
        <LineInspector key={line.id} boardId={boardId} board={board} system={system} line={line} focusLabel={fresh?.type === 'line' && fresh.id === line.id} onFocused={onFreshTaken} />
      ) : total > 1 ? (
        <ManyInspector boardId={boardId} board={board} selection={{ items, lines }} onConnected={onConnected} />
      ) : (
        <DiagramInspector board={board} />
      )}
    </aside>
  )
}
