import { lazy, Suspense, useEffect, useState } from 'react'
import { APP_TITLE } from '../../config'
import { routeHref, useBoardStatus, useRoute, type BoardMode } from '../../state/hooks'
import { currentBoard, useStore } from '../../state/store'
import { typedInFocusedField } from '../../state/typing'
import { BoardView } from '../board/BoardView'
import { Dialog, Field, SeverityBadges } from '../common'
import { Overview } from '../overview/Overview'
import { ProposeDialog } from '../propose/ProposeDialog'

// The diagram views bring a drawing library with them. They are loaded when first opened,
// so the pin view starts as fast as before.
const ArchView = lazy(() => import('../arch/ArchView').then((module) => ({ default: module.ArchView })))
const PlaneView = lazy(() => import('../arch/PlaneView').then((module) => ({ default: module.PlaneView })))

function BoardTab({ boardId, active, mode }: { boardId: string; active: boolean; mode: BoardMode }) {
  const { entry, board, counts } = useBoardStatus(boardId)
  return (
    <a className="tab" href={routeHref({ view: 'board', id: boardId, mode })} aria-current={active ? 'page' : undefined}>
      {board?.name ?? boardId}
      {entry?.draft && <span className="tab-dot" title="Edited in this browser, not proposed yet" />}
      {entry?.published && !board ? <span className="badge badge-error">!</span> : <SeverityBadges counts={counts} />}
    </a>
  )
}

function NewBoardDialog({ onClose }: { onClose: () => void }) {
  const boards = useStore((state) => state.boards)
  const createBoard = useStore((state) => state.createBoard)
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [team, setTeam] = useState('')
  const idProblem = id === '' ? null : !/^[a-z][a-z0-9_]*$/.test(id) || id.length > 40 ? 'Lowercase letters, digits and underscores, starting with a letter.' : boards[id] ? 'A board with this id already exists.' : null
  const ready = id !== '' && !idProblem && name.trim() !== '' && team.trim() !== ''
  return (
    <Dialog
      title="New board"
      narrow
      onClose={onClose}
      footer={
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready}
          onClick={() => {
            createBoard(id, name.trim(), team.trim())
            window.location.hash = routeHref({ view: 'board', id })
            onClose()
          }}
        >
          Create board
        </button>
      }
    >
      <Field label="Id" hint={idProblem ?? `Becomes the file name: configs/${id || 'id'}.yaml`}>
        <input className="input mono" autoFocus value={id} aria-invalid={!!idProblem} onChange={(event) => setId(event.target.value)} />
      </Field>
      <Field label="Name">
        <input className="input" value={name} placeholder="e.g. Recovery board" onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Team">
        <input className="input" value={team} onChange={(event) => setTeam(event.target.value)} />
      </Field>
      <p className="small muted">The board starts as a draft in this browser. Use Propose change to add it to the repository.</p>
    </Dialog>
  )
}

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

function joinNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * Undo and redo for every change to a board, on any tab. The shortcuts step aside for text
 * that was just typed into the focused field (the browser undoes that) and while a dialog
 * is open.
 */
function HistoryControls({ shownBoardId }: { shownBoardId: string | null }) {
  const canUndo = useStore((state) => state.canUndo)
  const canRedo = useStore((state) => state.canRedo)
  const undo = useStore((state) => state.undo)
  const redo = useStore((state) => state.redo)
  const note = useStore((state) => state.historyNote)
  const boards = useStore((state) => state.boards)
  const [shownNote, setShownNote] = useState<number | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const wantsUndo = key === 'z' && !event.shiftKey
      const wantsRedo = (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.metaKey)
      if (!wantsUndo && !wantsRedo) return
      // Typing in the focused field is the browser's to undo, character by character.
      if (typedInFocusedField()) return
      event.preventDefault()
      // Nothing may change behind a dialog: not by the timeline, and not by the browser's
      // undo either, which would reach for text typed into a field of the page below.
      if (document.querySelector('dialog[open]')) return
      if (wantsUndo) undo()
      else redo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  // The note is shown for a few seconds after each undo or redo that it concerns.
  useEffect(() => {
    if (!note) return
    setShownNote(note.serial)
    const timer = setTimeout(() => setShownNote(null), 5000)
    return () => clearTimeout(timer)
  }, [note])

  // On a board tab, a change to that board is in plain sight. Changes to other boards are not, from anywhere.
  const elsewhere = note ? note.boards.filter((id) => id !== shownBoardId) : []
  const names = elsewhere.map((id) => currentBoard(boards[id])?.name ?? id)

  return (
    <div className="history" role="group" aria-label="History">
      <button type="button" className="btn btn-icon" disabled={!canUndo} aria-label="Undo" title={`Undo (${MAC ? '⌘Z' : 'Ctrl+Z'})`} onClick={undo}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button type="button" className="btn btn-icon" disabled={!canRedo} aria-label="Redo" title={`Redo (${MAC ? '⇧⌘Z' : 'Ctrl+Y'})`} onClick={redo}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M10 3l3.5 3.5L10 10M13 6.5H6.5a3.5 3.5 0 0 0 0 7H9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <span className="history-note" role="status">
        {note && shownNote === note.serial && names.length > 0 ? `${note.action === 'undo' ? 'Undid' : 'Redid'} a change to ${joinNames(names)}` : ''}
      </span>
    </div>
  )
}

/** The two views of one board, side by side in the header: same board, same draft, same proposal. */
function ModeSwitch({ boardId, mode }: { boardId: string; mode: BoardMode }) {
  return (
    <nav className="seg" aria-label="View of this board">
      <a href={routeHref({ view: 'board', id: boardId, mode: 'pins' })} aria-current={mode === 'pins' ? 'page' : undefined} title="MCU, buses, devices and pins">
        Pins
      </a>
      <a href={routeHref({ view: 'board', id: boardId, mode: 'architecture' })} aria-current={mode === 'architecture' ? 'page' : undefined} title="Block diagram of the board">
        Architecture
      </a>
    </nav>
  )
}

export function App() {
  const route = useRoute()
  const order = useStore((state) => state.order)
  const activeEntry = useStore((state) => (route.view === 'board' ? state.boards[route.id] : undefined))
  const [dialog, setDialog] = useState<{ type: 'propose'; boardId: string } | { type: 'new' } | null>(null)
  const canPropose = !!activeEntry?.draft && !!currentBoard(activeEntry)
  // A board tab opens the view the user is in: from a diagram to that board's diagram, otherwise to its pins.
  const tabMode: BoardMode = route.view === 'architecture' ? 'architecture' : route.view === 'board' ? route.mode : 'pins'
  const onPropose = (boardId: string) => setDialog({ type: 'propose', boardId })

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">{APP_TITLE}</span>
        <nav className="tabs" aria-label="Boards">
          <a className="tab" href={routeHref({ view: 'overview' })} aria-current={route.view === 'overview' ? 'page' : undefined}>
            Overview
          </a>
          <a className="tab" href={routeHref({ view: 'architecture' })} aria-current={route.view === 'architecture' ? 'page' : undefined} title="The block diagrams of all boards on one plane">
            Architecture
          </a>
          {order.map((id) => (
            <BoardTab key={id} boardId={id} active={route.view === 'board' && route.id === id} mode={tabMode} />
          ))}
          <button type="button" className="tab" onClick={() => setDialog({ type: 'new' })}>
            + New board
          </button>
        </nav>
        {route.view === 'board' && <ModeSwitch boardId={route.id} mode={route.mode} />}
        <HistoryControls shownBoardId={route.view === 'board' ? route.id : null} />
        {route.view === 'board' && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canPropose}
            title={canPropose ? undefined : 'Nothing to propose: this board matches the published config'}
            onClick={() => setDialog({ type: 'propose', boardId: route.id })}
          >
            Propose change
          </button>
        )}
      </header>
      <main className="app-main">
        <Suspense fallback={<div className="chip-empty">Loading the diagram…</div>}>
          {route.view === 'board' ? (
            route.mode === 'architecture' ? (
              <ArchView key={route.id} boardId={route.id} />
            ) : (
              <BoardView key={route.id} boardId={route.id} />
            )
          ) : route.view === 'architecture' ? (
            <PlaneView onPropose={onPropose} />
          ) : (
            <Overview onPropose={onPropose} />
          )}
        </Suspense>
      </main>
      {dialog?.type === 'propose' && <ProposeDialog boardId={dialog.boardId} onClose={() => setDialog(null)} />}
      {dialog?.type === 'new' && <NewBoardDialog onClose={() => setDialog(null)} />}
    </div>
  )
}
