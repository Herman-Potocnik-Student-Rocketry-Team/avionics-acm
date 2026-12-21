import { useEffect, useMemo, useRef, useState } from 'react'
import type { McuPin } from '../../core/mcu'
import { pinUsage, type McuIndex, type PinUse } from '../../core/resolve'
import type { Board } from '../../core/schema'
import { errorPins, type Issue } from '../../core/validate'
import type { Selection } from '../../state/store'
import { busColors } from './colors'
import { chipGeometry, layoutCards, unionBox, wirePath, type Box, type PinGeom } from './geometry'

interface Props {
  mcu: McuIndex
  board: Board
  issues: Issue[]
  selection?: Selection
  /** Pins that can take the assignment in progress. Null when nothing is being picked. */
  candidates?: Set<string> | null
  /** Pins the pin search found. Their outline pulses until the next click. Null when nothing is being shown. */
  found?: ReadonlySet<McuPin> | null
  /** Small read-only drawing: no text, no device cards, no interaction. */
  compact?: boolean
  onPinClick?: (pinId: string) => void
  onDeviceClick?: (deviceId: string) => void
  onBackgroundClick?: () => void
  /** Any click in the drawing: on a pin, a device card or the background. Not the end of a drag. */
  onAnyClick?: () => void
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function labelFor(uses: PinUse[]): string {
  const first = uses[0]
  if (!first) return ''
  return truncate(first.label, 21) + (uses.length > 1 ? ` +${uses.length - 1}` : '')
}

function highlighted(board: Board, selection: Selection | undefined): { pins: Set<string>; devices: Set<string> } {
  const pins = new Set<string>()
  const devices = new Set<string>()
  if (!selection) return { pins, devices }
  const addBus = (busId: string | null) => {
    const bus = board.buses.find((candidate) => candidate.id === busId)
    for (const pin of Object.values(bus?.pins ?? {})) if (pin) pins.add(pin)
  }
  const addDevice = (deviceId: string) => {
    const device = board.devices.find((candidate) => candidate.id === deviceId)
    if (!device) return
    devices.add(device.id)
    for (const devicePin of device.pins) if (devicePin.pin) pins.add(devicePin.pin)
    return device
  }
  if (selection.type === 'pin') pins.add(selection.pin)
  if (selection.type === 'bus') {
    addBus(selection.busId)
    for (const device of board.devices) if (device.bus === selection.busId) addDevice(device.id)
  }
  if (selection.type === 'device') addBus(addDevice(selection.deviceId)?.bus ?? null)
  return { pins, devices }
}

export function ChipCanvas({ mcu, board, issues, selection, candidates, found, compact, onPinClick, onDeviceClick, onBackgroundClick, onAnyClick }: Props) {
  const chip = useMemo(() => chipGeometry(mcu.def), [mcu])
  const colors = useMemo(() => busColors(board.buses), [board.buses])
  const usage = useMemo(() => pinUsage(board), [board])
  const errors = useMemo(() => errorPins(issues), [issues])
  const cards = useMemo(() => (chip && !compact ? layoutCards(board, chip, colors) : []), [chip, compact, board, colors])
  const active = useMemo(() => highlighted(board, selection), [board, selection])

  const scene: Box = useMemo(() => {
    if (!chip) return { x: 0, y: 0, w: 1, h: 1 }
    if (compact) {
      const pinBoxes = chip.pins.map((geom) => (geom.shape === 'circle' ? { x: geom.x - geom.w, y: geom.y - geom.w, w: 2 * geom.w, h: 2 * geom.w } : geom))
      return unionBox([chip.body, ...pinBoxes], 10)
    }
    return unionBox([chip.bounds, ...cards], 24)
  }, [chip, compact, cards])

  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null)
  const suppressClick = useRef(false)
  const [view, setView] = useState<Box>(scene)
  const [panning, setPanning] = useState(false)
  const [hover, setHover] = useState<{ geom: PinGeom; x: number; y: number } | null>(null)

  // Re-fit when the part changes or a card column appears, not on every edit.
  const fitKey = `${mcu.def.ref}|${cards.some((card) => card.side === 'left')}|${cards.some((card) => card.side === 'right')}`
  const sceneRef = useRef(scene)
  sceneRef.current = scene
  useEffect(() => setView(sceneRef.current), [fitKey])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg || compact) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      const factor = Math.exp(event.deltaY * 0.0015)
      setView((current) => {
        const scale = Math.max(current.w / rect.width, current.h / rect.height)
        const cx = current.x + current.w / 2 + (event.clientX - rect.left - rect.width / 2) * scale
        const cy = current.y + current.h / 2 + (event.clientY - rect.top - rect.height / 2) * scale
        const w = Math.min(Math.max(current.w * factor, 120), sceneRef.current.w * 3)
        const f = w / current.w
        return { x: cx - (cx - current.x) * f, y: cy - (cy - current.y) * f, w, h: current.h * f }
      })
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [compact])

  // A found pin that is off screen cannot be seen pulsing: go back to the whole drawing.
  // Keyed on which pins are found, so panning or editing while they pulse does not jump the view.
  const viewRef = useRef(view)
  viewRef.current = view
  const foundKey = useMemo(() => (found ? [...found].map((pin) => `${pin.position}/${pin.name}`).join('|') : ''), [found])
  useEffect(() => {
    const svg = svgRef.current
    if (!svg || !chip || !found || found.size === 0 || compact) return
    const rect = svg.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    // The drawing is letterboxed, so more than the view box is on screen along one axis.
    const current = viewRef.current
    const scale = Math.max(current.w / rect.width, current.h / rect.height)
    const halfW = (rect.width * scale) / 2
    const halfH = (rect.height * scale) / 2
    const cx = current.x + current.w / 2
    const cy = current.y + current.h / 2
    const hidden = chip.pins.some((geom) => found.has(geom.pin) && (Math.abs(geom.ax - cx) > halfW || Math.abs(geom.ay - cy) > halfH))
    if (hidden) setView(sceneRef.current)
    // Deliberately not on `found` itself: its identity changes with every edit of the board.
  }, [foundKey])

  if (!chip) return null

  const zoom = (factor: number) =>
    setView((current) => ({
      x: current.x + (current.w * (1 - factor)) / 2,
      y: current.y + (current.h * (1 - factor)) / 2,
      w: current.w * factor,
      h: current.h * factor,
    }))

  const click = (handler: (() => void) | undefined) => (event: React.MouseEvent) => {
    event.stopPropagation()
    if (suppressClick.current) return
    onAnyClick?.()
    handler?.()
  }

  const anchorByPin = new Map(chip.pins.map((geom) => [geom.pin.id, geom]))
  const box = compact ? scene : view

  const renderPin = (geom: PinGeom) => {
    const { pin } = geom
    const io = pin.type === 'io'
    const uses = io ? (usage.get(pin.id) ?? []) : []
    const use = uses[0]
    const classes = ['pin']
    const style: React.CSSProperties = {}
    if (!io) classes.push('pin-fixed')
    else if (use?.type === 'direct') classes.push('pin-direct')
    else if (use?.type === 'bus') {
      classes.push('pin-used')
      style.fill = colors.get(use.busId)?.fill
    } else if (use?.type === 'device') {
      classes.push('pin-used')
      const busId = board.devices.find((device) => device.id === use.deviceId)?.bus
      const color = busId ? colors.get(busId) : undefined
      // A pale tint of the bus colour: reads the same on the page and on the dark package body.
      style.fill = color ? `color-mix(in srgb, ${color.fill} 45%, white)` : 'var(--pin-device)'
    }
    if (io && errors.has(pin.id)) classes.push('pin-error')
    if (io && active.pins.has(pin.id)) classes.push('pin-selected')
    if (found?.has(pin)) classes.push('pin-found')
    if (candidates) classes.push(io && candidates.has(pin.id) ? 'pin-candidate' : 'pin-dim')

    const label = !compact && geom.shape === 'rect' && uses.length > 0 ? labelFor(uses) : ''
    const labelClass = errors.has(pin.id) ? 'pin-label pin-label-error' : 'pin-label'
    // Balls are small: supply and other fixed pins are cut to four characters.
    const idText = geom.shape === 'circle' && !io ? pin.id.slice(0, 4) : pin.id

    return (
      <g
        key={pin.position}
        className={classes.join(' ')}
        onClick={compact ? undefined : click(() => onPinClick?.(pin.id))}
        onPointerMove={compact ? undefined : (event) => setHover({ geom, x: event.clientX, y: event.clientY })}
        onPointerLeave={compact ? undefined : () => setHover(null)}
      >
        {geom.shape === 'rect' ? (
          <rect className="pin-shape" x={geom.x} y={geom.y} width={geom.w} height={geom.h} rx={2} style={style} />
        ) : (
          <circle className="pin-shape" cx={geom.x} cy={geom.y} r={geom.w} style={style} />
        )}
        {!compact && (
          <text
            className="pin-text"
            x={geom.tx}
            y={geom.ty}
            textAnchor="middle"
            dominantBaseline="central"
            style={geom.shape === 'circle' && idText.length > 4 ? { fontSize: '6.5px' } : undefined}
            transform={geom.vertical ? `rotate(-90 ${geom.tx} ${geom.ty})` : undefined}
          >
            {idText}
          </text>
        )}
        {label && geom.dir === 'left' && (
          <text className={labelClass} x={geom.x - 5} y={geom.ty} textAnchor="end" dominantBaseline="central">
            {label}
          </text>
        )}
        {label && geom.dir === 'right' && (
          <text className={labelClass} x={geom.x + geom.w + 5} y={geom.ty} textAnchor="start" dominantBaseline="central">
            {label}
          </text>
        )}
        {label && geom.dir === 'up' && (
          <text className={labelClass} x={geom.tx} y={geom.y - 5} textAnchor="start" dominantBaseline="central" transform={`rotate(-90 ${geom.tx} ${geom.y - 5})`}>
            {label}
          </text>
        )}
        {label && geom.dir === 'down' && (
          <text
            className={labelClass}
            x={geom.tx}
            y={geom.y + geom.h + 5}
            textAnchor="end"
            dominantBaseline="central"
            transform={`rotate(-90 ${geom.tx} ${geom.y + geom.h + 5})`}
          >
            {label}
          </text>
        )}
      </g>
    )
  }

  const hoverUses = hover && hover.geom.pin.type === 'io' ? (usage.get(hover.geom.pin.id) ?? []) : []

  const svg = (
    <svg
      ref={svgRef}
      className={panning ? 'panning' : undefined}
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      role="img"
      aria-label={`${mcu.def.ref} in ${mcu.def.package}`}
      onClick={compact ? undefined : click(onBackgroundClick)}
      onPointerDown={
        compact
          ? undefined
          : (event) => {
              if (event.button === 0) drag.current = { x: event.clientX, y: event.clientY, moved: false, id: event.pointerId }
            }
      }
      onPointerMove={
        compact
          ? undefined
          : (event) => {
              const state = drag.current
              const element = svgRef.current
              if (!state || !element) return
              const dx = event.clientX - state.x
              const dy = event.clientY - state.y
              if (!state.moved && Math.hypot(dx, dy) < 4) return
              if (!state.moved) {
                state.moved = true
                element.setPointerCapture(state.id)
                setPanning(true)
                setHover(null)
              }
              const rect = element.getBoundingClientRect()
              setView((current) => {
                const scale = Math.max(current.w / rect.width, current.h / rect.height)
                return { ...current, x: current.x - dx * scale, y: current.y - dy * scale }
              })
              state.x = event.clientX
              state.y = event.clientY
            }
      }
      onPointerUp={
        compact
          ? undefined
          : () => {
              if (drag.current?.moved) {
                // The click that ends a drag must not select or deselect anything.
                suppressClick.current = true
                setTimeout(() => (suppressClick.current = false), 0)
                setPanning(false)
              }
              drag.current = null
            }
      }
    >
      <rect className="chip-body" x={chip.body.x} y={chip.body.y} width={chip.body.w} height={chip.body.h} rx={chip.kind === 'grid' ? 10 : 6} />
      {chip.pin1 && <circle cx={chip.pin1.x} cy={chip.pin1.y} r={4} className="chip-body-text" />}
      {!compact && chip.kind !== 'grid' && (
        <>
          <text className="chip-body-text" x={0} y={-8} textAnchor="middle" fontSize={chip.kind === 'dual' ? 10 : 15}>
            {mcu.def.ref.replace(/^custom:/, '')}
          </text>
          <text className="chip-body-text" x={0} y={10} textAnchor="middle" fontSize={10} fontWeight={400}>
            {mcu.def.package}
          </text>
        </>
      )}
      {!compact &&
        chip.axes.map((axis) => (
          <text key={`${axis.text}@${axis.x},${axis.y}`} className="grid-axis" x={axis.x} y={axis.y} textAnchor="middle" dominantBaseline="central">
            {axis.text}
          </text>
        ))}

      {cards.flatMap((card) =>
        card.rows.flatMap((row) => {
          const geom = row.pin ? anchorByPin.get(row.pin) : undefined
          if (!geom) return []
          return (
            <path
              key={`${card.deviceId}/${row.key}`}
              className={active.devices.has(card.deviceId) ? 'wire wire-active' : 'wire'}
              d={wirePath(card, row, geom, chip.body)}
              stroke={row.color?.line ?? card.color?.line ?? 'var(--text-3)'}
            />
          )
        }),
      )}

      {chip.pins.map(renderPin)}

      {cards.map((card) => (
        <g key={card.deviceId} className={active.devices.has(card.deviceId) ? 'card card-selected' : 'card'} onClick={click(() => onDeviceClick?.(card.deviceId))}>
          <rect className="card-box" x={card.x} y={card.y} width={card.w} height={card.h} rx={6} />
          {card.color && <rect x={card.side === 'left' ? card.x + card.w - 4 : card.x} y={card.y + 6} width={4} height={card.h - 12} rx={2} fill={card.color.fill} />}
          <text className="card-title" x={card.x + 10} y={card.y + 16}>
            {truncate(card.title, 24)}
          </text>
          <text className="card-sub" x={card.x + 10} y={card.y + 28}>
            {truncate(card.sub, 30)}
          </text>
          {card.rows.map((row) => (
            <g key={row.key}>
              <text className="card-row" x={card.x + 10} y={row.y} dominantBaseline="central">
                {truncate(row.name, 16)}
              </text>
              <text className={row.pin ? 'card-row' : 'card-row card-row-muted'} x={card.x + card.w - 10} y={row.y} textAnchor="end" dominantBaseline="central">
                {row.pin ?? 'unassigned'}
              </text>
            </g>
          ))}
        </g>
      ))}
    </svg>
  )

  if (compact) return svg

  return (
    <div className="chip-canvas">
      {svg}
      <div className="zoom-controls">
        <button type="button" className="btn btn-sm" onClick={() => zoom(1 / 1.3)} aria-label="Zoom in">
          +
        </button>
        <button type="button" className="btn btn-sm" onClick={() => zoom(1.3)} aria-label="Zoom out">
          −
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setView(scene)}>
          Fit
        </button>
      </div>
      {hover && (
        <div className="tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <strong>{hover.geom.pin.name}</strong> · {chip.kind === 'grid' ? 'ball' : 'pin'} {hover.geom.pin.position}
          <br />
          {hover.geom.pin.type !== 'io'
            ? hover.geom.pin.type === 'nc'
              ? 'Not connected'
              : `${hover.geom.pin.type[0]?.toUpperCase()}${hover.geom.pin.type.slice(1)} pin`
            : hoverUses.length === 0
              ? `Free · ${hover.geom.pin.signals.length} signals`
              : hoverUses.map((use) => (use.type === 'direct' ? `${use.label} (${use.function})` : use.type === 'bus' ? `${use.function} on ${use.busId}` : `${use.label} (${use.function})`)).join(' · ')}
        </div>
      )}
    </div>
  )
}
