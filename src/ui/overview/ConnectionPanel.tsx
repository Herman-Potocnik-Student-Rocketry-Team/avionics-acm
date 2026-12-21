import { useEffect, useState } from 'react'
import { attachableBuses, CONNECTION_KIND_LABELS, type Connection, type ConnectionMember } from '../../core/system'
import type { Issue } from '../../core/validate'
import { isValidId, joinConnection, leaveConnection, renameConnection, tidyId } from '../../state/actions'
import { routeHref, type BoardStatus } from '../../state/hooks'
import { useStore } from '../../state/store'
import { Field } from '../common'
import { kindVars } from './kinds'

const SEVERITY = { error: 'Error', warning: 'Warning', open: 'Open' } as const

function EndDetails({ member }: { member: ConnectionMember }) {
  const end = member.end
  if (end.type === 'bus') {
    const pins = end.pins.filter((pair) => pair[1] !== null)
    return (
      <>
        <div>
          Bus <span className="mono">{end.busId}</span>
          {end.label ? ` · ${end.label}` : ''}
        </div>
        <div className="mono">
          {end.instance ?? <span className="muted">No instance chosen yet</span>}
          {end.instance && (pins.length > 0 ? ` · ${pins.map(([role, pin]) => `${role} ${pin}`).join(' · ')}` : <span className="muted"> · no pins yet</span>)}
        </div>
        {end.devices.length > 0 && <div className="small muted">On the bus: {end.devices.join(', ')}</div>}
        {end.notes && <div className="small muted">{end.notes}</div>}
      </>
    )
  }
  if (end.type === 'pin') {
    return (
      <>
        <div className="mono">
          {end.pin} · {end.function}
        </div>
        {end.label && <div className="small muted">{end.label}</div>}
        {end.notes && <div className="small muted">{end.notes}</div>}
      </>
    )
  }
  return (
    <>
      <div className="muted">{member.kind === 'signal' ? 'No MCU pin chosen yet' : 'No MCU pin involved'}</div>
      {end.notes && <div className="small muted">{end.notes}</div>}
    </>
  )
}

/** Details of one connection: who is on it and how, what is still open, and the actions on it. */
export function ConnectionPanel({
  connection,
  statuses,
  issues,
  onClose,
  onRenamed,
}: {
  connection: Connection
  statuses: BoardStatus[]
  issues: Issue[]
  onClose: () => void
  onRenamed: (connectionId: string) => void
}) {
  const select = useStore((state) => state.select)
  const [name, setName] = useState(connection.id)
  const [badName, setBadName] = useState(false)
  useEffect(() => {
    setName(connection.id)
    setBadName(false)
  }, [connection.id])

  const open = (member: ConnectionMember) => {
    const end = member.end
    select(
      member.boardId,
      end.type === 'bus' ? { type: 'bus', busId: end.busId } : end.type === 'pin' ? { type: 'pin', pin: end.pin } : { type: 'connection', connectionId: connection.id },
    )
    window.location.hash = routeHref({ view: 'board', id: member.boardId })
  }

  const commitName = () => {
    if (name === connection.id) return
    if (renameConnection(connection.id, name)) onRenamed(name)
    else setBadName(true)
  }

  // Boards that could still join, each with the ways it can: through a bus it already has, or as a new need.
  const joinable = statuses.flatMap((status) => {
    const board = status.board
    if (!board || connection.boardIds.includes(board.id)) return []
    const buses = attachableBuses(board, connection.kind)
    return [
      ...buses.map((bus) => ({ value: `${board.id}|${bus.id}`, label: `${board.name}: its bus ${bus.label || bus.id}${bus.instance ? ` (${bus.instance})` : ''}` })),
      { value: `${board.id}|`, label: buses.length > 0 ? `${board.name}: as a new need` : board.name },
    ]
  })

  return (
    <aside className="connection-panel" aria-label={`Connection ${connection.id}`} style={kindVars(connection.kind)}>
      <div className="panel-section stack">
        <div className="row">
          <i className="rail-dot" style={{ margin: 0 }} />
          <h3 className="panel-heading grow truncate">{CONNECTION_KIND_LABELS[connection.kind]}</h3>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <Field label="Name" hint={badName ? 'Lowercase letters, digits and underscores, starting with a letter.' : 'Renaming changes it on every board that is on it.'}>
          <input
            className="input mono"
            value={name}
            aria-invalid={badName}
            onChange={(event) => setName(tidyId(event.target.value))}
            onBlur={commitName}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
        </Field>
        {!isValidId(name) && name !== '' && !badName && <span className="small muted">Must start with a letter.</span>}
      </div>

      {issues.length > 0 && (
        <div className="panel-section stack" style={{ gap: '0.375rem' }}>
          {issues.map((issue, index) => (
            <div key={index} className="row" style={{ alignItems: 'baseline' }}>
              <span className={`sev sev-${issue.severity}`}>{SEVERITY[issue.severity]}</span>
              <span className="small">{issue.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="panel-section stack">
        <span className="section-title">
          {connection.boardIds.length} board{connection.boardIds.length === 1 ? '' : 's'} on it
        </span>
        {connection.boardIds.map((boardId) => {
          const members = connection.members.filter((member) => member.boardId === boardId)
          const first = members[0]
          if (!first) return null
          return (
            <div key={boardId} className="member">
              <div className="row">
                <span className="grow truncate">
                  <strong>{first.boardName}</strong> <span className="small muted">{first.team}</span>
                </span>
                <button type="button" className="btn btn-sm" onClick={() => open(first)}>
                  Open
                </button>
                <button type="button" className="btn btn-sm btn-ghost" title="Takes this board off the connection. A bus or pin that is set up, or that is already published, stays on the board." onClick={() => leaveConnection(boardId, connection.id)}>
                  Remove
                </button>
              </div>
              {members.map((member, index) => (
                <div key={index} className="member-end">
                  <EndDetails member={member} />
                </div>
              ))}
            </div>
          )
        })}
        {joinable.length > 0 && (
          <select
            className="select input-sm"
            aria-label="Add a board to this connection"
            value=""
            onChange={(event) => {
              const [boardId, busId] = event.target.value.split('|')
              if (boardId) joinConnection(boardId, connection.id, connection.kind, busId || null)
            }}
          >
            <option value="">+ Board</option>
            {joinable.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </div>
    </aside>
  )
}
