import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkFormat, findComments, MODELINE, parseBoardYaml, parseCustomMcuYaml, stringifyBoard } from '../../src/core/yaml'
import { validateBoard } from '../../src/core/validate'
import { FIXTURES, fixture, loadFixtureMcu } from './helpers'
import { exampleBoard } from './make-example'

const CONFIGS = join(FIXTURES, '..', '..', '..', 'configs')

describe('canonical YAML', () => {
  const text = fixture('configs/example.yaml')

  it('writes the example board exactly as the committed fixture', () => {
    expect(stringifyBoard(exampleBoard())).toBe(text)
  })

  it('is byte-identical after load and export', () => {
    const parsed = parseBoardYaml(text)
    expect(parsed.errors).toEqual([])
    expect(stringifyBoard(parsed.board!)).toBe(text)
    expect(checkFormat(text)).toMatchObject({ canonical: true, comments: [] })
  })

  it('is stable across an edit, export and reload', () => {
    const board = parseBoardYaml(text).board!
    board.devices[0]!.pins[1]!.pin = 'PE5'
    board.buses[3]!.instance = 'FDCAN1'
    const once = stringifyBoard(board)
    const twice = stringifyBoard(parseBoardYaml(once).board!)
    expect(twice).toBe(once)
    expect(once).toContain('- { name: INT1, pin: PE5, function: GPIO_EXTI }')
    expect(once).toContain('instance: FDCAN1')
  })

  it('starts with the schema modeline and leaves empty optional fields out', () => {
    expect(text.split('\n')[0]).toBe(MODELINE)
    expect(text).not.toContain('notes: ""')
    expect(text).not.toContain('address: null')
  })

  it('keeps strings that look like numbers as strings', () => {
    const board = parseBoardYaml(text).board!
    expect(board.devices[1]!.address).toBe('0x48')
    expect(board.buses[2]!.pins).toEqual({ TX: 'PD8', RX: null })
  })

  it('flags a file with keys in another order as non-canonical, but still reads it', () => {
    const reordered = text.replace('schema: 1\nid: example\n', 'id: example\nschema: 1\n')
    const report = checkFormat(reordered)
    expect(report.canonical).toBe(false)
    expect(report.expected).toBe(text)
  })
})

describe('comments', () => {
  it('reports comments other than the modeline, with line numbers', () => {
    const text = fixture('configs/example.yaml')
    const commented = text.replace('buses:\n', '# picked after the review\nbuses: # sensors first\n')
    expect(findComments(commented)).toEqual([
      { line: 9, text: '# picked after the review' },
      { line: 10, text: '# sensors first' },
    ])
    expect(checkFormat(commented).canonical).toBe(false)
  })

  it('does not mistake a # inside a value for a comment', () => {
    const text = [
      MODELINE,
      'schema: 1',
      'id: hash',
      'name: "Board #2"',
      'team: Test',
      'mcu: null',
      'buses: []',
      'devices:',
      '  - id: a',
      '    name: A',
      '    protocol: gpio',
      '    notes: |-',
      '      # not a comment',
      '      second line',
      'pins: []',
      '',
    ].join('\n')
    expect(findComments(text)).toEqual([])
    expect(checkFormat(text).canonical).toBe(true)
  })

  it('treats a second modeline as a comment', () => {
    expect(findComments(`${MODELINE}\n${MODELINE}\nschema: 1\n`)).toHaveLength(1)
  })
})

describe('schema errors', () => {
  it('rejects unknown keys and bad ids with the path to the problem', () => {
    const text = fixture('configs/example.yaml').replace('kind: can', 'kind: can\n    speed: fast').replace('id: imu_a', 'id: IMU-A')
    const { board, errors } = parseBoardYaml(text)
    expect(board).toBeNull()
    expect(errors.some((error) => error.startsWith('buses[3]') && error.includes('speed'))).toBe(true)
    expect(errors.some((error) => error.startsWith('devices[0].id'))).toBe(true)
  })

  it('reports YAML syntax errors', () => {
    const { board, errors } = parseBoardYaml('schema: 1\n  id: [oops\n')
    expect(board).toBeNull()
    expect(errors[0]).toMatch(/^YAML: /)
  })
})

describe('custom MCU definitions', () => {
  it('reads a hand-written part into the normalised shape', () => {
    const def = parseCustomMcuYaml(fixture('custom/example-module.yaml'))
    expect(def.ref).toBe('custom:example-module')
    expect(def.source).toEqual({ kind: 'custom' })
    expect(def.pins.map((pin) => pin.position)).toEqual(['1', '2', '3', '4'])
    expect(def.pins[1]).toMatchObject({ id: 'IO4', type: 'io', gpio: true, signals: [{ name: 'SPI2_SCK' }, { name: 'ADC1_IN4', af: 2 }] })
    expect(def.pins[0]).toMatchObject({ id: 'GND', type: 'power', gpio: false })
  })
})

describe('configs/ in this repository', () => {
  const files = readdirSync(CONFIGS).filter((name) => name.endsWith('.yaml'))

  it('has at least one board', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)('%s is valid, canonical and named after its id', (name) => {
    const text = readFileSync(join(CONFIGS, name), 'utf8')
    const { board, errors } = parseBoardYaml(text)
    expect(errors).toEqual([])
    expect(board?.id).toBe(name.replace(/\.yaml$/, ''))
    expect(checkFormat(text)).toMatchObject({ canonical: true, comments: [] })
  })
})

describe('documentation', () => {
  it('shows an example in docs/config-format.md that is canonical and free of errors', () => {
    const doc = readFileSync(join(CONFIGS, '..', 'docs', 'config-format.md'), 'utf8')
    const example = /```yaml\n([\s\S]*?)```/.exec(doc)?.[1] ?? ''
    const { board, errors } = parseBoardYaml(example)
    expect(errors).toEqual([])
    expect(checkFormat(example)).toMatchObject({ canonical: true, comments: [] })
    const issues = validateBoard(board!, loadFixtureMcu('STM32H753ZITx').index)
    expect(issues.filter((issue) => issue.severity !== 'open')).toEqual([])
  })
})
