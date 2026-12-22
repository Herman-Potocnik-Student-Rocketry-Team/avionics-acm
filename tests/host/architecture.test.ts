import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  absoluteRect,
  addBox,
  addLine,
  addNote,
  attachBox,
  autoSides,
  boxAt,
  cells,
  clearLineConnection,
  descendantsOf,
  dropTarget,
  hasRoomFor,
  hubLines,
  isEmptyArchitecture,
  isOffboard,
  layoutSegments,
  legendRect,
  lineSegments,
  moveItems,
  onboardIds,
  placeItems,
  removeItems,
  renameItem,
  roomAt,
  renameLineConnection,
  reparent,
  resizeItem,
  retargetRef,
  topLevel,
  validateArchitecture,
} from '../../src/core/architecture'
import { summariseChanges } from '../../src/core/diff'
import { emptyArchitecture, LINE_KINDS, type Architecture, type Board } from '../../src/core/schema'
import { CONNECTION_KINDS, validateSystem } from '../../src/core/system'
import { validateBoard } from '../../src/core/validate'
import { checkFormat, parseBoardYaml, stringifyBoard } from '../../src/core/yaml'
import { board, fixture, FIXTURES } from './helpers'

const REPO_CONFIGS = join(FIXTURES, '..', '..', '..', 'configs')

function load(name: string): Board {
  const parsed = parseBoardYaml(fixture(`arch/${name}.yaml`))
  expect(parsed.errors, name).toEqual([])
  return parsed.board!
}

/** A diagram to edit: a group with two boxes in it, a box beside it, and one line. */
function sample(): Architecture {
  return board({
    architecture: {
      boxes: [
        { id: 'group', name: 'Group', at: [10, 10], size: [12, 10] },
        { id: 'inner', name: 'Inner', parent: 'group', at: [2, 2], size: [4, 2] },
        { id: 'deep', name: 'Deep', parent: 'inner', at: [1, 1], size: [2, 1] },
        { id: 'beside', name: 'Beside', at: [30, 10], size: [6, 4] },
      ],
      notes: [{ id: 'note', text: 'Hello', parent: 'group', at: [1, 7], size: [6, 2] }],
      lines: [{ id: 'line', from: 'inner', to: 'beside' }],
    },
  }).architecture
}

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code).sort()

describe('architecture in the config file', () => {
  it('leaves the section out of a board without a diagram', () => {
    const plain = board()
    expect(isEmptyArchitecture(plain.architecture)).toBe(true)
    expect(stringifyBoard(plain)).not.toContain('architecture')
  })

  it('reads and writes every config of the repository unchanged', () => {
    const names = readdirSync(REPO_CONFIGS).filter((name) => name.endsWith('.yaml'))
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      const text = readFileSync(join(REPO_CONFIGS, name), 'utf8')
      const parsed = parseBoardYaml(text)
      expect(parsed.errors, name).toEqual([])
      expect(stringifyBoard(parsed.board!), name).toBe(text)
    }
  })

  it('writes the fixture diagrams in canonical form', () => {
    for (const name of readdirSync(join(FIXTURES, 'arch'))) {
      expect(checkFormat(fixture(`arch/${name}`)), name).toMatchObject({ canonical: true, comments: [] })
    }
  })

  it('keeps every field through a round trip', () => {
    const fc = load('fc')
    const again = parseBoardYaml(stringifyBoard(fc)).board!
    expect(again.architecture).toEqual(fc.architecture)
    const mcu = fc.architecture.boxes.find((box) => box.id === 'mcu')!
    expect(mcu).toMatchObject({
      part: 'STM32H753ZI',
      purpose: 'Runs the flight software.',
      components: ['25 MHz crystal', 'SWD header'],
      owner: 'Main FC',
      links: [{ label: 'Datasheet', url: 'https://example.com/h753.pdf' }],
      notes: 'Line one\nLine two',
      at: [24, 2],
      size: [8, 22],
      color: 'orange',
      ref: { type: 'mcu' },
    })
    expect(fc.architecture.frame).toEqual([40, 2])
    expect(fc.architecture.lines.at(-1)).toEqual({
      id: 'line_5',
      from: 'mcu',
      from_side: 'right',
      to: 'pyro',
      to_side: 'left',
      label: 'GPIO',
      kind: null,
      arrows: 'forward',
      style: 'dashed',
      connection: 'pyro_fire',
    })
  })

  it('leaves out text that is nothing but spaces and line breaks, so the file reads back the same', () => {
    for (const text of [' \n', ' \n \n', '\n \n', '\n', '   ']) {
      const drawn = board({
        architecture: {
          boxes: [{ id: 'a', name: 'A', purpose: text, notes: text, at: [0, 0], size: [8, 4] }],
          notes: [{ id: 'note', text, at: [0, 6], size: [10, 3] }],
        },
      })
      const written = stringifyBoard(drawn)
      // Neither the box's purpose and notes nor the note's text are written. (The list of notes itself has the key `notes`.)
      expect(written, JSON.stringify(text)).not.toMatch(/^\s+(purpose|text):|^ {6}notes:/m)
      expect(checkFormat(written).canonical, JSON.stringify(text)).toBe(true)
    }
    // Text with something in it keeps its line breaks.
    const kept = stringifyBoard(board({ architecture: { notes: [{ id: 'note', text: 'One\n\nTwo\n', at: [0, 0], size: [10, 3] }] } }))
    expect(parseBoardYaml(kept).board?.architecture.notes[0]?.text).toBe('One\n\nTwo\n')
    expect(checkFormat(kept).canonical).toBe(true)
  })

  it('writes geometry and lines on one line each', () => {
    const text = stringifyBoard(load('fc'))
    expect(text).toContain('  frame: [ 40, 2 ]\n')
    expect(text).toContain('      at: [ 24, 2 ]\n      size: [ 8, 22 ]\n')
    expect(text).toContain('      ref: { type: device, id: imu_a }\n')
    expect(text).toContain('    - { id: line_4, from: can_xcvr, to: other_boards, arrows: both, connection: avionics_can }\n')
  })

  it('rejects what the format does not allow', () => {
    const bad = (architecture: unknown) => () => board({ architecture })
    expect(bad({ boxes: [{ id: 'a', name: 'A', at: [0.5, 0], size: [2, 2] }] })).toThrow()
    expect(bad({ boxes: [{ id: 'a', name: 'A', at: [0, 0], size: [0, 2] }] })).toThrow()
    expect(bad({ boxes: [{ id: 'a', name: 'A', at: [0, 0], size: [2, 2], color: 'red' }] })).toThrow()
    expect(bad({ boxes: [{ id: 'a', name: '', at: [0, 0], size: [2, 2] }] })).toThrow()
    expect(bad({ lines: [{ id: 'l', from: 'a', to: 'b', kind: 'pwm' }] })).toThrow()
  })

  it('marks a line with the kinds connections have, so a kind has one colour everywhere', () => {
    expect([...LINE_KINDS].sort()).toEqual([...CONNECTION_KINDS].sort())
  })
})

describe('boxes inside boxes', () => {
  it('adds up the positions of the boxes around an item', () => {
    const architecture = sample()
    expect(absoluteRect(architecture, 'deep')).toEqual({ x: 13, y: 13, w: 2, h: 1 })
    expect(absoluteRect(architecture, 'note')).toEqual({ x: 11, y: 17, w: 6, h: 2 })
    expect([...descendantsOf(architecture, 'group')].sort()).toEqual(['deep', 'inner', 'note'])
  })

  it('keeps an item where it is on the diagram when it changes parent', () => {
    const architecture = sample()
    const before = absoluteRect(architecture, 'inner')
    expect(reparent(architecture, 'inner', null)).toBe(true)
    expect(architecture.boxes.find((box) => box.id === 'inner')).toMatchObject({ parent: null, at: [12, 12] })
    expect(absoluteRect(architecture, 'inner')).toEqual(before)
    // What is inside it came along untouched.
    expect(absoluteRect(architecture, 'deep')).toEqual({ x: 13, y: 13, w: 2, h: 1 })

    expect(reparent(architecture, 'beside', 'group')).toBe(true)
    expect(architecture.boxes.find((box) => box.id === 'beside')).toMatchObject({ parent: 'group', at: [20, 0] })
  })

  it('refuses to put a box inside itself, inside its own contents or inside a note', () => {
    const architecture = sample()
    expect(reparent(architecture, 'group', 'group')).toBe(false)
    expect(reparent(architecture, 'group', 'deep')).toBe(false)
    expect(reparent(architecture, 'beside', 'note')).toBe(false)
    expect(architecture.boxes.find((box) => box.id === 'group')!.parent).toBeNull()
  })

  it('finds the innermost box under an item, never the item or its contents', () => {
    const architecture = sample()
    resizeItem(architecture, 'beside', [12, 12], [2, 1])
    // Its centre (13, 12.5) lies in group and in inner, above deep; inner is the innermost.
    expect(dropTarget(architecture, 'beside')).toBe('inner')
    moveItems(architecture, [{ id: 'beside', at: [13, 13] }])
    // Now its centre (14, 13.5) is on deep as well.
    expect(dropTarget(architecture, 'beside')).toBe('deep')
    moveItems(architecture, [{ id: 'beside', at: [14, 16] }])
    expect(dropTarget(architecture, 'beside')).toBe('group')
    moveItems(architecture, [{ id: 'beside', at: [40, 40] }])
    expect(dropTarget(architecture, 'beside')).toBeNull()
    expect(dropTarget(architecture, 'group')).toBeNull()
  })

  it('never nests an item into a box that is smaller than it', () => {
    const architecture = sample()
    // Wider than inner (4 by 2), and its centre is on inner: it goes into group, which is large enough.
    resizeItem(architecture, 'beside', [10, 12], [8, 2])
    expect(dropTarget(architecture, 'beside')).toBe('group')
    // Larger than everything under it: it stays where it is in the tree.
    resizeItem(architecture, 'beside', [8, 8], [16, 14])
    expect(dropTarget(architecture, 'beside')).toBeNull()
  })

  it('ends a drag by nesting what was dropped on a box and freeing what was dragged out of one', () => {
    const architecture = sample()
    // beside is dropped on group; deep is dragged out of everything. Positions are as stored: relative to the parent.
    placeItems(architecture, [
      { id: 'beside', at: [14.2, 16.9] },
      { id: 'deep', at: [40, 40] },
    ])
    expect(architecture.boxes.find((box) => box.id === 'beside')).toMatchObject({ parent: 'group', at: [4, 7] })
    // deep was at 40, 40 inside inner, which is at 12, 12 on the diagram.
    expect(architecture.boxes.find((box) => box.id === 'deep')).toMatchObject({ parent: null, at: [52, 52] })
  })

  it('does not nest items that are dragged together into each other', () => {
    const architecture = sample()
    // inner and beside dragged as one selection, landing on top of each other outside the group.
    placeItems(architecture, [
      { id: 'inner', at: [40, 0] },
      { id: 'beside', at: [51, 11] },
    ])
    expect(architecture.boxes.find((box) => box.id === 'inner')).toMatchObject({ parent: null, at: [50, 10] })
    expect(architecture.boxes.find((box) => box.id === 'beside')).toMatchObject({ parent: null, at: [51, 11] })
    // What was inside inner came along and is still inside it.
    expect(architecture.boxes.find((box) => box.id === 'deep')).toMatchObject({ parent: 'inner', at: [1, 1] })
  })

  it('moves a box with its contents as one when both are selected', () => {
    const architecture = sample()
    expect(topLevel(architecture, ['deep', 'group', 'beside', 'nowhere']).sort()).toEqual(['beside', 'group'])
  })

  it('finds the innermost box at a point', () => {
    const architecture = sample()
    expect(boxAt(architecture, 13.5, 13.5)).toBe('deep')
    expect(boxAt(architecture, 13.5, 13.5, new Set(['deep']))).toBe('inner')
    expect(boxAt(architecture, 11, 11)).toBe('group')
    expect(boxAt(architecture, 0, 0)).toBeNull()
  })

  it('finds room for a new box: on empty canvas, inside a box that can hold it, nowhere in one that cannot', () => {
    const architecture = sample()
    // Empty canvas: the middle of the box on the point.
    expect(roomAt(architecture, 50, 20)).toEqual([46, 18])
    // Inside the group (10,10 12x10): kept within it, a cell from its edges.
    expect(roomAt(architecture, 20, 17)).toEqual([13, 15])
    expect(roomAt(architecture, 11, 19.5)).toEqual([11, 15])
    expect(roomAt(architecture, 21.5, 10.5)).toEqual([13, 11])
    // Beside (6x4) and the boxes in the group are too small to hold a box of the default size.
    expect(roomAt(architecture, 33, 12)).toBeNull()
    expect(roomAt(architecture, 13.5, 13.5)).toBeNull()
    // A smaller box does fit.
    expect(roomAt(architecture, 33, 12, [2, 2])).toEqual([32, 11])
  })

  it('takes a new box in only where there is a cell to spare all round', () => {
    const architecture = sample()
    // The group is 12x10: a box of the default size (8x4) fits with room, one as wide as the group does not.
    expect(hasRoomFor(architecture, 'group', [8, 4])).toBe(true)
    expect(hasRoomFor(architecture, 'group', [10, 8])).toBe(true)
    expect(hasRoomFor(architecture, 'group', [11, 4])).toBe(false)
    expect(hasRoomFor(architecture, 'group', [8, 9])).toBe(false)
    // A box of the same size lies on top, not inside: + Box pressed twice gives two boxes side by side.
    expect(hasRoomFor(architecture, 'beside', [6, 4])).toBe(false)
    expect(hasRoomFor(architecture, 'nowhere', [1, 1])).toBe(false)
  })

  it('never stores minus zero as a position', () => {
    expect(Object.is(cells(-0.4), 0)).toBe(true)
    expect(Object.is(cells(-0), 0)).toBe(true)
    expect(cells(-0.6)).toBe(-1)
    const architecture = emptyArchitecture()
    // A double click a little left of and above the middle of the first cells: the corner rounds to zero from below.
    const at = roomAt(architecture, 3.7, 1.8)
    expect(at).not.toBeNull()
    expect(Object.is(at![0], 0) && Object.is(at![1], 0)).toBe(true)
    const id = addBox(architecture, { name: 'First', at: at! })
    moveItems(architecture, [{ id, at: [-0.2, -0.3] }])
    resizeItem(architecture, id, [-0.1, -0.1], [8, 4])
    const text = stringifyBoard(board({ architecture }))
    expect(text).toContain('at: [ 0, 0 ]')
    expect(text).not.toContain('-0')
  })

  it('removes a box with what is inside it and every line that touches it', () => {
    const architecture = sample()
    removeItems(architecture, ['group'])
    expect(architecture.boxes.map((box) => box.id)).toEqual(['beside'])
    expect(architecture.notes).toEqual([])
    expect(architecture.lines).toEqual([])
  })

  it('removes lines by id and leaves the boxes', () => {
    const architecture = sample()
    removeItems(architecture, [], ['line'])
    expect(architecture.lines).toEqual([])
    expect(architecture.boxes).toHaveLength(4)
  })

  it('resizes in whole cells and leaves the contents where they are', () => {
    const architecture = sample()
    const inner = absoluteRect(architecture, 'inner')
    // Dragged from the top left corner: the corner moves, the far corner stays.
    resizeItem(architecture, 'group', [7.6, 8.2], [14.4, 11.8])
    expect(architecture.boxes.find((box) => box.id === 'group')).toMatchObject({ at: [8, 8], size: [14, 12] })
    expect(absoluteRect(architecture, 'inner')).toEqual(inner)
    resizeItem(architecture, 'beside', [30, 10], [0.2, 0.2])
    expect(architecture.boxes.find((box) => box.id === 'beside')!.size).toEqual([1, 1])
  })

  it('places a new box relative to its parent and gives it an id from its name', () => {
    const architecture = sample()
    const id = addBox(architecture, { name: 'Inner', at: [15, 15], parent: 'group' })
    expect(id).toBe('inner_2')
    expect(architecture.boxes.at(-1)).toMatchObject({ id: 'inner_2', parent: 'group', at: [5, 5], size: [8, 4], border: 'solid' })
    expect(addBox(architecture, { name: 'PSU', at: [0, 0], offboard: true, board: 'psu' })).toBe('psu')
    expect(architecture.boxes.at(-1)).toMatchObject({ offboard: true, board: 'psu', border: 'dashed' })
    expect(addNote(architecture, { at: [0, 0] })).toBe('note_2')
  })

  it('renames a box everywhere it is named', () => {
    const architecture = sample()
    expect(renameItem(architecture, 'inner', 'core')).toBe(true)
    expect(architecture.boxes.find((box) => box.id === 'deep')!.parent).toBe('core')
    expect(architecture.lines[0]).toMatchObject({ from: 'core', to: 'beside' })
    expect(renameItem(architecture, 'core', 'beside')).toBe(false)
    expect(renameItem(architecture, 'core', 'Bad Id')).toBe(false)
  })

  it('counts a box as off-board when it or a box around it is', () => {
    const fc = load('fc').architecture
    expect(isOffboard(fc, 'psu')).toBe(true)
    expect(isOffboard(fc, 'pyro')).toBe(true)
    expect(isOffboard(fc, 'mcu')).toBe(false)
    expect([...onboardIds(fc)].sort()).toEqual(['baro_a', 'can_xcvr', 'imu_a', 'mcu', 'note', 'sensors_a'])
  })

  it('puts the legend under the lower left corner of what is drawn', () => {
    const fc = load('fc').architecture
    expect(legendRect(fc)).toEqual({ x: 2, y: 25, w: 6, h: 3 })
    expect(legendRect(emptyArchitecture())).toBeNull()
  })
})

describe('lines', () => {
  it('draws a line between two different boxes only', () => {
    const architecture = sample()
    expect(addLine(architecture, { from: 'group', to: 'beside', from_side: 'right' })).toBe('line_2')
    expect(architecture.lines.at(-1)).toMatchObject({ from: 'group', from_side: 'right', to: 'beside', to_side: null, arrows: 'both' })
    expect(addLine(architecture, { from: 'group', to: 'group' })).toBeNull()
    expect(addLine(architecture, { from: 'group', to: 'note' })).toBeNull()
    expect(addLine(architecture, { from: 'group', to: 'nowhere' })).toBeNull()
  })

  it('auto-connects the first box to each of the others', () => {
    const architecture = sample()
    architecture.lines = []
    const made = hubLines(architecture, ['beside', 'inner', 'deep', 'beside', 'nowhere'])
    expect(made).toEqual(['line', 'line_2'])
    expect(architecture.lines.map((line) => [line.from, line.to, line.from_side, line.to_side])).toEqual([
      ['beside', 'inner', null, null],
      ['beside', 'deep', null, null],
    ])
    expect(hubLines(architecture, ['beside'])).toEqual([])
  })

  it('turns boxes to each other along the axis on which they are further apart', () => {
    const a = { x: 0, y: 0, w: 4, h: 4 }
    expect(autoSides(a, { x: 10, y: 0, w: 4, h: 4 })).toEqual(['right', 'left'])
    expect(autoSides(a, { x: -10, y: 1, w: 4, h: 4 })).toEqual(['left', 'right'])
    expect(autoSides(a, { x: 1, y: 10, w: 4, h: 4 })).toEqual(['bottom', 'top'])
    expect(autoSides(a, { x: 0, y: -10, w: 4, h: 4 })).toEqual(['top', 'bottom'])
    // Diagonal: 6 apart across, 2 apart down.
    expect(autoSides(a, { x: 10, y: 6, w: 4, h: 4 })).toEqual(['right', 'left'])
    // One inside the other: by where the centres are.
    expect(autoSides({ x: 0, y: 0, w: 20, h: 20 }, { x: 2, y: 8, w: 4, h: 4 })).toEqual(['left', 'right'])
  })

  it('runs three lines between one pair of boxes straight and in parallel', () => {
    const architecture = board({
      architecture: {
        boxes: [
          { id: 'mcu', name: 'MCU', at: [20, 0], size: [8, 20] },
          { id: 'imu', name: 'IMU', at: [0, 4], size: [8, 6] },
        ],
        lines: [
          { id: 'a', from: 'mcu', to: 'imu' },
          { id: 'b', from: 'imu', to: 'mcu' },
          { id: 'c', from: 'mcu', to: 'imu' },
        ],
      },
    }).architecture
    const layout = layoutSegments(lineSegments(architecture))
    expect(layout.get('a')).toMatchObject({ fromSide: 'left', toSide: 'right', lane: -1 })
    expect(layout.get('b')).toMatchObject({ fromSide: 'right', toSide: 'left', lane: 0 })
    // Height on the diagram of each end: middle of the side plus the offset.
    const heights = ['a', 'b', 'c'].map((id) => {
      const line = architecture.lines.find((candidate) => candidate.id === id)!
      const at = layout.get(id)!
      const middle = (box: string) => absoluteRect(architecture, box)!.y + absoluteRect(architecture, box)!.h / 2
      return [middle(line.from) + at.fromOffset, middle(line.to) + at.toOffset]
    })
    // Straight: both ends of a line at the same height. Parallel: one cell apart, inside the IMU's side.
    expect(heights).toEqual([
      [6, 6],
      [7, 7],
      [8, 8],
    ])
  })

  it('spreads lines from different boxes along the side they share', () => {
    const architecture = board({
      architecture: {
        boxes: [
          { id: 'mcu', name: 'MCU', at: [20, 0], size: [8, 4] },
          { id: 'one', name: 'One', at: [0, 0], size: [6, 4] },
          { id: 'two', name: 'Two', at: [0, 0], size: [6, 4], parent: null },
          { id: 'far', name: 'Far', at: [0, 30], size: [6, 4] },
        ],
        lines: [
          { id: 'a', from: 'one', to: 'mcu' },
          { id: 'b', from: 'two', to: 'mcu' },
          { id: 'c', from: 'far', to: 'mcu', to_side: 'left' },
        ],
      },
    }).architecture
    const layout = layoutSegments(lineSegments(architecture))
    const onMcu = ['a', 'b', 'c'].map((id) => 2 + layout.get(id)!.toOffset)
    // All three on the left side of the MCU (y 0 to 4), kept away from the corners and from each other.
    expect(onMcu.every((y) => y >= 0.5 && y <= 3.5)).toBe(true)
    expect(new Set(onMcu).size).toBe(3)
    expect(Math.min(...onMcu.slice(1).map((y, index) => Math.abs(y - onMcu[index]!)))).toBeGreaterThanOrEqual(1)
    // The box below reaches the side lowest.
    expect(onMcu[2]).toBe(Math.max(...onMcu))
  })

  it('keeps a line straight when its neighbours push one end aside', () => {
    // Two lines meet the left side of the hub (y 0 to 6), and each could run straight at 3, its middle.
    // They are put a cell apart there. Each of the other boxes has its side to itself and room on it,
    // so its end moves along. Without that, a line would have a small step in it.
    const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h })
    const layout = layoutSegments([
      { id: 'tall', from: { key: 'tall', rect: rect(0, -10, 4, 30), side: 'right' }, to: { key: 'hub', rect: rect(20, 0, 4, 6), side: 'left' } },
      { id: 'small', from: { key: 'small', rect: rect(10, 0, 4, 6), side: 'right' }, to: { key: 'hub', rect: rect(20, 0, 4, 6), side: 'left' } },
    ])
    const tall = layout.get('tall')!
    const small = layout.get('small')!
    // Heights on the diagram: the middle of the side plus the offset.
    const onHub = [3 + tall.toOffset, 3 + small.toOffset]
    expect(Math.abs(onHub[0]! - onHub[1]!)).toBeGreaterThanOrEqual(1)
    expect(5 + tall.fromOffset).toBe(onHub[0])
    expect(3 + small.fromOffset).toBe(onHub[1])
  })

  it('leaves out lines with an end that does not exist', () => {
    const architecture = sample()
    architecture.lines.push({ id: 'broken', from: 'inner', from_side: null, to: 'gone', to_side: null, label: '', kind: null, arrows: 'none', style: 'solid', connection: null })
    expect(lineSegments(architecture).map((segment) => segment.id)).toEqual(['line'])
    expect(lineSegments(architecture, { keyPrefix: 'fc/', shift: [100, 0] })[0]).toMatchObject({ id: 'fc/line', from: { key: 'fc/inner', rect: { x: 112, y: 12 } } })
    // Mid-drag, the caller says where the boxes are.
    expect(lineSegments(architecture, { rectOf: (id) => (id === 'inner' ? { x: 1, y: 2, w: 3, h: 4 } : { x: 9, y: 9, w: 1, h: 1 }) })[0]).toMatchObject({ from: { rect: { x: 1, y: 2, w: 3, h: 4 } }, to: { rect: { x: 9, y: 9 } } })
  })
})

describe('links to the pin-level config and to connections', () => {
  it('finds where a connection attaches: the on-board end of the line tied to it', () => {
    const fc = load('fc').architecture
    expect(attachBox(fc, 'avionics_can')).toBe('can_xcvr')
    // The line runs to a box inside the off-board PSU box; the MCU is its on-board end.
    expect(attachBox(fc, 'pyro_fire')).toBe('mcu')
    expect(attachBox(fc, 'rail_5v')).toBeNull()
    expect(attachBox(load('psu').architecture, 'pyro_fire')).toBe('pyro_switch')
  })

  it('attaches a connection at the first of several lines tied to it', () => {
    const architecture = board({
      architecture: {
        boxes: [
          { id: 'mcu', name: 'MCU', at: [0, 0], size: [8, 4] },
          { id: 'sensors', name: 'Sensors', at: [0, 8], size: [8, 4] },
          { id: 'psu', name: 'PSU', at: [20, 0], size: [8, 4], offboard: true },
        ],
        lines: [
          { id: 'line', from: 'psu', to: 'sensors', connection: 'rail_5v' },
          { id: 'line_2', from: 'psu', to: 'mcu', connection: 'rail_5v' },
        ],
      },
    }).architecture
    expect(attachBox(architecture, 'rail_5v')).toBe('sensors')
    expect(codes(validateArchitecture(board({ architecture, connections: [{ id: 'rail_5v', kind: 'power' }] })))).toEqual([])
  })

  it('carries box links and line ties along when ids change', () => {
    const fc = load('fc').architecture
    retargetRef(fc, 'device', 'imu_a', 'imu_main')
    retargetRef(fc, 'bus', 'fdcan1', 'can_main')
    expect(fc.boxes.find((box) => box.id === 'imu_a')!.ref).toEqual({ type: 'device', id: 'imu_main' })
    expect(fc.boxes.find((box) => box.id === 'can_xcvr')!.ref).toEqual({ type: 'bus', id: 'can_main' })
    renameLineConnection(fc, 'avionics_can', 'main_can')
    expect(fc.lines.find((line) => line.id === 'line_4')!.connection).toBe('main_can')
    clearLineConnection(fc, 'pyro_fire')
    expect(fc.lines.find((line) => line.id === 'line_5')!.connection).toBeNull()
  })
})

describe('checks on the diagram', () => {
  it('finds nothing wrong with the fixture boards', () => {
    const boards = ['bb', 'fc', 'psu', 'rfc'].map(load)
    for (const each of boards) expect(validateArchitecture(each), each.id).toEqual([])
    expect(validateSystem(boards).filter((issue) => issue.code.startsWith('arch-'))).toEqual([])
  })

  it('reports duplicate ids as errors', () => {
    const issues = validateArchitecture(
      board({
        architecture: {
          boxes: [
            { id: 'a', name: 'A', at: [0, 0], size: [2, 2] },
            { id: 'a', name: 'A again', at: [4, 0], size: [2, 2] },
            { id: 'b', name: 'B', at: [8, 0], size: [2, 2] },
          ],
          notes: [{ id: 'b', at: [0, 4], size: [2, 2] }],
          lines: [
            { id: 'l', from: 'a', to: 'b' },
            { id: 'l', from: 'b', to: 'a' },
          ],
        },
      }),
    )
    expect(issues.map((issue) => [issue.severity, issue.code, issue.boxId ?? issue.lineId])).toEqual([
      ['error', 'arch-duplicate-id', 'a'],
      ['error', 'arch-duplicate-id', 'b'],
      ['error', 'arch-duplicate-id', 'l'],
    ])
  })

  it('reports lines that go nowhere or back to the same box', () => {
    const issues = validateArchitecture(
      board({
        architecture: {
          boxes: [{ id: 'a', name: 'A', at: [0, 0], size: [2, 2] }],
          notes: [{ id: 'n', at: [0, 4], size: [2, 2] }],
          lines: [
            { id: 'gone', from: 'a', to: 'missing' },
            { id: 'note', from: 'a', to: 'n' },
            { id: 'self', from: 'a', to: 'a' },
          ],
        },
      }),
    )
    expect(issues.map((issue) => [issue.severity, issue.code, issue.lineId])).toEqual([
      ['error', 'arch-line-end-unknown', 'gone'],
      ['error', 'arch-line-end-unknown', 'note'],
      ['error', 'arch-line-self', 'self'],
    ])
    expect(issues[0]!.message).toBe('Architecture line gone: there is no box missing.')
  })

  it('reports a parent that does not exist and boxes that contain each other', () => {
    const issues = validateArchitecture(
      board({
        architecture: {
          boxes: [
            { id: 'lost', name: 'Lost', parent: 'nowhere', at: [0, 0], size: [2, 2] },
            { id: 'a', name: 'A', parent: 'b', at: [0, 0], size: [2, 2] },
            { id: 'b', name: 'B', parent: 'a', at: [0, 0], size: [2, 2] },
            { id: 'c', name: 'C', parent: 'a', at: [0, 0], size: [2, 2] },
          ],
          notes: [{ id: 'n', parent: 'n', at: [0, 4], size: [2, 2] }],
        },
      }),
    )
    expect(issues.map((issue) => [issue.severity, issue.code, issue.boxId])).toEqual([
      ['error', 'arch-parent-unknown', 'lost'],
      ['error', 'arch-parent-loop', 'a'],
      ['error', 'arch-parent-loop', 'b'],
      // A note is not a box, so nothing can sit inside it, itself included.
      ['error', 'arch-parent-unknown', 'n'],
    ])
    // Lookups on such a file still come to an end.
    const broken = board({ architecture: { boxes: [{ id: 'a', name: 'A', parent: 'b', at: [1, 1], size: [2, 2] }, { id: 'b', name: 'B', parent: 'a', at: [1, 1], size: [2, 2] }] } }).architecture
    expect(absoluteRect(broken, 'a')).toEqual({ x: 2, y: 2, w: 2, h: 2 })
    expect([...descendantsOf(broken, 'a')]).toEqual(['b'])
  })

  it('warns about a box linked to something that is not in the pin-level config', () => {
    const issues = validateArchitecture(
      board({
        mcu: null,
        buses: [{ id: 'spi1', kind: 'spi' }],
        devices: [{ id: 'imu', name: 'IMU', protocol: 'spi', bus: 'spi1' }],
        architecture: {
          boxes: [
            { id: 'mcu', name: 'MCU', at: [0, 0], size: [2, 2], ref: { type: 'mcu' } },
            { id: 'ok_device', name: 'IMU', at: [0, 4], size: [2, 2], ref: { type: 'device', id: 'imu' } },
            { id: 'ok_bus', name: 'SPI', at: [0, 8], size: [2, 2], ref: { type: 'bus', id: 'spi1' } },
            { id: 'old_device', name: 'Baro', at: [4, 4], size: [2, 2], ref: { type: 'device', id: 'baro' } },
            { id: 'old_bus', name: 'I2C', at: [4, 8], size: [2, 2], ref: { type: 'bus', id: 'i2c1' } },
          ],
        },
      }),
    )
    expect(issues.map((issue) => [issue.severity, issue.code, issue.boxId])).toEqual([
      ['warning', 'arch-ref-unknown', 'mcu'],
      ['warning', 'arch-ref-unknown', 'old_device'],
      ['warning', 'arch-ref-unknown', 'old_bus'],
    ])
    expect(issues[1]!.message).toBe('Architecture box old_device: the device baro it is linked to does not exist.')
  })

  it('warns about a line tied to a connection the board is not on, or without exactly one off-board end', () => {
    const issues = validateArchitecture(
      board({
        buses: [{ id: 'can', kind: 'can', connection: 'avionics_can' }],
        architecture: {
          boxes: [
            { id: 'mcu', name: 'MCU', at: [0, 0], size: [2, 2] },
            { id: 'xcvr', name: 'Transceiver', at: [4, 0], size: [2, 2] },
            { id: 'out', name: 'Other boards', at: [8, 0], size: [2, 2], offboard: true },
            { id: 'out_2', name: 'More boards', at: [12, 0], size: [2, 2], offboard: true },
          ],
          lines: [
            { id: 'good', from: 'xcvr', to: 'out', connection: 'avionics_can' },
            { id: 'stranger', from: 'xcvr', to: 'out', connection: 'rail_5v' },
            { id: 'inside', from: 'mcu', to: 'xcvr', connection: 'avionics_can' },
            { id: 'outside', from: 'out', to: 'out_2', connection: 'avionics_can' },
          ],
        },
      }),
    )
    expect(issues.map((issue) => [issue.severity, issue.code, issue.lineId])).toEqual([
      ['warning', 'arch-connection-unknown', 'stranger'],
      ['warning', 'arch-connection-ends', 'inside'],
      ['warning', 'arch-connection-ends', 'outside'],
    ])
    expect(issues[1]!.message).toContain('neither of its ends is off-board')
    expect(issues[2]!.message).toContain('both of its ends are off-board')
  })

  it('warns, across boards, about an off-board box that stands for no board', () => {
    const fc = board({
      id: 'fc',
      architecture: {
        boxes: [
          { id: 'psu', name: 'PSU', at: [0, 0], size: [2, 2], offboard: true, board: 'psu' },
          { id: 'ghost', name: 'Ghost', at: [4, 0], size: [2, 2], offboard: true, board: 'ghost' },
          { id: 'me', name: 'Me', at: [8, 0], size: [2, 2], offboard: true, board: 'fc' },
          { id: 'anything', name: 'Anything', at: [12, 0], size: [2, 2], offboard: true },
        ],
      },
    })
    const issues = validateSystem([fc, board({ id: 'psu' })]).filter((issue) => issue.code === 'arch-board-unknown')
    expect(issues.map((issue) => [issue.severity, issue.boardId, issue.boxId])).toEqual([
      ['warning', 'fc', 'ghost'],
      ['warning', 'fc', 'me'],
    ])
  })

  it('runs with the other checks of a board', () => {
    const issues = validateBoard(board({ mcu: null, architecture: { lines: [{ id: 'l', from: 'a', to: 'b' }] } }), null)
    expect(codes(issues)).toEqual(['arch-line-end-unknown', 'arch-line-end-unknown', 'no-mcu'])
  })
})

describe('summary of changes', () => {
  it('lists what changed on the diagram', () => {
    const before = load('fc')
    const after = structuredClone(before)
    after.architecture.boxes.find((box) => box.id === 'mcu')!.at = [26, 2]
    removeItems(after.architecture, ['baro_a'])
    addBox(after.architecture, { name: 'Flash', at: [0, 30] })
    after.architecture.legend.pop()
    after.architecture.frame = [0, 0]
    expect(summariseChanges(before, after)).toEqual([
      'Changed architecture box mcu',
      'Added architecture box flash',
      'Removed architecture box baro_a',
      'Removed architecture line line_2',
      'Changed the architecture legend',
      'Moved the board on the architecture plane',
    ])
    expect(summariseChanges(null, before)[1]).toBe('2 buses, 1 devices, 1 direct pins, 8 architecture boxes')
    expect(summariseChanges(null, board())[1]).toBe('0 buses, 0 devices, 0 direct pins')
  })
})
