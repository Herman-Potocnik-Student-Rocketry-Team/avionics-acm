import { useState } from 'react'
import type { Board } from '../../core/schema'
import { CONNECTION_KIND_LABELS, type Connection, type ConnectionMember } from '../../core/system'
import { countBySeverity, type Issue } from '../../core/validate'
import { routeHref, useSystem, type BoardStatus } from '../../state/hooks'
import type { BoardEntry } from '../../state/store'
import { SeverityBadges } from '../common'
import { ConnectionPanel } from './ConnectionPanel'
import { kindVars } from './kinds'
import { NewConnectionDialog } from './NewConnectionDialog'

type Column = BoardStatus & { board: Board; entry: BoardEntry }

/** What a board's end of a connection says in a chart cell, and whether it is still to be decided. */
export function describeEnd(member: ConnectionMember): { main: string; detail: string; open: boolean } {
  const end = member.end
  if (end.type === 'bus') {
    if (end.instance === null) return { main: 'Needed', detail: 'no instance yet', open: true }
    const pins = end.pins
      .filter((pair) => pair[1] !== null)
      .map(([role, pin]) => `${role} ${pin}`)
      .join(' · ')
    return { main: end.instance, detail: pins || 'no pins yet', open: pins === '' }
  }
  if (end.type === 'pin') return { main: end.pin, detail: end.function, open: false }
  if (member.kind === 'signal') return { main: 'Needed', detail: 'no pin yet', open: true }
  return { main: '', detail: '', open: false }
}

/** Issues about one connection from every board, with the per-board repeats of one finding folded together. */
export function connectionIssues(statuses: BoardStatus[], connectionId: string): Issue[] {
  const seen = new Set<string>()
  return statuses
    .flatMap((status) => status.issues.filter((issue) => issue.connectionId === connectionId))
    .filter((issue) => {
      const key = `${issue.severity} ${issue.message}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

function Rail({
  connection,
  row,
  colOf,
  columnCount,
  issues,
  selected,
  onSelect,
}: {
  connection: Connection
  row: number
  colOf: Map<string, number>
  columnCount: number
  issues: Issue[]
  selected: boolean
  onSelect: () => void
}) {
  const cols = connection.boardIds.flatMap((boardId) => colOf.get(boardId) ?? [])
  const first = Math.min(...cols)
  const last = Math.max(...cols)
  const span = last - first + 1
  const counts = countBySeverity(issues)
  const names = connection.boardIds.join(', ')
  return (
    <>
      <button
        type="button"
        className="rail-row"
        style={{ gridRow: row }}
        aria-pressed={selected}
        aria-label={`${connection.id}, ${CONNECTION_KIND_LABELS[connection.kind]}, on ${names}`}
        onClick={onSelect}
      />
      {/* A faint line down from each board. Where the board is on the connection it stops at the dot, clear of the text below. */}
      {Array.from({ length: columnCount }, (_, col) => (
        <i key={col} className={cols.includes(col) ? 'rail-guide rail-guide-top' : 'rail-guide'} style={{ gridRow: row, gridColumn: col + 2 }} />
      ))}
      <div className="rail-label" style={{ gridRow: row, gridColumn: 1 }}>
        <span className="row">
          <span className="rail-name truncate">{connection.id}</span>
          <SeverityBadges counts={counts} />
        </span>
        <span className="small muted">
          {CONNECTION_KIND_LABELS[connection.kind]}
          {connection.mixed ? ' and others' : ''}
          {counts.open > 0 ? ` · ${counts.open} open` : ''}
        </span>
      </div>
      {cols.length > 0 && (
        <div className={connection.kind === 'rf' ? 'rail rail-dashed' : 'rail'} style={{ gridRow: row, gridColumn: `${first + 2} / ${last + 3}`, ...kindVars(connection.kind) }}>
          <i style={{ left: `${50 / span}%`, right: `${50 / span}%` }} />
        </div>
      )}
      {connection.boardIds.map((boardId) => {
        const col = colOf.get(boardId)
        if (col === undefined) return null
        const ends = connection.members.filter((member) => member.boardId === boardId).map(describeEnd)
        return (
          <div key={boardId} className="rail-cell" data-connection={connection.id} data-board={boardId} style={{ gridRow: row, gridColumn: col + 2, ...kindVars(connection.kind) }}>
            <i className={ends.some((end) => end.open) ? 'rail-dot rail-dot-open' : 'rail-dot'} />
            {ends.map((end, index) =>
              end.main === '' ? null : (
                <span key={index} className="rail-end">
                  <span className={end.open && end.main === 'Needed' ? 'rail-end-main muted' : 'rail-end-main'}>{end.main}</span>
                  <span className="rail-end-detail">{end.detail}</span>
                </span>
              ),
            )}
          </div>
        )
      })}
    </>
  )
}

/** The whole system at a glance: boards across the top, one rail per connection between them. */
export function SystemView({ statuses, onPropose }: { statuses: BoardStatus[]; onPropose: (boardId: string) => void }) {
  const system = useSystem()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const columns = statuses.filter((status): status is Column => !!status.board && !!status.entry)
  const colOf = new Map(columns.map((status, index) => [status.board.id, index]))
  const selected = system.connections.find((connection) => connection.id === selectedId) ?? null
  const edited = columns.filter((status) => status.entry.draft)
  const rows = system.connections.length

  return (
    <section className="system">
      <div className="system-head">
        <div>
          <h2>How the boards are connected</h2>
          <p className="muted">Every bus, signal line, power rail and RF link that runs between boards. Each board keeps its own end in its own config.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          + Connection
        </button>
      </div>

      {edited.length > 0 && (
        <div className="edited-strip">
          <span>Edited in this browser, not proposed yet:</span>
          {edited.map((status) => (
            <span key={status.board.id} className="row">
              <a href={routeHref({ view: 'board', id: status.board.id })}>{status.board.name}</a>
              <button type="button" className="btn btn-sm" onClick={() => onPropose(status.board.id)}>
                Propose
              </button>
            </span>
          ))}
        </div>
      )}

      <div className={selected ? 'system-body has-panel' : 'system-body'}>
        <div className="card-surface">
          <div className="rail-chart" style={{ gridTemplateColumns: `minmax(10rem, 13rem) repeat(${columns.length}, minmax(9.5rem, 1fr))` }}>
            {columns.map((status, index) => (
              <a key={status.board.id} className="rail-board" style={{ gridRow: 1, gridColumn: index + 2 }} href={routeHref({ view: 'board', id: status.board.id })}>
                <span className="row">
                  <span className="rail-board-name grow truncate">{status.board.name}</span>
                  {status.entry.draft && <span className="tab-dot" title="Edited in this browser, not proposed yet" />}
                  <SeverityBadges counts={status.counts} />
                </span>
                <span className="small muted truncate">{status.board.team}</span>
                {status.board.mcu ? <span className="mono muted truncate">{status.board.mcu.ref}</span> : <span className="small muted">No MCU chosen</span>}
              </a>
            ))}
            {system.connections.map((connection, index) => (
              <Rail
                key={connection.id}
                connection={connection}
                row={index + 2}
                colOf={colOf}
                columnCount={columns.length}
                issues={connectionIssues(statuses, connection.id)}
                selected={connection.id === selectedId}
                onSelect={() => setSelectedId(connection.id === selectedId ? null : connection.id)}
              />
            ))}
          </div>
          {rows === 0 ? (
            <div className="rail-empty">
              <p className="panel-heading">No connections between boards yet</p>
              <p className="muted">Add the first one: say what it is (a CAN bus, a signal line, a power rail), name it and tick the boards on it. Each of those boards gets its end to fill in.</p>
              <div>
                <button type="button" className="btn" onClick={() => setAdding(true)}>
                  + Connection
                </button>
              </div>
            </div>
          ) : (
            <div className="rail-legend" aria-hidden="true">
              <span>
                <i className="rail-dot" /> end decided
              </span>
              <span>
                <i className="rail-dot rail-dot-open" /> still to decide
              </span>
              <span>
                <i className="rail-sample rail-dashed" /> wireless
              </span>
              <span>Select a row for details.</span>
            </div>
          )}
        </div>

        {selected && (
          <ConnectionPanel
            connection={selected}
            statuses={statuses}
            issues={connectionIssues(statuses, selected.id)}
            onClose={() => setSelectedId(null)}
            onRenamed={setSelectedId}
          />
        )}
      </div>

      {adding && (
        <NewConnectionDialog
          statuses={statuses}
          existing={system.connections}
          onClose={() => setAdding(false)}
          onCreated={(connectionId) => {
            setSelectedId(connectionId)
            setAdding(false)
          }}
        />
      )}
    </section>
  )
}
