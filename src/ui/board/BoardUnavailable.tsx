import type { BoardEntry } from '../../state/store'

/** Shown in place of a board's views when there is no such board, or its file cannot be read. */
export function BoardUnavailable({ boardId, entry }: { boardId: string; entry: BoardEntry | undefined }) {
  if (!entry) {
    return (
      <div className="chip-empty">
        <p>There is no board "{boardId}".</p>
        <a href="#/overview">Back to the overview</a>
      </div>
    )
  }
  return (
    <div className="overview">
      <h2>configs/{boardId}.yaml could not be read</h2>
      <div className="notice notice-error">
        <ul className="plain">{entry.published?.errors.map((error) => <li key={error}>{error}</li>)}</ul>
      </div>
      <p className="muted">Fix the file in the repository. The app shows the board again once the file is valid.</p>
    </div>
  )
}
