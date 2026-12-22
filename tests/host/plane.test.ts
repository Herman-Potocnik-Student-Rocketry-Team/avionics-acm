import { describe, expect, it } from 'vitest'
import { buildPlane, FRAME_GAP, FRAME_HEADER, FRAME_MIN, FRAME_PAD, planeFrames } from '../../src/core/plane'
import type { Board } from '../../src/core/schema'
import { buildConnections } from '../../src/core/system'
import { parseBoardYaml } from '../../src/core/yaml'
import { board, fixture } from './helpers'

function load(name: string): Board {
  const parsed = parseBoardYaml(fixture(`arch/${name}.yaml`))
  expect(parsed.errors, name).toEqual([])
  return parsed.board!
}

const boards = ['bb', 'fc', 'psu', 'rfc'].map(load)
const plane = buildPlane(boards, buildConnections(boards))
const frame = (id: string) => plane.frames.find((candidate) => candidate.boardId === id)!

const EMPTY_SIZE: [number, number] = [FRAME_MIN[0] + 2 * FRAME_PAD, FRAME_HEADER + FRAME_MIN[1] + 2 * FRAME_PAD]

describe('frames on the combined plane', () => {
  it('gives a board without a diagram a frame of the smallest size', () => {
    expect(frame('bb')).toMatchObject({ empty: true, placed: false, at: [0, 0], size: EMPTY_SIZE, legend: null })
    expect(frame('bb').shown.size).toBe(0)
  })

  it('uses the saved position of a board that has one', () => {
    expect(frame('fc')).toMatchObject({ placed: true, at: [40, 2], empty: false })
    expect(frame('rfc')).toMatchObject({ placed: true, at: [0, 40] })
  })

  it('keeps a slot in the row for every board, so placing one does not move the others', () => {
    // psu has no saved position. Its slot comes after those of bb and fc, though fc does not use its own.
    const expected = frame('bb').size[0] + FRAME_GAP + frame('fc').size[0] + FRAME_GAP
    expect(frame('psu')).toMatchObject({ placed: false, at: [expected, 0] })

    const moved = structuredClone(boards)
    moved.find((candidate) => candidate.id === 'bb')!.architecture.frame = [200, 200]
    const after = planeFrames(moved)
    expect(after.find((candidate) => candidate.boardId === 'psu')!.at).toEqual([expected, 0])
    expect(after.find((candidate) => candidate.boardId === 'bb')!.at).toEqual([200, 200])
  })

  it('shows what is on the board and hides off-board boxes with their contents', () => {
    expect([...frame('fc').shown].sort()).toEqual(['baro_a', 'can_xcvr', 'imu_a', 'mcu', 'note', 'sensors_a'])
    expect([...frame('psu').shown]).toEqual(['pyro_switch'])
  })

  it('sizes a frame around what is shown, legend included, and shifts the diagram into it', () => {
    // Shown on fc: x from 2 (sensors_a) to 44 (can_xcvr), y from 2 to 24 (mcu). The legend, 6 by 3, sits at y 25.
    const fc = frame('fc')
    expect(fc.shift).toEqual([FRAME_PAD - 2, FRAME_HEADER + FRAME_PAD - 2])
    expect(fc.size).toEqual([42 + 2 * FRAME_PAD, FRAME_HEADER + 26 + 2 * FRAME_PAD])
    expect(fc.legend).toEqual({ x: FRAME_PAD, y: FRAME_HEADER + FRAME_PAD + 23, w: 6, h: 3 })
    // A small diagram far from the origin is pulled into the corner of a frame of the smallest size.
    const rfc = frame('rfc')
    expect(rfc.size).toEqual(EMPTY_SIZE)
    expect(rfc.shift).toEqual([FRAME_PAD - 5, FRAME_HEADER + FRAME_PAD - 5])
  })
})

describe('connections on the combined plane', () => {
  const of = (connectionId: string) => plane.links.filter((link) => link.connectionId === connectionId)

  it('joins two boards with one line, between the boxes their lines are tied to', () => {
    expect(of('pyro_fire')).toEqual([
      { id: 'pyro_fire:0', connectionId: 'pyro_fire', kind: 'signal', from: { boardId: 'fc', boxId: 'mcu' }, to: { boardId: 'psu', boxId: 'pyro_switch' } },
    ])
  })

  it('joins the boards of a connection by the shortest steps: each new board to the joined one it is nearest to', () => {
    // bb sits leftmost and starts. fc is the nearest to it. psu, whose slot lies over fc, comes next, from fc.
    // rfc, below bb, is a little nearer to fc than to bb.
    const lines = of('avionics_can')
    expect(lines.map((link) => [link.id, link.from.boardId, link.to?.boardId])).toEqual([
      ['avionics_can:0', 'bb', 'fc'],
      ['avionics_can:1', 'fc', 'psu'],
      ['avionics_can:2', 'fc', 'rfc'],
    ])
    expect(lines.map((link) => link.kind)).toEqual(['can', 'can', 'can'])
    // fc tied a line to it, so it attaches to that box. The others attach to their frames.
    expect(lines[0]!.to).toEqual({ boardId: 'fc', boxId: 'can_xcvr' })
    expect(lines[1]!.from).toEqual({ boardId: 'fc', boxId: 'can_xcvr' })
    expect(lines[0]!.from).toEqual({ boardId: 'bb', boxId: null })
    expect(lines[1]!.to).toEqual({ boardId: 'psu', boxId: null })
  })

  it('draws a connection with one board so far as an open stub', () => {
    expect(of('umbilical')).toEqual([{ id: 'umbilical:0', connectionId: 'umbilical', kind: 'other', from: { boardId: 'psu', boxId: null }, to: null }])
  })

  const joins = (list: Board[], connectionId = 'avionics_can') =>
    buildPlane(list, buildConnections(list))
      .links.filter((link) => link.connectionId === connectionId)
      .map((link) => [link.from.boardId, link.to?.boardId])
  const placed = (at: Record<string, [number, number]>) => {
    const list = structuredClone(boards)
    for (const [id, frame] of Object.entries(at)) list.find((candidate) => candidate.id === id)!.architecture.frame = frame
    return list
  }

  it('joins them anew when the frames are moved', () => {
    expect(joins(placed({ psu: [-100, 0] }))).toEqual([
      ['psu', 'bb'],
      ['bb', 'fc'],
      ['fc', 'rfc'],
    ])
  })

  it('draws boards in a row as a chain from each to the next', () => {
    // Frames are 16 wide, the one of fc 44. Left to right: rfc, bb, psu, fc.
    expect(joins(placed({ rfc: [0, 0], bb: [30, 2], psu: [60, 0], fc: [90, 1] }))).toEqual([
      ['rfc', 'bb'],
      ['bb', 'psu'],
      ['psu', 'fc'],
    ])
  })

  it('gives a board with others around it a line to each, instead of a line that goes the long way round', () => {
    // bb to the left of fc, psu under it, rfc to its right. A chain bb, fc, psu, rfc would run from under fc back up past it.
    expect(joins(placed({ bb: [-30, 0], fc: [0, 0], psu: [10, 40], rfc: [60, 0] }))).toEqual([
      ['bb', 'fc'],
      ['fc', 'psu'],
      ['fc', 'rfc'],
    ])
  })

  it('draws boards that are stacked in a column as a chain from top to bottom', () => {
    // A column that leans a little. It starts at the top, not at the board that happens to be leftmost.
    expect(joins(placed({ bb: [0, 0], fc: [6, 40], rfc: [4, 90], psu: [2, 130] }))).toEqual([
      ['bb', 'fc'],
      ['fc', 'rfc'],
      ['rfc', 'psu'],
    ])
  })

  it('draws nothing for boards that are on no connection', () => {
    const lone = [board({ id: 'a' }), board({ id: 'b' })]
    expect(buildPlane(lone, buildConnections(lone))).toMatchObject({ links: [], frames: [{ boardId: 'a', at: [0, 0] }, { boardId: 'b', at: [EMPTY_SIZE[0] + FRAME_GAP, 0] }] })
  })
})
