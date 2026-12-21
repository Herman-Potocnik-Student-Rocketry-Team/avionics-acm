import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { summariseChanges } from '../../src/core/diff'
import type { Board } from '../../src/core/schema'
import { buildConnections, validateProposal, validateSystem } from '../../src/core/system'
import { validateBoard } from '../../src/core/validate'
import { checkFormat, parseBoardYaml, stringifyBoard } from '../../src/core/yaml'
import { board, fixture, FIXTURES, loadFixtureMcu } from './helpers'

function loadDir(dir: string): Board[] {
  return readdirSync(join(FIXTURES, dir))
    .filter((name) => name.endsWith('.yaml'))
    .sort()
    .map((name) => {
      const parsed = parseBoardYaml(fixture(`${dir}/${name}`))
      expect(parsed.errors, name).toEqual([])
      return parsed.board!
    })
}

const can = (id: string, connection: string | null = 'bus_a') => board({ id, buses: [{ id: 'can', kind: 'can', connection }] })
const uart = (id: string, connection = 'link') => board({ id, buses: [{ id: 'uart', kind: 'uart', connection }] })

describe('connections between boards', () => {
  const boards = loadDir('system')

  it('joins ends with the same name on different boards, ordered by kind', () => {
    const connections = buildConnections(boards)
    expect(connections.map((connection) => [connection.id, connection.kind, connection.boardIds])).toEqual([
      ['avionics_can', 'can', ['fc', 'rfc']],
      ['arm', 'signal', ['fc', 'psu']],
      ['rail_5v', 'power', ['fc', 'psu', 'rfc']],
      ['telemetry_rf', 'rf', ['ground', 'rfc']],
      ['umbilical', 'other', ['psu']],
    ])
  })

  it("describes each board's end: bus with instance and pins, pin, or pin-less entry", () => {
    const byId = new Map(buildConnections(boards).map((connection) => [connection.id, connection]))
    expect(byId.get('avionics_can')!.members.map((member) => member.end)).toEqual([
      {
        type: 'bus',
        busId: 'fdcan1',
        label: 'Avionics CAN',
        instance: 'FDCAN1',
        pins: [
          ['TX', 'PD1'],
          ['RX', 'PD0'],
        ],
        devices: ['CAN transceiver'],
        notes: '',
      },
      { type: 'bus', busId: 'can', label: '', instance: null, pins: [], devices: [], notes: '' },
    ])
    expect(byId.get('arm')!.members.map((member) => [member.boardId, member.end.type])).toEqual([
      ['fc', 'pin'],
      ['psu', 'entry'],
    ])
  })

  it('finds nothing wrong with a consistent system except what is still open', () => {
    expect(validateSystem(boards)).toEqual([
      expect.objectContaining({ severity: 'open', code: 'connection-single', boardId: 'psu', connectionId: 'umbilical' }),
    ])
    const fc = boards.find((candidate) => candidate.id === 'fc')!
    expect(validateBoard(fc, loadFixtureMcu('STM32H753ZITx').index).filter((issue) => issue.severity !== 'open')).toEqual([])
  })

  it('keeps a board on its connection when the bus id changes', () => {
    const renamed = structuredClone(boards)
    renamed.find((candidate) => candidate.id === 'rfc')!.buses[0]!.id = 'fdcan2'
    const connection = buildConnections(renamed).find((candidate) => candidate.id === 'avionics_can')!
    expect(connection.boardIds).toEqual(['fc', 'rfc'])
    expect(connection.members[1]!.end).toMatchObject({ type: 'bus', busId: 'fdcan2' })
  })

  it('writes the fixture systems in canonical form', () => {
    for (const dir of ['system', 'mismatch']) {
      for (const name of readdirSync(join(FIXTURES, dir))) {
        expect(checkFormat(fixture(`${dir}/${name}`)), `${dir}/${name}`).toMatchObject({ canonical: true, comments: [] })
      }
    }
  })

  it('leaves the new keys out of a board that has no connections', () => {
    const text = stringifyBoard(board({ buses: [{ id: 'spi', kind: 'spi' }], pins: [{ pin: 'PB0', function: 'GPIO_Output' }] }))
    expect(text).not.toContain('connection')
  })
})

describe('cross-board checks', () => {
  it('reports ends of different kinds on one connection, on every board involved', () => {
    const issues = validateSystem(loadDir('mismatch'))
    expect(issues.map((issue) => [issue.severity, issue.code, issue.boardId, issue.busId])).toEqual([
      ['error', 'connection-kind-mismatch', 'alpha', 'can'],
      ['error', 'connection-kind-mismatch', 'beta', 'uart'],
    ])
    expect(issues[0]!.message).toBe('Connection shared_bus: its ends are not the same kind (CAN / CAN FD on alpha; UART on beta).')
  })

  it('treats "other" as compatible with any kind', () => {
    const tap = board({ id: 'tap', connections: [{ id: 'bus_a', kind: 'other' }] })
    const connections = buildConnections([can('a'), tap])
    expect(connections[0]).toMatchObject({ id: 'bus_a', kind: 'can', mixed: false, boardIds: ['a', 'tap'] })
    expect(validateSystem([can('a'), tap])).toEqual([])
  })

  it('leaves a connection with one board as an open item, never an error', () => {
    expect(validateSystem([can('a'), can('b', null)])).toEqual([
      expect.objectContaining({ severity: 'open', code: 'connection-single', boardId: 'a', busId: 'can', message: 'Connection bus_a: no other board is on it yet.' }),
    ])
  })

  it('catches a mistyped name as two connections with one board each', () => {
    const issues = validateSystem([can('a', 'avionics_can'), can('b', 'avionic_can')])
    expect(issues.map((issue) => [issue.code, issue.boardId, issue.connectionId])).toEqual([
      ['connection-single', 'b', 'avionic_can'],
      ['connection-single', 'a', 'avionics_can'],
    ])
  })

  it('warns when a UART connection joins more than two boards', () => {
    expect(validateSystem([uart('a'), uart('b')])).toEqual([])
    const issues = validateSystem([uart('a'), uart('b'), uart('c')])
    expect(issues.map((issue) => [issue.severity, issue.code, issue.boardId])).toEqual([
      ['warning', 'connection-uart-multi', 'a'],
      ['warning', 'connection-uart-multi', 'b'],
      ['warning', 'connection-uart-multi', 'c'],
    ])
  })

  it('says nothing about two buses of one board on the same connection', () => {
    const twice = board({
      id: 'a',
      buses: [
        { id: 'fdcan1', kind: 'can', connection: 'bus_a' },
        { id: 'fdcan2', kind: 'can', connection: 'bus_a' },
      ],
    })
    expect(validateSystem([twice, can('b')])).toEqual([])
    expect(buildConnections([twice, can('b')])[0]!.members).toHaveLength(3)
  })
})

describe('what a one-file proposal will meet in CI', () => {
  it('checks the proposed board against the others as published, and reports only its own issues', () => {
    const published = [can('a'), can('b')]
    // b proposes to turn its end into a UART: that is b's error, found against a as published.
    expect(validateProposal(uart('b', 'bus_a'), published).map((issue) => [issue.code, issue.boardId])).toEqual([['connection-kind-mismatch', 'b']])
    // a proposes an unrelated change: nothing b only drafted in a browser can fail it.
    expect(validateProposal(can('a'), published)).toEqual([])
  })

  it('ignores the published version of the board being proposed', () => {
    const published = [can('a'), can('b', 'old_name')]
    expect(validateProposal(can('b'), published)).toEqual([])
  })
})

describe("a board's own connection entries", () => {
  it('leaves a signal line without a pin as an open item', () => {
    const issues = validateBoard(board({ mcu: null, connections: [{ id: 'arm', kind: 'signal' }, { id: 'rail_5v', kind: 'power' }] }), null)
    expect(issues.filter((issue) => issue.connectionId)).toEqual([
      expect.objectContaining({ severity: 'open', code: 'connection-signal-no-pin', connectionId: 'arm' }),
    ])
  })

  it('warns when a signal line has a pin and is still listed without one', () => {
    const issues = validateBoard(
      board({ pins: [{ pin: 'PB3', function: 'GPIO_Output', connection: 'arm' }], connections: [{ id: 'arm', kind: 'signal' }] }),
      loadFixtureMcu('STM32H753ZITx').index,
    )
    expect(issues).toEqual([expect.objectContaining({ severity: 'warning', code: 'connection-entry-superseded', connectionId: 'arm', pin: 'PB3' })])
  })

  it('rejects two entries with the same name', () => {
    const issues = validateBoard(board({ mcu: null, connections: [{ id: 'rail', kind: 'power' }, { id: 'rail', kind: 'power' }] }), null)
    expect(issues).toContainEqual(expect.objectContaining({ severity: 'error', code: 'duplicate-id', connectionId: 'rail' }))
  })
})

describe('change summary', () => {
  it('says which connections a board joined and left', () => {
    const before = board({ buses: [{ id: 'can', kind: 'can', connection: 'old_bus' }], connections: [{ id: 'rail_5v', kind: 'power' }] })
    const after = board({
      buses: [{ id: 'can', kind: 'can', connection: 'avionics_can' }],
      connections: [{ id: 'rail_5v', kind: 'power', notes: 'From the PSU' }],
    })
    expect(summariseChanges(before, after)).toEqual([
      'Changed bus can',
      'Joined connection avionics_can',
      'Left connection old_bus',
      'Changed connection entry rail_5v',
    ])
  })
})
