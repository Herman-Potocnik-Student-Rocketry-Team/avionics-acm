import type { Issue } from '../../core/validate'
import { routeHref } from '../../state/hooks'
import { useStore } from '../../state/store'

const LABEL = { error: 'Error', warning: 'Warning', open: 'Open' } as const
const ORDER = { error: 0, warning: 1, open: 2 } as const

/**
 * The findings of a board. A click goes to what the finding is about: a box or a line
 * of the architecture diagram opens the diagram on it, everything else the pin view.
 */
export function IssueList({ boardId, issues }: { boardId: string; issues: Issue[] }) {
  const select = useStore((state) => state.select)
  const setArchFocus = useStore((state) => state.setArchFocus)
  if (issues.length === 0) return null
  const sorted = [...issues].sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
  const go = (issue: Issue) => {
    if (issue.boxId !== undefined || issue.lineId !== undefined) {
      setArchFocus({ boardId, ...(issue.boxId !== undefined ? { itemId: issue.boxId } : {}), ...(issue.lineId !== undefined ? { lineId: issue.lineId } : {}) })
      window.location.hash = routeHref({ view: 'board', id: boardId, mode: 'architecture' })
      return
    }
    if (issue.busId) select(boardId, { type: 'bus', busId: issue.busId })
    else if (issue.deviceId) select(boardId, { type: 'device', deviceId: issue.deviceId })
    else if (issue.pin) select(boardId, { type: 'pin', pin: issue.pin })
    else if (issue.connectionId) select(boardId, { type: 'connection', connectionId: issue.connectionId })
    else return
    window.location.hash = routeHref({ view: 'board', id: boardId, mode: 'pins' })
  }
  return (
    <div className="issues" aria-label="Checks">
      {sorted.map((issue, index) => (
        <button type="button" key={`${issue.code}-${index}`} className="issue" onClick={() => go(issue)}>
          <span className={`sev sev-${issue.severity}`}>{LABEL[issue.severity]}</span>
          <span>{issue.message}</span>
        </button>
      ))}
    </div>
  )
}
