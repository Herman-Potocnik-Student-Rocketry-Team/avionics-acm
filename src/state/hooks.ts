import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { PIN_DATA } from '../config'
import type { McuIndex } from '../core/resolve'
import type { Board } from '../core/schema'
import { buildConnections, validateSystem, type Connection, type SystemIssue } from '../core/system'
import { countBySeverity, validateBoard, type Issue, type Severity } from '../core/validate'
import { currentBoard, useStore, type BoardEntry, type McuState } from './store'

/** The two views of a board: the pin-level configurator and the block diagram. */
export type BoardMode = 'pins' | 'architecture'

export type Route = { view: 'overview' } | { view: 'architecture' } | { view: 'board'; id: string; mode: BoardMode }

function parseHash(hash: string): Route {
  if (hash === '#/architecture') return { view: 'architecture' }
  const match = /^#\/board\/([a-z0-9_]+)(\/architecture)?$/.exec(hash)
  return match?.[1] ? { view: 'board', id: match[1], mode: match[2] ? 'architecture' : 'pins' } : { view: 'overview' }
}

function subscribeHash(callback: () => void): () => void {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash)
  return useMemo(() => parseHash(hash), [hash])
}

/** A board without a mode opens on its pins. */
export function routeHref(route: { view: 'overview' } | { view: 'architecture' } | { view: 'board'; id: string; mode?: BoardMode }): string {
  if (route.view === 'board') return `#/board/${route.id}${route.mode === 'architecture' ? '/architecture' : ''}`
  return route.view === 'architecture' ? '#/architecture' : '#/overview'
}

/** All boards as they currently stand (drafts included) and the connections between them. */
export interface SystemState {
  boards: Board[]
  connections: Connection[]
  issues: SystemIssue[]
}

let lastSystem: { boards: Record<string, BoardEntry>; order: string[]; value: SystemState } | null = null

/** Computed once per change to the boards, however many components ask. */
function systemOf(boards: Record<string, BoardEntry>, order: string[]): SystemState {
  if (lastSystem && lastSystem.boards === boards && lastSystem.order === order) return lastSystem.value
  const list = order.flatMap((id) => currentBoard(boards[id]) ?? [])
  const value = { boards: list, connections: buildConnections(list), issues: validateSystem(list) }
  lastSystem = { boards, order, value }
  return value
}

export function useSystem(): SystemState {
  const boards = useStore((state) => state.boards)
  const order = useStore((state) => state.order)
  return useMemo(() => systemOf(boards, order), [boards, order])
}

export interface BoardStatus {
  entry: BoardEntry | undefined
  board: Board | null
  /** Undefined when the board has no MCU. */
  mcuState: McuState | undefined
  mcu: McuIndex | null
  /** The board's own checks, without what other boards say about its connections. */
  own: Issue[]
  /** Everything about this board: its own checks and the cross-board ones, drafts of other boards included. */
  issues: Issue[]
  counts: Record<Severity, number>
}

/** A board with its MCU loaded and its design checks run. */
export function useBoardStatus(boardId: string): BoardStatus {
  const entry = useStore((state) => state.boards[boardId])
  const board = currentBoard(entry)
  const ref = board?.mcu?.ref ?? null
  const mcuState = useStore((state) => (ref ? state.mcus[ref] : undefined))
  const ensureMcu = useStore((state) => state.ensureMcu)

  useEffect(() => {
    if (ref) ensureMcu(ref)
  }, [ref, ensureMcu])

  const mcu = mcuState?.status === 'ready' ? mcuState.index : null
  const waiting = ref !== null && (!mcuState || mcuState.status === 'loading')
  const system = useSystem()
  // The board's own checks wait for its MCU; what other boards say about it does not.
  const own = useMemo(() => (board && !waiting ? validateBoard(board, mcu, { currentTag: PIN_DATA.tag }) : []), [board, mcu, waiting])
  const issues = useMemo(() => (board ? [...own, ...system.issues.filter((issue) => issue.boardId === boardId)] : []), [board, boardId, own, system])
  const counts = useMemo(() => countBySeverity(issues), [issues])
  return { entry, board, mcuState, mcu, own, issues, counts }
}

/** Every board in tab order, each with its MCU and checks. For views that show all boards at once. */
export function useAllBoardStatuses(): BoardStatus[] {
  const boards = useStore((state) => state.boards)
  const order = useStore((state) => state.order)
  const mcus = useStore((state) => state.mcus)
  const ensureMcu = useStore((state) => state.ensureMcu)
  const system = useSystem()

  useEffect(() => {
    for (const id of order) {
      const ref = currentBoard(boards[id])?.mcu?.ref
      if (ref) ensureMcu(ref)
    }
  }, [boards, order, ensureMcu])

  return useMemo(
    () =>
      order.map((id) => {
        const entry = boards[id]
        const board = currentBoard(entry)
        const ref = board?.mcu?.ref ?? null
        const mcuState = ref ? mcus[ref] : undefined
        const mcu = mcuState?.status === 'ready' ? mcuState.index : null
        const waiting = ref !== null && (!mcuState || mcuState.status === 'loading')
        const own = board && !waiting ? validateBoard(board, mcu, { currentTag: PIN_DATA.tag }) : []
        const issues = board ? [...own, ...system.issues.filter((issue) => issue.boardId === id)] : []
        return { entry, board, mcuState, mcu, own, issues, counts: countBySeverity(issues) }
      }),
    [boards, order, mcus, system],
  )
}
