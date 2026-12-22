import { ancestorsOf, attachBox, findBox } from '../../core/architecture'
import { BOX_COLORS, type ArchBox, type ArchNote, type Board, type BoxColor } from '../../core/schema'
import { editArchitecture, selectArch } from '../../state/archActions'
import type { SystemState } from '../../state/hooks'
import type { ArchSelection } from '../../state/store'
import { boxColor } from '../board/colors'
import { kindColor } from '../overview/kinds'
import { colorVars } from './nodes'
import { lineKind } from './toFlow'

/** Boxes and notes as a tree: each one followed by what is inside it. */
function tree(board: Board): { item: ArchBox | ArchNote; depth: number }[] {
  const architecture = board.architecture
  const items = [...architecture.boxes, ...architecture.notes]
  const known = new Set(architecture.boxes.map((box) => box.id))
  const out: { item: ArchBox | ArchNote; depth: number }[] = []
  const seen = new Set<string>()
  const visit = (parent: string | null, depth: number) => {
    for (const item of items) {
      // An item whose parent is missing is listed at the top, so nothing in the file is ever hidden.
      const under = item.parent !== null && known.has(item.parent) ? item.parent : null
      if (under !== parent || seen.has(item.id)) continue
      seen.add(item.id)
      out.push({ item, depth })
      if ('name' in item) visit(item.id, depth + 1)
    }
  }
  visit(null, 0)
  // Boxes that contain each other are reachable from no top-level box.
  for (const item of items) if (!seen.has(item.id)) out.push({ item, depth: ancestorsOf(architecture, item.id).length })
  return out
}

export function ArchOutline({ boardId, board, system, selection }: { boardId: string; board: Board; system: SystemState; selection: ArchSelection }) {
  const architecture = board.architecture
  const rows = tree(board)
  const nameOf = (id: string) => findBox(architecture, id)?.name ?? id
  const ends = system.connections.filter((connection) => connection.boardIds.includes(boardId))
  const unused = BOX_COLORS.find((color) => !architecture.legend.some((entry) => entry.color === color)) ?? 'blue'

  // Click selects; with Shift, Ctrl or Cmd the click adds to the selection or takes away from it.
  const pick = (kind: 'items' | 'lines', id: string, add: boolean) => {
    if (!add) return selectArch(boardId, { [kind]: [id] })
    const list = selection[kind]
    selectArch(boardId, { ...selection, [kind]: list.includes(id) ? list.filter((other) => other !== id) : [...list, id] })
  }

  return (
    <nav className="panel panel-left" aria-label="Diagram contents">
      <div className="panel-section">
        <button
          type="button"
          className="outline-item"
          style={{ margin: '0 -0.5rem', width: 'calc(100% + 1rem)' }}
          aria-current={selection.items.length === 0 && selection.lines.length === 0}
          onClick={() => selectArch(boardId, {})}
        >
          <span className="grow">
            <span className="panel-heading">{board.name}</span>
            <br />
            <span className="small muted">{board.team} · architecture</span>
          </span>
        </button>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Boxes</span>
          <span className="small muted">{architecture.boxes.length}</span>
        </div>
        {rows.length === 0 && <div className="empty">Nothing drawn yet. Use + Box above the canvas, or double-click the canvas.</div>}
        <ul className="outline-list">
          {rows.map(({ item, depth }) => (
            <li key={item.id}>
              <button
                type="button"
                className="outline-item"
                style={{ paddingLeft: `${0.5 + depth * 0.875}rem` }}
                aria-current={selection.items.includes(item.id)}
                onClick={(event) => pick('items', item.id, event.shiftKey || event.metaKey || event.ctrlKey)}
              >
                {'name' in item ? (
                  <>
                    <i className="swatch" style={{ background: item.color ? boxColor(item.color).fill : 'var(--border-strong)' }} />
                    <span className="grow truncate">{item.name}</span>
                    <span className="small muted truncate">{item.offboard ? 'off-board' : item.part}</span>
                  </>
                ) : (
                  <>
                    <span className="small muted">Note</span>
                    <span className="grow truncate">{item.text.split('\n')[0] || 'Empty'}</span>
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Lines</span>
          <span className="small muted">{architecture.lines.length}</span>
        </div>
        {architecture.lines.length === 0 && <div className="empty">Drag from a side of a box to another box, or select boxes and press Connect.</div>}
        <ul className="outline-list">
          {architecture.lines.map((line) => {
            const kind = lineKind(line, system.connections)
            return (
              <li key={line.id}>
                <button type="button" className="outline-item" aria-current={selection.lines.includes(line.id)} onClick={(event) => pick('lines', line.id, event.shiftKey || event.metaKey || event.ctrlKey)}>
                  <i className="arch-line-swatch" data-dashed={line.style === 'dashed' || undefined} style={kind ? { background: kindColor(kind).fill } : undefined} />
                  <span className="grow truncate">
                    {nameOf(line.from)} {line.arrows === 'forward' ? '→' : line.arrows === 'both' ? '↔' : '—'} {nameOf(line.to)}
                  </span>
                  <span className="small muted truncate">{line.label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">Legend</span>
          <button type="button" className="btn btn-sm" onClick={() => editArchitecture(boardId, (target) => void target.legend.push({ color: unused, label: '' }))}>
            + Entry
          </button>
        </div>
        {architecture.legend.length === 0 && <div className="empty">Say what your box colours mean. The legend is drawn under the diagram.</div>}
        <div className="stack" style={{ gap: '0.25rem' }}>
          {architecture.legend.map((entry, index) => (
            <div key={index} className="arch-legend-edit">
              <select
                className="select input-sm arch-legend-color"
                aria-label="Colour"
                style={colorVars(entry.color)}
                value={entry.color}
                onChange={(event) =>
                  editArchitecture(boardId, (target) => {
                    const row = target.legend[index]
                    if (row) row.color = event.target.value as BoxColor
                  })
                }
              >
                {BOX_COLORS.map((color) => (
                  <option key={color} value={color}>
                    {color}
                  </option>
                ))}
              </select>
              <input
                className="input input-sm"
                aria-label="What the colour means"
                placeholder="What it means"
                value={entry.label}
                onChange={(event) =>
                  editArchitecture(boardId, (target) => {
                    const row = target.legend[index]
                    if (row) row.label = event.target.value
                  })
                }
              />
              <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove legend entry ${entry.label || entry.color}`} onClick={() => editArchitecture(boardId, (target) => void target.legend.splice(index, 1))}>
                ×
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="panel-section">
        <div className="section-head">
          <span className="section-title">To other boards</span>
        </div>
        {ends.length === 0 && <div className="empty">This board is on no connection yet. Connections are made in the pin view or on the Overview.</div>}
        <ul className="outline-list">
          {ends.map((connection) => {
            const at = attachBox(architecture, connection.id)
            const line = architecture.lines.find((candidate) => candidate.connection === connection.id)
            return (
              <li key={connection.id}>
                <button
                  type="button"
                  className="outline-item"
                  disabled={!line}
                  title={line ? 'Select the line tied to it' : 'No line is tied to it: on the combined plane it attaches to the board frame'}
                  aria-current={line ? selection.lines.includes(line.id) : false}
                  onClick={() => line && selectArch(boardId, { lines: [line.id] })}
                >
                  <i className="swatch" style={{ background: kindColor(connection.kind).fill, borderRadius: '9999px' }} />
                  <span className="mono grow truncate">{connection.id}</span>
                  <span className="small muted truncate">{at ? nameOf(at) : 'not drawn'}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </nav>
  )
}
