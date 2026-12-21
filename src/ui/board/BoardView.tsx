import { useEffect, useMemo, useState } from 'react'
import { packageLayout } from '../../core/layout'
import type { McuPin } from '../../core/mcu'
import { pinUsage } from '../../core/resolve'
import { findPins } from '../../core/search'
import { applyPick, pickCandidates, pickFunction } from '../../state/actions'
import { useBoardStatus } from '../../state/hooks'
import { useStore } from '../../state/store'
import { ChipCanvas } from './ChipCanvas'
import { Inspector } from './Inspector'
import { IssueList } from './IssueList'
import { Outline } from './Outline'
import { PinTable } from './PinTable'

const NO_PINS: ReadonlySet<McuPin> = new Set()

export function BoardView({ boardId }: { boardId: string }) {
  const status = useBoardStatus(boardId)
  const { entry, board, mcu, mcuState, issues } = status
  const selection = useStore((state) => state.selection[boardId] ?? null)
  const picking = useStore((state) => state.picking)
  const select = useStore((state) => state.select)
  const setPicking = useStore((state) => state.setPicking)
  const [wanted, setView] = useState<'package' | 'table'>('package')
  // Packages whose pin positions cannot be laid out (some custom parts) are shown as a table only.
  const drawable = useMemo(() => !mcu || packageLayout(mcu.def).kind !== 'list', [mcu])
  const view = drawable ? wanted : 'table'
  // Pin search. The text stays in the field; the pulse on the chip lasts until the next click there.
  const [query, setQuery] = useState('')
  const [pulsing, setPulsing] = useState(false)
  const found = useMemo(() => (mcu && board ? findPins(mcu.def, pinUsage(board), query) : NO_PINS), [mcu, board, query])
  const searching = query.trim() !== '' && !!mcu

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPicking(null)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      setPicking(null)
    }
  }, [boardId, setPicking])

  if (!entry) {
    return (
      <div className="chip-empty">
        <p>There is no board "{boardId}".</p>
        <a href="#/overview">Back to the overview</a>
      </div>
    )
  }
  if (!board) {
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

  const candidates = picking && mcu ? pickCandidates(board, mcu, picking) : null
  const pickingFor = picking ? pickFunction(board, picking) : null

  const onPinClick = (pinId: string) => {
    if (picking) {
      if (candidates?.has(pinId)) applyPick(boardId, picking, pinId)
      return
    }
    if (mcu?.pinById.has(pinId)) select(boardId, { type: 'pin', pin: pinId })
  }

  return (
    <div className="board-view">
      <Outline boardId={boardId} status={status} selection={selection} />

      <section className="chip-panel" aria-label="MCU pins">
        <div className="chip-toolbar">
          <div className="row" role="group" aria-label="View">
            <button type="button" className="btn btn-sm" aria-pressed={view === 'package'} disabled={!drawable} title={drawable ? undefined : 'This package cannot be drawn from its pin positions'} onClick={() => setView('package')}>
              Package
            </button>
            <button type="button" className="btn btn-sm" aria-pressed={view === 'table'} onClick={() => setView('table')}>
              Table
            </button>
          </div>
          <div className="grow" />
          <div className="legend" aria-hidden="true">
            <span>
              <i className="swatch" style={{ background: 'var(--pin-free)' }} /> free
            </span>
            <span>
              <i className="swatch" style={{ background: '#60a5fa' }} /> bus
            </span>
            <span>
              <i className="swatch" style={{ background: 'color-mix(in srgb, #60a5fa 45%, white)' }} /> device line
            </span>
            <span>
              <i className="swatch" style={{ background: 'var(--pin-direct)' }} /> direct
            </span>
            <span>
              <i className="swatch" style={{ boxShadow: '0 0 0 2px var(--error)' }} /> conflict
            </span>
          </div>
          <div className="chip-search">
            {searching && (
              <span className="small muted" role="status">
                {found.size === 0 ? 'No match' : `${found.size} pin${found.size === 1 ? '' : 's'}`}
              </span>
            )}
            <input
              type="search"
              className="input input-sm"
              placeholder="Find pin or signal"
              aria-label="Find a pin or signal"
              title="A pin (PA12), a signal (I2C1_SDA) or what a pin is used for"
              disabled={!mcu}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setPulsing(true)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') setPulsing(true)
                if (event.key === 'Escape') {
                  setQuery('')
                  setPulsing(false)
                }
              }}
            />
          </div>
        </div>

        {!board.mcu ? (
          <div className="chip-empty">
            <p className="panel-heading">No MCU chosen yet</p>
            <p>Buses and devices can already be listed as needs. Choose an MCU to assign pins and check that it fits.</p>
          </div>
        ) : mcuState?.status === 'error' ? (
          <div className="chip-empty">
            <p className="panel-heading">Could not load {board.mcu.ref}</p>
            <p>{mcuState.message}</p>
          </div>
        ) : !mcu ? (
          <div className="chip-empty">Loading {board.mcu.ref}…</div>
        ) : view === 'table' ? (
          <div className="chip-canvas">
            <PinTable mcu={mcu} board={board} issues={issues} selection={selection} filter={searching ? found : null} onPinClick={onPinClick} />
          </div>
        ) : (
          <ChipCanvas
            mcu={mcu}
            board={board}
            issues={issues}
            selection={selection}
            candidates={candidates}
            found={pulsing && searching && found.size > 0 ? found : null}
            onAnyClick={() => setPulsing(false)}
            onPinClick={onPinClick}
            onDeviceClick={(deviceId) => select(boardId, { type: 'device', deviceId })}
            onBackgroundClick={() => !picking && select(boardId, null)}
          />
        )}

        {picking && (
          <div className="chip-banner" role="status">
            <span>
              {candidates && candidates.size > 0
                ? `Click a highlighted pin for ${pickingFor ?? 'this line'} (${candidates.size} free)`
                : `No free pin can be ${pickingFor ?? 'this line'}`}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setPicking(null)}>
              Cancel
            </button>
          </div>
        )}

        <IssueList boardId={boardId} issues={issues} />
      </section>

      <Inspector boardId={boardId} status={status} selection={selection} />
    </div>
  )
}
