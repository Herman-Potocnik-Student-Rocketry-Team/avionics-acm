import type { Board } from '../../core/schema'
import { routeHref, type BoardMode, type BoardStatus } from '../../state/hooks'

/**
 * The boards that have edits in this browser which are not proposed yet, each with a
 * way to propose it. Shown on the views of all boards, where an edit can land in a
 * board that is not in sight. Nothing is drawn when there are none.
 */
export function EditedStrip({ statuses, mode = 'pins', onPropose }: { statuses: BoardStatus[]; mode?: BoardMode; onPropose: (boardId: string) => void }) {
  const edited = statuses.flatMap((status): Board[] => (status.board && status.entry?.draft ? [status.board] : []))
  if (edited.length === 0) return null
  return (
    <div className="edited-strip">
      <span>Edited in this browser, not proposed yet:</span>
      {edited.map((board) => (
        <span key={board.id} className="row">
          <a href={routeHref({ view: 'board', id: board.id, mode })}>{board.name}</a>
          <button type="button" className="btn btn-sm" onClick={() => onPropose(board.id)}>
            Propose
          </button>
        </span>
      ))}
    </div>
  )
}
