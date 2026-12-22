import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import { useMemo, useRef, useState } from 'react'
import { absoluteRect, cells, DEFAULT_BOX_SIZE, DEFAULT_NOTE_SIZE, findBox, itemsOf } from '../../core/architecture'
import type { Architecture, Board } from '../../core/schema'
import { CONNECTION_KIND_LABELS, type ConnectionKind } from '../../core/system'
import { addBoxAt, addNoteAt, connectSelection, selectArch } from '../../state/archActions'
import { useBoardStatus, useSystem, type BoardStatus } from '../../state/hooks'
import { NO_ARCH_SELECTION, useStore } from '../../state/store'
import { BoardUnavailable } from '../board/BoardUnavailable'
import { IssueList } from '../board/IssueList'
import { kindColor } from '../overview/kinds'
import { ArchInspector, type Fresh } from './ArchInspector'
import { ArchOutline } from './ArchOutline'
import { BoardDiagram } from './Diagram'
import { exportPng, nextPaint } from './exportPng'
import { GRID, lineKind } from './toFlow'

/** A place for something new: the given spot, moved down and right until nothing else starts exactly there. */
function freeSpot(architecture: Architecture, x: number, y: number): [number, number] {
  const corners = new Set(itemsOf(architecture).flatMap((item) => absoluteRect(architecture, item.id) ?? []).map((rect) => `${rect.x},${rect.y}`))
  while (corners.has(`${x},${y}`)) {
    x += 1
    y += 1
  }
  return [x, y]
}

function Editor({ boardId, status, board }: { boardId: string; status: BoardStatus; board: Board }) {
  const flow = useReactFlow()
  const system = useSystem()
  const selection = useStore((state) => state.archSelection[boardId] ?? NO_ARCH_SELECTION)
  const canvas = useRef<HTMLDivElement>(null)
  /** What was just made: the inspector puts the cursor in its name, text or label. Anything selected later is left alone, so that keys still act on the canvas. */
  const [fresh, setFresh] = useState<Fresh | null>(null)
  const madeItem = (id: string | null) => setFresh(id === null ? null : { type: 'item', id })
  const madeLine = (id: string | null | undefined) => setFresh(id == null ? null : { type: 'line', id })
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const architecture = board.architecture

  const diagramIssues = useMemo(() => status.issues.filter((issue) => issue.boxId !== undefined || issue.lineId !== undefined), [status.issues])
  const selectedBoxes = selection.items.filter((id) => findBox(architecture, id))
  const empty = architecture.boxes.length === 0 && architecture.notes.length === 0
  // The kinds the lines of this diagram use, for the colour key above the canvas.
  const kinds = useMemo(() => {
    const used = new Set<ConnectionKind>()
    for (const line of architecture.lines) {
      const kind = lineKind(line, system.connections)
      if (kind) used.add(kind)
    }
    return [...used]
  }, [architecture.lines, system.connections])

  /** The middle of what is on screen, as the top left cell of something of the given size. */
  const middle = (size: [number, number]): [number, number] => {
    const box = canvas.current?.getBoundingClientRect()
    const at = box ? flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, { snapToGrid: false }) : { x: 0, y: 0 }
    return freeSpot(architecture, cells(at.x / GRID - size[0] / 2), cells(at.y / GRID - size[1] / 2))
  }

  /** Auto-connect made these lines. A single one is ready to be labelled; several are left selected together. */
  const connected = (made: string[]) => madeLine(made.length === 1 ? made[0] : null)

  const addBox = (offboard: boolean) => {
    madeItem(addBoxAt(boardId, { name: offboard ? 'Other board' : 'New box', at: middle(DEFAULT_BOX_SIZE), offboard }))
  }

  const onExport = async () => {
    const root = canvas.current
    if (!root) return
    setExporting(true)
    setExportError(null)
    try {
      // The picture is of the design: nothing selected, no handles.
      selectArch(boardId, {})
      await nextPaint()
      await exportPng(root, flow.getNodesBounds(flow.getNodes()), `${boardId}-architecture.png`)
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="board-view">
      <ArchOutline boardId={boardId} board={board} system={system} selection={selection} />

      <section className="chip-panel" aria-label="Architecture diagram">
        <div className="chip-toolbar">
          <div className="row" role="group" aria-label="Add">
            <button type="button" className="btn btn-sm" onClick={() => addBox(false)}>
              + Box
            </button>
            <button type="button" className="btn btn-sm" onClick={() => madeItem(addNoteAt(boardId, middle(DEFAULT_NOTE_SIZE)))}>
              + Note
            </button>
            <button type="button" className="btn btn-sm" title="A box that stands for another board, or anything else outside this one" onClick={() => addBox(true)}>
              + Off-board
            </button>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={selectedBoxes.length < 2}
            title={selectedBoxes.length < 2 ? 'Select two or more boxes (Shift-click), then Connect draws a line from the first to each of the others' : 'Draw a line from the first selected box to each of the others'}
            onClick={() => connected(connectSelection(boardId))}
          >
            Connect
          </button>
          <div className="grow" />
          {kinds.length > 0 && (
            <div className="legend" aria-label="Line colours">
              {kinds.map((kind) => (
                <span key={kind}>
                  <i className="arch-line-swatch" style={{ background: kindColor(kind).fill }} /> {CONNECTION_KIND_LABELS[kind]}
                </span>
              ))}
            </div>
          )}
          <button type="button" className="btn btn-sm" disabled={empty || exporting} title="Download the diagram as a picture, in light colours" onClick={() => void onExport()}>
            {exporting ? 'Exporting…' : 'Export PNG'}
          </button>
        </div>

        <div className="arch-canvas" ref={canvas}>
          <BoardDiagram boardId={boardId} board={board} mcu={status.mcu} issues={status.issues} system={system} onBoxCreated={madeItem} onLineCreated={madeLine} />
          {empty && (
            <div className="arch-empty">
              <p className="panel-heading">No diagram yet</p>
              <p>Double-click here, or use + Box, to place the first block of {board.name}.</p>
            </div>
          )}
          {exportError !== null && (
            <div className="chip-banner" role="alert">
              <span>The picture could not be made: {exportError}</span>
              <button type="button" className="btn btn-sm" onClick={() => setExportError(null)}>
                Dismiss
              </button>
            </div>
          )}
        </div>

        <IssueList boardId={boardId} issues={diagramIssues} />
      </section>

      <ArchInspector boardId={boardId} status={status} system={system} selection={selection} fresh={fresh} onFreshTaken={() => setFresh(null)} onConnected={connected} />
    </div>
  )
}

/** The block diagram of one board: outline, canvas, details. Same layout as the pin view, one switch away from it. */
export function ArchView({ boardId }: { boardId: string }) {
  const status = useBoardStatus(boardId)
  if (!status.entry || !status.board) return <BoardUnavailable boardId={boardId} entry={status.entry} />
  return (
    <ReactFlowProvider>
      <Editor boardId={boardId} status={status} board={status.board} />
    </ReactFlowProvider>
  )
}
