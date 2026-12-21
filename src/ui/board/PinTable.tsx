import type { McuPin } from '../../core/mcu'
import { naturalCompare } from '../../core/util'
import { pinUsage, type McuIndex } from '../../core/resolve'
import type { Board } from '../../core/schema'
import { errorPins, type Issue } from '../../core/validate'
import type { Selection } from '../../state/store'

interface Props {
  mcu: McuIndex
  board: Board
  issues: Issue[]
  selection: Selection
  /** When set, only these pins are listed: the matches of the pin search. */
  filter?: ReadonlySet<McuPin> | null
  onPinClick: (pinId: string) => void
}

/** Every pin of the package as a table: the fallback for packages that cannot be drawn, and a plain alternative. */
export function PinTable({ mcu, board, issues, selection, filter, onPinClick }: Props) {
  const usage = pinUsage(board)
  const errors = errorPins(issues)
  const pins = mcu.def.pins.filter((pin) => !filter || filter.has(pin)).sort((a, b) => naturalCompare(a.position, b.position))
  return (
    <div className="pin-table-wrap">
      <table className="table table-clickable">
        <thead>
          <tr>
            <th>Position</th>
            <th>Pin</th>
            <th>Type</th>
            <th>Used for</th>
            <th>Function</th>
          </tr>
        </thead>
        <tbody>
          {pins.length === 0 && (
            <tr>
              <td colSpan={5} className="muted">
                No pin matches.
              </td>
            </tr>
          )}
          {pins.map((pin) => {
            const uses = pin.type === 'io' ? (usage.get(pin.id) ?? []) : []
            return (
              <tr
                // Small packages bond several pads to one position, so the position alone does not identify a row.
                key={`${pin.position}/${pin.name}`}
                aria-selected={selection?.type === 'pin' && selection.pin === pin.id && pin.type === 'io'}
                onClick={() => pin.type === 'io' && onPinClick(pin.id)}
              >
                <td className="mono">{pin.position}</td>
                <td className="mono">{pin.name}</td>
                <td className="muted">{pin.type === 'io' ? 'I/O' : pin.type}</td>
                <td className={errors.has(pin.id) && pin.type === 'io' ? 'sev-error' : undefined}>{uses.map((use) => use.label).join(' · ')}</td>
                <td className="mono">{uses.map((use) => use.function).join(' · ')}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
