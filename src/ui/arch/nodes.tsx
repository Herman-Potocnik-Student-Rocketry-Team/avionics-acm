import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react'
import { createContext, useContext, type CSSProperties } from 'react'
import type { BoxColor, Side } from '../../core/schema'
import { routeHref } from '../../state/hooks'
import { boxColor } from '../board/colors'
import { GRID, type BoxNodeType, type Finding, type FrameNodeType, type LegendNodeType, type NoteNodeType } from './toFlow'

/** What the parts of a diagram can ask of the view around them. Empty on a canvas that is only looked at. */
export interface DiagramHandlers {
  /** Position and size are in canvas pixels, the position relative to the parent. */
  onResizeEnd?: (id: string, rect: { x: number; y: number; width: number; height: number }) => void
  onLineClick?: (id: string, add: boolean) => void
}

export const DiagramActions = createContext<DiagramHandlers | null>(null)

const SIDES: [Side, Position][] = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
]

/** Custom properties the box styles read. */
export function colorVars(color: BoxColor | null): CSSProperties | undefined {
  if (!color) return undefined
  const { fill, line } = boxColor(color)
  return { '--box-fill': fill, '--box-line': line } as CSSProperties
}

const WEB_LINK = /^https?:\/\/\S+\.\S+/

/** A finding is a small mark in the corner, never a fill: colours belong to the team. */
function Flag({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return null
  const worst = findings.some((finding) => finding.severity === 'error') ? 'error' : 'warning'
  return (
    <span className={`arch-flag arch-flag-${worst}`} title={findings.map((finding) => finding.message).join('\n')} aria-label={`${findings.length} finding${findings.length === 1 ? '' : 's'}`}>
      !
    </span>
  )
}

function Resizer({ id, selected }: { id: string; selected: boolean }) {
  const actions = useContext(DiagramActions)
  return (
    <NodeResizer
      isVisible={selected}
      minWidth={2 * GRID}
      minHeight={GRID}
      lineClassName="arch-resize-line"
      handleClassName="arch-resize-handle"
      onResizeEnd={(_event, rect) => actions?.onResizeEnd?.(id, rect)}
    />
  )
}

export function BoxNode({ id, data, selected = false }: NodeProps<BoxNodeType>) {
  const { box, group, link } = data
  const links = box.links.filter((entry) => WEB_LINK.test(entry.url))
  const tag = box.offboard ? `Off-board${data.stands ? ` · ${data.stands}` : ''}` : null

  return (
    <div
      className="arch-box"
      data-group={group || undefined}
      data-offboard={data.offboard || undefined}
      data-dashed={box.border === 'dashed' || undefined}
      data-colored={box.color !== null || undefined}
      data-selected={selected || undefined}
      data-drop={data.dropTarget || undefined}
      style={colorVars(box.color)}
    >
      {data.editable && <Resizer id={id} selected={selected} />}
      {group ? (
        <div className="arch-box-caption">
          <span className="arch-box-name">{box.name}</span>
          {box.part && <span className="arch-box-part">{box.part}</span>}
          {tag && <span className="arch-box-tag">{tag}</span>}
        </div>
      ) : (
        <div className="arch-box-face">
          <div className="arch-box-body">
            {tag && <div className="arch-box-tag">{tag}</div>}
            <div className="arch-box-name">{box.name}</div>
            {box.part && <div className="arch-box-part">{box.part}</div>}
            {link && (
              <div className="arch-box-link" data-missing={link.missing || undefined} title={[link.title, ...link.detail].join('\n')}>
                {link.missing ? link.title : [link.title, ...link.detail.slice(0, 1)].join(' · ')}
              </div>
            )}
            {box.purpose && <div className="arch-box-purpose">{box.purpose}</div>}
            {box.components.length > 0 && (
              <ul className="arch-box-parts">
                {box.components.map((component, index) => (
                  <li key={index}>{component}</li>
                ))}
              </ul>
            )}
            {(box.owner || links.length > 0) && (
              <div className="arch-box-foot">
                {box.owner && <span className="arch-box-owner">{box.owner}</span>}
                {links.map((entry) => (
                  <a key={entry.url} className="nodrag nopan" href={entry.url} target="_blank" rel="noreferrer">
                    {entry.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {SIDES.map(([side, position]) => (
        <Handle key={side} id={side} type="source" position={position} className="arch-handle" />
      ))}
      <Flag findings={data.findings} />
      {data.hub && (
        <span className="arch-hub" title="Connect draws a line from this box to each of the other selected boxes">
          from
        </span>
      )}
    </div>
  )
}

/** Height of a line of note text and the note's padding above and below it, in pixels. Matches `.arch-note`. */
const NOTE_LINE = 18
const NOTE_PADDING = 6

export function NoteNode({ id, data, selected = false }: NodeProps<NoteNodeType>) {
  // A note keeps the size it was given. Text that does not fit ends in an ellipsis on the last line that does.
  const lines = Math.max(1, Math.floor((data.note.size[1] * GRID - NOTE_PADDING) / NOTE_LINE))
  return (
    <div className="arch-note" data-selected={selected || undefined}>
      {data.editable && <Resizer id={id} selected={selected} />}
      <div className="arch-note-text" style={{ WebkitLineClamp: lines }}>
        {data.note.text || <span className="arch-note-empty">Empty note</span>}
      </div>
      <Flag findings={data.findings} />
    </div>
  )
}

export function LegendNode({ data }: NodeProps<LegendNodeType>) {
  return (
    <div className="arch-legend">
      <div className="arch-legend-title">Legend</div>
      {data.entries.map((entry, index) => (
        <div key={index} className="arch-legend-row">
          <i className="arch-swatch" style={colorVars(entry.color)} />
          <span className="truncate">{entry.label}</span>
        </div>
      ))}
    </div>
  )
}

/** A board on the combined plane: a titled frame around its diagram. */
export function FrameNode({ data, selected = false }: NodeProps<FrameNodeType>) {
  return (
    <div
      className="arch-frame"
      data-selected={selected || undefined}
      data-empty={data.empty || undefined}
      title="Drag to move this board on the plane. Double-click to open its diagram."
      onDoubleClick={() => void (window.location.hash = routeHref({ view: 'board', id: data.boardId, mode: 'architecture' }))}
    >
      <div className="arch-frame-head">
        <span className="arch-frame-name truncate">{data.name}</span>
        {data.draft && <span className="tab-dot arch-frame-state" title="Has edits that are not proposed yet" />}
        {data.errors > 0 && (
          <span className="badge badge-error arch-frame-state" title={`${data.errors} error${data.errors === 1 ? '' : 's'}`}>
            {data.errors}
          </span>
        )}
        {data.warnings > 0 && (
          <span className="badge badge-warning arch-frame-state" title={`${data.warnings} warning${data.warnings === 1 ? '' : 's'}`}>
            {data.warnings}
          </span>
        )}
        <span className="grow" />
        <span className="arch-frame-meta truncate">
          {data.team}
          {data.mcu ? ` · ${data.mcu}` : ''}
        </span>
      </div>
      {data.empty && (
        <div className="arch-frame-empty">
          <span>No diagram yet</span>
          <a className="nodrag nopan arch-frame-state" href={routeHref({ view: 'board', id: data.boardId, mode: 'architecture' })}>
            Draw it
          </a>
        </div>
      )}
      {SIDES.map(([side, position]) => (
        <Handle key={side} id={side} type="source" position={position} className="arch-handle arch-frame-handle" />
      ))}
    </div>
  )
}
