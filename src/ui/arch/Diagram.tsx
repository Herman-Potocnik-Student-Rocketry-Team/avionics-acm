import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  Panel,
  ReactFlow,
  useReactFlow,
  type EdgeChangeset,
  type FinalConnectionState,
  type NodeChangeset,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { boxAt, dropTarget, findBox, findItem, layoutSegments, lineSegments, moveItems, roomAt, topLevel } from '../../core/architecture'
import type { McuIndex } from '../../core/resolve'
import { SIDES, type Architecture, type Board, type Side } from '../../core/schema'
import type { Issue } from '../../core/validate'
import { addBoxAt, archSelection, connectBoxes, dropItems, nudgeSelection, removeSelection, resizeItemTo, selectArch } from '../../state/archActions'
import type { SystemState } from '../../state/hooks'
import { NO_ARCH_SELECTION, useStore } from '../../state/store'
import { isTextField } from '../../state/typing'
import { LineEdge } from './LineEdge'
import { BoxNode, DiagramActions, LegendNode, NoteNode, type DiagramHandlers } from './nodes'
import { boardEdges, boardNodes, GRID, LEGEND_ID, nodeRects, reconcile, type ArchNode, type LineEdgeType } from './toFlow'

// Outside the component: the canvas must be given the same objects on every render.
const NODE_TYPES = { box: BoxNode, note: NoteNode, legend: LegendNode }
const EDGE_TYPES = { line: LineEdge }
const SNAP: [number, number] = [GRID, GRID]
/** In this version of the diagram library a bare number is pixels, so the margin is given as a share of the window. */
const FIT = { padding: '8%', maxZoom: 1 } as const
const ADD_TO_SELECTION = ['Meta', 'Control', 'Shift']

const isSide = (value: unknown): value is Side => (SIDES as readonly unknown[]).includes(value)

/** Zoom buttons, in the place and style the chip view has them. */
export function ZoomControls() {
  const flow = useReactFlow()
  return (
    <Panel position="bottom-right" className="arch-zoom">
      <button type="button" className="btn btn-sm" onClick={() => void flow.zoomIn({ duration: 150 })} aria-label="Zoom in">
        +
      </button>
      <button type="button" className="btn btn-sm" onClick={() => void flow.zoomOut({ duration: 150 })} aria-label="Zoom out">
        −
      </button>
      <button type="button" className="btn btn-sm" onClick={() => void flow.fitView({ ...FIT, duration: 200 })}>
        Fit
      </button>
    </Panel>
  )
}

/** A copy that is cheap to make and safe to move things around in: positions only. */
function geometryCopy(architecture: Architecture): Architecture {
  return { ...architecture, boxes: architecture.boxes.map((box) => ({ ...box })), notes: architecture.notes.map((note) => ({ ...note })) }
}

type Move = { id: string; at: [number, number] }

/** The diagram as it is in the store right now, for handlers that run after the render they were made in. */
function liveArchitecture(boardId: string): Architecture | undefined {
  const entry = useStore.getState().boards[boardId]
  return (entry?.draft ?? entry?.published?.board)?.architecture
}

function movesOf(nodes: ArchNode[]): Move[] {
  return nodes.filter((node) => node.type === 'box' || node.type === 'note').map((node) => ({ id: node.id, at: [node.position.x / GRID, node.position.y / GRID] }))
}

/**
 * The editable diagram of one board.
 *
 * The board's config is the source of truth: nodes and edges are derived from it, and
 * the selection lives in the store. The canvas keeps a state of its own only so that a
 * drag or a resize can run; when the gesture ends, the result is written to the board
 * once, as one undo step.
 */
export function BoardDiagram({
  boardId,
  board,
  mcu,
  issues,
  system,
  onBoxCreated,
  onLineCreated,
}: {
  boardId: string
  board: Board
  mcu: McuIndex | null
  issues: Issue[]
  system: SystemState
  /** A box was placed on the canvas itself; the view may want to put the cursor in its name. */
  onBoxCreated?: (id: string) => void
  /** A line was drawn by hand: the inspector puts the cursor in its label. */
  onLineCreated?: (id: string) => void
}) {
  const flow = useReactFlow<ArchNode, LineEdgeType>()
  const selection = useStore((state) => state.archSelection[boardId] ?? NO_ARCH_SELECTION)
  const focus = useStore((state) => state.archFocus)
  const setArchFocus = useStore((state) => state.setArchFocus)
  /** The box that what is being dragged would be nested into. */
  const [hint, setHint] = useState<string | null>(null)
  const architecture = board.architecture
  // A diagram that has something in it opens fitted to the window. An empty one does not: the library would
  // otherwise fit to the first box as it is placed, and pull it away from under the pointer.
  const [fitOnOpen] = useState(() => architecture.boxes.length + architecture.notes.length > 0)

  const boardNames = useMemo(() => new Map(system.boards.map((each) => [each.id, each.name])), [system.boards])
  const selectedItems = useMemo(() => new Set(selection.items), [selection.items])
  const selectedLines = useMemo(() => new Set(selection.lines), [selection.lines])
  // Connect draws from the first selected box. Shown on the canvas, because a selection made by dragging has no obvious first.
  const hub = useMemo(() => {
    const boxes = selection.items.filter((id) => findBox(architecture, id))
    return boxes.length >= 2 ? (boxes[0] ?? null) : null
  }, [selection.items, architecture])

  const derived = useMemo(
    () => boardNodes({ board, mcu, issues, boardNames, editable: true, selected: selectedItems, hub, dropTarget: hint }),
    [board, mcu, issues, boardNames, selectedItems, hub, hint],
  )
  const [canvas, setCanvas] = useState(() => ({ source: derived, nodes: derived }))
  let nodes = canvas.nodes
  if (canvas.source !== derived) {
    // A drag or a resize is going on while the canvas marks a node so. The library takes the mark off again
    // however the gesture ends, also when it is cancelled and no callback of ours runs.
    const midGesture = canvas.nodes.some((node) => node.dragging || node.resizing)
    nodes = reconcile(canvas.nodes, derived, midGesture)
    setCanvas({ source: derived, nodes })
  }

  // Lines are laid out from where the nodes are right now, so they follow a drag as it happens.
  const edges = useMemo(() => {
    const rects = nodeRects(nodes)
    const rectOf = (id: string) => rects.get(id) ?? null
    const layout = layoutSegments(lineSegments(architecture, { rectOf }))
    return boardEdges({ board, layout, rectOf, connections: system.connections, issues, editable: true, selected: selectedLines })
  }, [nodes, board, architecture, system.connections, issues, selectedLines])

  const onNodesChange = useCallback(
    (changes: NodeChangeset<ArchNode>) => {
      const picks = changes.getByType('select')
      if (picks.length > 0) {
        const current = archSelection(boardId)
        let items = current.items
        for (const pick of picks) {
          if (pick.id === LEGEND_ID) continue
          if (pick.selected) items = items.includes(pick.id) ? items : [...items, pick.id]
          else if (items.includes(pick.id)) items = items.filter((id) => id !== pick.id)
        }
        if (items !== current.items) selectArch(boardId, { items, lines: current.lines })
      }
      setCanvas((current) => ({ source: current.source, nodes: changes.applyTo(current.nodes) }))
    },
    [boardId],
  )

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<LineEdgeType>) => {
      const picks = changes.getByType('select')
      if (picks.length === 0) return
      const current = archSelection(boardId)
      let lines = current.lines
      for (const pick of picks) {
        if (pick.selected) lines = lines.includes(pick.id) ? lines : [...lines, pick.id]
        else if (lines.includes(pick.id)) lines = lines.filter((id) => id !== pick.id)
      }
      if (lines !== current.lines) selectArch(boardId, { items: current.items, lines })
    },
    [boardId],
  )

  const onDrag = useCallback(
    (dragged: ArchNode[]) => {
      // Would letting go here put the dragged item into another box? Then show which.
      const moves = movesOf(dragged)
      const trial = geometryCopy(architecture)
      moveItems(trial, moves)
      const tops = topLevel(trial, moves.map((move) => move.id))
      const only = tops.length === 1 ? tops[0] : undefined
      if (only === undefined) return setHint(null)
      const moving = new Set(moves.map((move) => move.id))
      const target = dropTarget(trial, only, moving)
      setHint(target !== (findItem(trial, only)?.parent ?? null) ? target : null)
    },
    [architecture],
  )

  const onDragStop = useCallback(
    (dragged: ArchNode[]) => {
      setHint(null)
      dropItems(boardId, movesOf(dragged))
    },
    [boardId],
  )

  const handlers = useMemo<DiagramHandlers>(
    () => ({
      onResizeEnd: (id, rect) => {
        resizeItemTo(boardId, id, [rect.x / GRID, rect.y / GRID], [rect.width / GRID, rect.height / GRID])
      },
      onLineClick: (id, add) => {
        const current = archSelection(boardId)
        if (!add) selectArch(boardId, { lines: [id] })
        else selectArch(boardId, { items: current.items, lines: current.lines.includes(id) ? current.lines.filter((line) => line !== id) : [...current.lines, id] })
      },
    }),
    [boardId],
  )

  // A double click puts a box there: on empty canvas with its middle under the pointer, inside a box that has room for it.
  const placeBox = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const live = liveArchitecture(boardId)
      if (!live) return
      const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })
      const at = roomAt(live, point.x / GRID, point.y / GRID)
      if (at === null) return
      const id = addBoxAt(boardId, { name: 'New box', at })
      if (id !== null) onBoxCreated?.(id)
    },
    [boardId, flow, onBoxCreated],
  )

  const drawn = useCallback(
    (id: string | null) => {
      if (id !== null) onLineCreated?.(id)
    },
    [onLineCreated],
  )

  // A drag from a side that ends on the body of a box, not on one of its sides: the line goes to that box, its side chosen automatically.
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || !state.fromNode) return
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      if (!point) return
      const at = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY }, { snapToGrid: false })
      const from = state.fromNode.id
      const live = liveArchitecture(boardId)
      if (!live) return
      // Let go on the box the drag started from: nothing. Looking past that box would find the one it sits in.
      const target = boxAt(live, at.x / GRID, at.y / GRID)
      if (target === null || target === from) return
      const side = state.fromHandle?.id
      drawn(connectBoxes(boardId, { from, to: target, from_side: isSide(side) ? side : null, to_side: null }))
    },
    [boardId, flow, drawn],
  )

  // Arriving from a finding or from the outline of another view: select what was asked for and bring it into view.
  useEffect(() => {
    if (!focus || focus.boardId !== boardId) return
    const line = focus.lineId !== undefined ? architecture.lines.find((candidate) => candidate.id === focus.lineId) : undefined
    const item = focus.itemId !== undefined ? findItem(architecture, focus.itemId) : undefined
    if (item) selectArch(boardId, { items: [item.id] })
    else if (line) selectArch(boardId, { lines: [line.id] })
    const show = item ? [item.id] : line ? [line.from, line.to] : []
    if (show.length > 0) void flow.fitView({ nodes: show.map((id) => ({ id })), padding: '30%', maxZoom: 1, duration: 250 })
    setArchFocus(null)
  }, [focus, boardId, architecture, flow, setArchFocus])

  // Keys work while the pointer is over the canvas area or nothing in particular has the focus; never while typing in a field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (isTextField(target) || target instanceof HTMLSelectElement || document.querySelector('dialog[open]')) return
      const active = document.activeElement
      if (active && active !== document.body && !active.closest('.arch-canvas')) return
      const current = archSelection(boardId)
      const some = current.items.length > 0 || current.lines.length > 0
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
      if ((event.key === 'Delete' || event.key === 'Backspace') && some) {
        event.preventDefault()
        removeSelection(boardId)
      } else if (event.key === 'Escape' && some) {
        selectArch(boardId, {})
      } else if (step && current.items.length > 0) {
        event.preventDefault()
        nudgeSelection(boardId, step[0] ?? 0, step[1] ?? 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [boardId])

  return (
    <DiagramActions.Provider value={handlers}>
      <ReactFlow<ArchNode, LineEdgeType>
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        // The library calls these for a drag of the selection rectangle too. Its onSelectionDrag callbacks come on top
        // of them, so they are left alone: a drop taken twice would nest what was just nested a second time.
        onNodeDrag={(_event, _node, dragged) => onDrag(dragged)}
        onNodeDragStop={(_event, _node, dragged) => onDragStop(dragged)}
        onConnect={(connection) =>
          drawn(
            connectBoxes(boardId, {
              from: connection.source,
              to: connection.target,
              from_side: isSide(connection.sourceHandle) ? connection.sourceHandle : null,
              to_side: isSide(connection.targetHandle) ? connection.targetHandle : null,
            }),
          )
        }
        onConnectEnd={onConnectEnd}
        onPaneClick={(event) => {
          if (event.detail === 2) placeBox(event)
        }}
        onNodeDoubleClick={(event, node) => {
          if (node.type === 'box') placeBox(event)
        }}
        connectionMode={ConnectionMode.Loose}
        connectionLineType={ConnectionLineType.SmoothStep}
        connectionRadius={24}
        snapToGrid
        snapGrid={SNAP}
        zIndexMode="auto"
        multiSelectionKeyCode={ADD_TO_SELECTION}
        deleteKeyCode={null}
        disableKeyboardA11y
        zoomOnDoubleClick={false}
        minZoom={0.2}
        maxZoom={2}
        fitView={fitOnOpen}
        fitViewOptions={FIT}
        attributionPosition="bottom-left"
      >
        <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.5} />
        <ZoomControls />
      </ReactFlow>
    </DiagramActions.Provider>
  )
}
