import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeChangeset,
  type FinalConnectionState,
  type NodeChangeset,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { useCallback, useMemo, useRef, useState } from 'react'
import { cells } from '../../core/architecture'
import { buildPlane } from '../../core/plane'
import { CONNECTION_KIND_LABELS, type ConnectionKind } from '../../core/system'
import { setFrame } from '../../state/archActions'
import { useAllBoardStatuses, useSystem } from '../../state/hooks'
import { ConnectionPanel } from '../overview/ConnectionPanel'
import { EditedStrip } from '../overview/EditedStrip'
import { kindColor } from '../overview/kinds'
import { NewConnectionDialog } from '../overview/NewConnectionDialog'
import { connectionIssues } from '../overview/SystemView'
import { ZoomControls } from './Diagram'
import { exportPng, nextPaint, type ExportArea } from './exportPng'
import { LineEdge } from './LineEdge'
import { BoxNode, DiagramActions, FrameNode, LegendNode, NoteNode, type DiagramHandlers } from './nodes'
import { GRID, isLinkEdge, linkIdOf, nodeRects, planeEdges, planeNodes, reconcile, type ArchNode, type LineEdgeType, type PlaneBoard } from './toFlow'

// Outside the component: the canvas must be given the same objects on every render.
const NODE_TYPES = { frame: FrameNode, box: BoxNode, note: NoteNode, legend: LegendNode }
const EDGE_TYPES = { line: LineEdge }
const SNAP: [number, number] = [GRID, GRID]
const FIT = { padding: '6%', maxZoom: 1 } as const

/** Room a picture needs around an open stub for its dot and the name beyond it, in pixels. */
const STUB_ROOM = { length: 44, name: 7, line: 28 }

/** What to capture for a picture: the frames, and the stubs with their names, which reach out past them. */
function pictureArea(frames: ExportArea, edges: LineEdgeType[]): ExportArea {
  let left = frames.x
  let top = frames.y
  let right = frames.x + frames.width
  let bottom = frames.y + frames.height
  for (const edge of edges) {
    const data = edge.data
    if (!data || data.to !== null) continue
    const reach = (data.reach ?? STUB_ROOM.length) + 16
    const name = data.label.length * STUB_ROOM.name + 16
    const { x, y, side } = data.from
    if (side === 'left') left = Math.min(left, x - reach - name)
    else if (side === 'right') right = Math.max(right, x + reach + name)
    else if (side === 'top') top = Math.min(top, y - reach - STUB_ROOM.line)
    else bottom = Math.max(bottom, y + reach + STUB_ROOM.line)
    if (side === 'top' || side === 'bottom') {
      left = Math.min(left, x - name / 2)
      right = Math.max(right, x + name / 2)
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function Plane({ onPropose }: { onPropose: (boardId: string) => void }) {
  const flow = useReactFlow<ArchNode, LineEdgeType>()
  const system = useSystem()
  const statuses = useAllBoardStatuses()
  const canvas = useRef<HTMLDivElement>(null)
  /** The connection whose lines are selected. Its details are shown beside the canvas. */
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** The boards that start ticked in the dialog for a new connection. Null: the dialog is closed. */
  const [adding, setAdding] = useState<string[] | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const plane = useMemo(() => buildPlane(system.boards, system.connections), [system])
  const boards = useMemo(
    () =>
      new Map(
        statuses.flatMap((status): [string, PlaneBoard][] =>
          status.board ? [[status.board.id, { board: status.board, mcu: status.mcu, issues: status.issues, draft: !!status.entry?.draft, errors: status.counts.error, warnings: status.counts.warning }]] : [],
        ),
      ),
    [statuses],
  )
  const boardNames = useMemo(() => new Map(system.boards.map((board) => [board.id, board.name])), [system.boards])
  const selected = system.connections.find((connection) => connection.id === selectedId) ?? null
  const selectedConnection = selected?.id ?? null

  const derived = useMemo(() => planeNodes(plane, boards, boardNames), [plane, boards, boardNames])
  // As in a board's own diagram: the configs are the source of truth, and the canvas keeps a state of its own only so that a drag can run.
  const [state, setState] = useState(() => ({ source: derived, nodes: derived }))
  let nodes = state.nodes
  if (state.source !== derived) {
    // A frame is being dragged while the canvas marks it so; the library takes the mark off however the drag ends.
    nodes = reconcile(state.nodes, derived, state.nodes.some((node) => node.dragging))
    setState({ source: derived, nodes })
  }

  const severities = useMemo(() => {
    const worst = new Map<string, 'error' | 'warning'>()
    for (const connection of system.connections) {
      const found = connectionIssues(statuses, connection.id)
      if (found.some((issue) => issue.severity === 'error')) worst.set(connection.id, 'error')
      else if (found.some((issue) => issue.severity === 'warning')) worst.set(connection.id, 'warning')
    }
    return worst
  }, [system.connections, statuses])

  // Lines are laid out from where the frames are right now, so they follow a frame as it is dragged.
  const edges = useMemo(
    () => planeEdges({ plane, boards, rects: nodeRects(nodes), connections: system.connections, severityOf: (id) => severities.get(id) ?? null, selectedConnection }),
    [plane, boards, nodes, system.connections, severities, selectedConnection],
  )

  const connectionOf = useCallback((edgeId: string) => (isLinkEdge(edgeId) ? (plane.links.find((link) => link.id === linkIdOf(edgeId))?.connectionId ?? null) : null), [plane.links])

  const onNodesChange = useCallback((changes: NodeChangeset<ArchNode>) => setState((current) => ({ source: current.source, nodes: changes.applyTo(current.nodes) })), [])

  // A connection of several boards is several lines that are selected as one. A click on one of them reaches this
  // as "the others are no longer selected", which must not clear the selection; a click on empty canvas clears all of them.
  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<LineEdgeType>) => {
      const picks = changes.getByType('select')
      if (picks.length === 0) return
      const picked = picks.flatMap((pick) => (pick.selected ? (connectionOf(pick.id) ?? []) : []))[0]
      if (picked !== undefined) return setSelectedId(picked)
      const mine = plane.links.filter((link) => link.connectionId === selectedConnection).length
      const dropped = picks.filter((pick) => !pick.selected && connectionOf(pick.id) === selectedConnection).length
      if (mine > 0 && dropped >= mine) setSelectedId(null)
    },
    [connectionOf, plane.links, selectedConnection],
  )

  const handlers = useMemo<DiagramHandlers>(
    () => ({
      onLineClick: (edgeId) => {
        const connectionId = connectionOf(edgeId)
        if (connectionId !== null) setSelectedId(connectionId)
      },
    }),
    [connectionOf],
  )

  const onDragStop = useCallback(
    (dragged: ArchNode[]) => {
      for (const node of dragged) {
        if (node.type !== 'frame') continue
        const frame = plane.frames.find((candidate) => candidate.boardId === node.data.boardId)
        const at: [number, number] = [cells(node.position.x / GRID), cells(node.position.y / GRID)]
        // Put down where it was: nothing to save. Saving would turn a board nobody arranged into an edited one.
        if (frame && (frame.at[0] !== at[0] || frame.at[1] !== at[1])) setFrame(frame.boardId, at)
      }
    },
    [plane.frames],
  )

  const boardOfFrame = useCallback(
    (nodeId: string | null) => {
      const node = nodeId === null ? undefined : nodes.find((candidate) => candidate.id === nodeId)
      return node?.type === 'frame' ? node.data.boardId : null
    },
    [nodes],
  )

  const connectBoards = useCallback((from: string | null, to: string | null) => {
    if (from !== null && to !== null && from !== to) setAdding([from, to])
  }, [])

  // A drag from a board that is let go over another board, not on one of its four dots: the same thing.
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connection: FinalConnectionState) => {
      if (connection.isValid || !connection.fromNode) return
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      if (!point) return
      const at = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY }, { snapToGrid: false })
      const under = nodes.find(
        (node) => node.type === 'frame' && at.x >= node.position.x && at.x <= node.position.x + (node.width ?? 0) && at.y >= node.position.y && at.y <= node.position.y + (node.height ?? 0),
      )
      connectBoards(boardOfFrame(connection.fromNode.id), under?.type === 'frame' ? under.data.boardId : null)
    },
    [flow, nodes, boardOfFrame, connectBoards],
  )

  const onExport = async () => {
    const root = canvas.current
    if (!root) return
    setExporting(true)
    setExportError(null)
    try {
      // The picture is of the design: nothing selected.
      setSelectedId(null)
      await nextPaint()
      await exportPng(root, pictureArea(flow.getNodesBounds(flow.getNodes()), edges), 'avionics-architecture.png')
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error))
    } finally {
      setExporting(false)
    }
  }

  // The kinds of the connections that are drawn, for the colour key.
  const kinds = useMemo(() => [...new Set<ConnectionKind>(plane.links.map((link) => link.kind))], [plane.links])
  const open = plane.links.some((link) => link.to === null)
  const noBoards = plane.frames.length === 0

  return (
    <div className="plane">
      <div className="plane-head">
        <div>
          <h2>All boards on one plane</h2>
          <p className="muted">Each board's block diagram in a frame of its own, joined by the connections between boards. Drag a board to arrange the plane; double-click it to work on its diagram.</p>
        </div>
        <div className="row">
          <button type="button" className="btn" disabled={noBoards || exporting} title="Download the plane as a picture, in light colours" onClick={() => void onExport()}>
            {exporting ? 'Exporting…' : 'Export PNG'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setAdding([])}>
            + Connection
          </button>
        </div>
      </div>

      <div className="plane-strips">
        <EditedStrip statuses={statuses} mode="architecture" onPropose={onPropose} />
        {system.connections.length === 0 && !noBoards && (
          <p className="plane-hint">
            <b>No lines between boards yet.</b> A line appears here for every connection between boards. Add one with + Connection, or drag from one board to another. To say which block of a board it meets, open that
            board's diagram, draw a line into an off-board box and tie the line to the connection.
          </p>
        )}
        {exportError !== null && (
          <p className="plane-hint" role="alert">
            The picture could not be made: {exportError}
          </p>
        )}
      </div>

      <div className="plane-body">
        <section className="plane-canvas" aria-label="Diagrams of all boards">
          <div className="arch-canvas arch-plane" ref={canvas}>
            <DiagramActions.Provider value={handlers}>
              <ReactFlow<ArchNode, LineEdgeType>
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeDragStop={(_event, _node, dragged) => onDragStop(dragged)}
                onConnect={(connection) => connectBoards(boardOfFrame(connection.source), boardOfFrame(connection.target))}
                onConnectEnd={onConnectEnd}
                isValidConnection={(connection) => connection.source !== connection.target}
                connectionMode={ConnectionMode.Loose}
                connectionLineType={ConnectionLineType.SmoothStep}
                connectionRadius={24}
                snapToGrid
                snapGrid={SNAP}
                zIndexMode="manual"
                deleteKeyCode={null}
                disableKeyboardA11y
                zoomOnDoubleClick={false}
                minZoom={0.1}
                maxZoom={2}
                fitView
                fitViewOptions={FIT}
                attributionPosition="bottom-left"
              >
                <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.5} />
                <ZoomControls />
              </ReactFlow>
            </DiagramActions.Provider>
            {noBoards && (
              <div className="arch-empty">
                <p className="panel-heading">No boards yet</p>
                <p>Add a board with + New board. Its diagram gets a frame here.</p>
              </div>
            )}
          </div>
          {(kinds.length > 0 || open) && (
            <div className="plane-key legend" aria-label="What the lines mean">
              {kinds.map((kind) => (
                <span key={kind}>
                  <i className="arch-line-swatch" data-dashed={kind === 'rf' || undefined} style={{ background: kindColor(kind).fill }} /> {CONNECTION_KIND_LABELS[kind]}
                </span>
              ))}
              {open && (
                <span>
                  <svg className="plane-key-open" viewBox="0 0 22 8" width="22" height="8" aria-hidden="true">
                    <path d="M0 4h12" strokeDasharray="4 2.5" />
                    <circle cx="17" cy="4" r="3" />
                  </svg>{' '}
                  only one board on it so far
                </span>
              )}
              <span>Select a line for details.</span>
            </div>
          )}
        </section>

        {selected && (
          <div className="plane-side">
            <ConnectionPanel connection={selected} statuses={statuses} issues={connectionIssues(statuses, selected.id)} onClose={() => setSelectedId(null)} onRenamed={setSelectedId} />
          </div>
        )}
      </div>

      {adding !== null && (
        <NewConnectionDialog
          statuses={statuses}
          existing={system.connections}
          presetBoardIds={adding}
          onClose={() => setAdding(null)}
          onCreated={(connectionId) => {
            setSelectedId(connectionId)
            setAdding(null)
          }}
        />
      )}
    </div>
  )
}

/** The block diagrams of all boards on one plane, joined by the connections between the boards. */
export function PlaneView({ onPropose }: { onPropose: (boardId: string) => void }) {
  return (
    <ReactFlowProvider>
      <Plane onPropose={onPropose} />
    </ReactFlowProvider>
  )
}
