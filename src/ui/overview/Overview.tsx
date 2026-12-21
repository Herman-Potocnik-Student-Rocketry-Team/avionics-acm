import { COUNTED_KINDS, KINDS } from '../../core/protocols'
import { fitByKind, usedPinCount } from '../../core/resolve'
import { useAllBoardStatuses, type BoardStatus } from '../../state/hooks'
import { ChipCanvas } from '../board/ChipCanvas'
import { busColors } from '../board/colors'
import { SeverityBadges } from '../common'
import { SystemView } from './SystemView'

function BoardColumn({ status }: { status: BoardStatus }) {
  const { entry, board, mcu, mcuState, issues, counts } = status
  if (!entry) return null
  if (!board) {
    return (
      <article className="board-col">
        <h3>{entry.id}</h3>
        <div className="notice notice-error">configs/{entry.id}.yaml could not be read: {entry.published?.errors[0]}</div>
      </article>
    )
  }
  const colors = busColors(board.buses)
  const used = usedPinCount(board)
  const loose = board.devices.filter((device) => !board.buses.some((bus) => bus.id === device.bus))
  return (
    <article className="board-col">
      <header>
        <div className="row">
          <h3 className="grow truncate">
            <a href={`#/board/${board.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
              {board.name}
            </a>
          </h3>
          {entry.draft && <span className="badge badge-accent">{entry.published ? 'edited' : 'new'}</span>}
          <SeverityBadges counts={counts} />
        </div>
        <div className="small muted">{board.team}</div>
      </header>

      <div>
        <div className="mono" style={{ fontSize: '0.875rem' }}>
          {board.mcu?.ref ?? <span className="muted">No MCU chosen</span>}
        </div>
        {mcu && (
          <>
            <div className="small muted">
              {mcu.def.package} · {used} of {mcu.ioCount} I/O pins used
            </div>
            <div className="meter" style={{ marginTop: '0.375rem' }}>
              <div style={{ width: `${Math.min(100, (used / Math.max(1, mcu.ioCount)) * 100)}%` }} />
            </div>
          </>
        )}
        {mcuState?.status === 'error' && <div className="small sev-error">{mcuState.message}</div>}
      </div>

      {mcu && (
        <a className="mini-chip" href={`#/board/${board.id}`} aria-label={`Open ${board.name}`}>
          <ChipCanvas mcu={mcu} board={board} issues={issues} compact />
        </a>
      )}

      <section>
        <div className="section-title" style={{ marginBottom: '0.25rem' }}>
          Buses
        </div>
        {board.buses.length === 0 && <div className="empty">None listed.</div>}
        {board.buses.map((bus) => {
          const pins = Object.entries(bus.pins)
            .filter((pair) => pair[1] !== null)
            .map(([role, pin]) => `${role} ${pin}`)
          const devices = board.devices.filter((device) => device.bus === bus.id)
          return (
            <div key={bus.id} style={{ padding: '0.25rem 0' }}>
              <div className="row">
                <i className="swatch" style={{ background: colors.get(bus.id)?.fill }} />
                <span className="grow truncate">{bus.label || bus.id}</span>
                <span className="mono muted">{bus.instance ?? `${KINDS[bus.kind].label}, undecided`}</span>
              </div>
              {bus.connection && (
                <div className="small muted" style={{ paddingLeft: '1.125rem' }}>
                  Connection <span className="mono">{bus.connection}</span>
                </div>
              )}
              {pins.length > 0 && <div className="mono muted" style={{ paddingLeft: '1.125rem' }}>{pins.join(' · ')}</div>}
              {devices.length > 0 && (
                <div className="small" style={{ paddingLeft: '1.125rem' }}>
                  {devices.map((device) => device.name + (device.part ? ` (${device.part})` : '')).join(', ')}
                </div>
              )}
            </div>
          )
        })}
      </section>

      {loose.length > 0 && (
        <section>
          <div className="section-title" style={{ marginBottom: '0.25rem' }}>
            Devices not on a bus
          </div>
          {loose.map((device) => (
            <div key={device.id} className="row">
              <span className="grow truncate">{device.name}</span>
              <span className="mono muted">
                {device.pins
                  .filter((pin) => pin.pin)
                  .map((pin) => `${pin.name} ${pin.pin}`)
                  .join(' · ')}
              </span>
            </div>
          ))}
        </section>
      )}

      {board.pins.length > 0 && (
        <section>
          <div className="section-title" style={{ marginBottom: '0.25rem' }}>
            Direct pins
          </div>
          {board.pins.map((direct) => (
            <div key={direct.pin} className="row">
              <span className="mono">{direct.pin}</span>
              <span className="grow truncate">{direct.label}</span>
              <span className="mono muted">{direct.function}</span>
            </div>
          ))}
        </section>
      )}

      {counts.open > 0 && <div className="small muted">{counts.open} open item{counts.open === 1 ? '' : 's'} still to decide</div>}
    </article>
  )
}

function FitMatrix({ statuses }: { statuses: BoardStatus[] }) {
  const boards = statuses.filter((status) => status.board)
  const fits = boards.map((status) => (status.board ? fitByKind(status.board, status.mcu) : []))
  return (
    <div className="card-surface">
      <table className="table">
        <thead>
          <tr>
            <th>Bus kind</th>
            {boards.map((status) => (
              <th key={status.entry?.id}>
                {status.board?.name}
                <div className="mono muted" style={{ fontWeight: 400 }}>
                  {status.board?.mcu?.ref ?? 'no MCU'}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COUNTED_KINDS.map((kind, row) => (
            <tr key={kind}>
              <td>{KINDS[kind].label}</td>
              {fits.map((fit, column) => {
                const cell = fit[row]
                if (!cell) return <td key={column} />
                const over = cell.offered !== null && cell.needed > cell.offered
                return (
                  <td key={column} className="fit-cell">
                    {cell.needed === 0 && cell.offered === null ? (
                      <span className="fit-none">–</span>
                    ) : cell.offered === null ? (
                      <span>{cell.needed} needed</span>
                    ) : (
                      <span className={over ? 'fit-over' : cell.needed === 0 ? 'fit-none' : undefined}>
                        {cell.needed} of {cell.offered}
                        {over ? ' · too many' : ''}
                      </span>
                    )}
                    {cell.assigned.length > 0 && <span className="mono muted"> {cell.assigned.join(' ')}</span>}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Overview({ onPropose }: { onPropose: (boardId: string) => void }) {
  const statuses = useAllBoardStatuses()
  return (
    <div className="overview">
      <SystemView statuses={statuses} onPropose={onPropose} />
      <section className="stack">
        <div>
          <h2>Does each MCU cover what its board needs?</h2>
          <p className="muted">Buses each board has listed, against the peripheral instances its MCU offers. Buses count whether or not an instance is chosen yet.</p>
        </div>
        <FitMatrix statuses={statuses} />
      </section>
      <section className="stack">
        <h2>Boards side by side</h2>
        <div className="board-cols">
          {statuses.map((status) => (
            <BoardColumn key={status.entry?.id} status={status} />
          ))}
        </div>
      </section>
    </div>
  )
}
