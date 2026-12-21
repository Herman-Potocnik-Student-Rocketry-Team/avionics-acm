import { describe, expect, it, vi } from 'vitest'
import { diffLines, foldDiff, summariseChanges } from '../../src/core/diff'
import { pinUsage } from '../../src/core/resolve'
import { expandRef, findPins, matchesQuery, searchMcus } from '../../src/core/search'
import { hashText, slugify, uniqueId } from '../../src/core/util'
import { createPullRequest, editFileUrl, newFileUrl, parseRepo, toBase64 } from '../../src/data/github'
import { board, loadFixtureMcu } from './helpers'
import { exampleBoard } from './make-example'

describe('MCU search', () => {
  const refs = ['STM32G474R(B-C-E)Tx', 'STM32H753ZITx', 'STM32H753VIHx', 'STM32F103C(8-B)Tx', 'STM32L4(R-S)5V(G-I)Tx']

  it('expands grouped names', () => {
    expect(expandRef('STM32G474R(B-C-E)Tx')).toEqual(['STM32G474RBTx', 'STM32G474RCTx', 'STM32G474RETx'])
    expect(expandRef('STM32L4(R-S)5V(G-I)Tx')).toEqual(['STM32L4R5VGTx', 'STM32L4R5VITx', 'STM32L4S5VGTx', 'STM32L4S5VITx'])
    expect(expandRef('STM32H753ZITx')).toEqual(['STM32H753ZITx'])
  })

  it('finds a part inside a grouped name', () => {
    expect(searchMcus(refs, 'G474RE')).toEqual(['STM32G474R(B-C-E)Tx'])
    expect(searchMcus(refs, 'stm32g474re')).toEqual(['STM32G474R(B-C-E)Tx'])
    expect(matchesQuery('STM32G474R(B-C-E)Tx', 'G474RD')).toBe(false)
  })

  it('accepts fragments and full order codes', () => {
    expect(searchMcus(refs, 'h753')).toEqual(['STM32H753VIHx', 'STM32H753ZITx'])
    expect(searchMcus(refs, 'STM32H753ZIT6')).toEqual(['STM32H753ZITx'])
    expect(searchMcus(refs, 'F103CBT6')).toEqual(['STM32F103C(8-B)Tx'])
    expect(searchMcus(refs, '')).toHaveLength(5)
  })
})

describe('pin search', () => {
  const { def, index } = loadFixtureMcu('STM32H753ZITx')
  const empty = pinUsage(board())
  const ids = (query: string, usage = empty) => [...findPins(def, usage, query)].map((pin) => pin.id).sort()

  it('finds one pin by its full name', () => {
    expect(ids('PA12')).toEqual(['PA12'])
    expect(ids('pa12')).toEqual(['PA12'])
  })

  it('finds every pin whose name starts the same way', () => {
    expect(ids('PA1')).toEqual(['PA1', 'PA10', 'PA11', 'PA12', 'PA13', 'PA14', 'PA15'])
  })

  it('finds the pins that can carry a signal, however it is typed', () => {
    const offering = [...(index.pinsBySignal.get('I2C1_SDA') ?? [])].sort()
    expect(offering.length).toBeGreaterThan(1)
    expect(ids('I2C1_SDA')).toEqual(offering)
    expect(ids('i2c1 sda')).toEqual(offering)
    expect(ids('I2C1-SDA')).toEqual(offering)
  })

  it('finds pins by what they are used for on the board', () => {
    const used = pinUsage(
      board({
        buses: [{ id: 'sensors', kind: 'spi', instance: 'SPI1', pins: { SCK: 'PA5' } }],
        devices: [{ id: 'imu1', name: 'Main IMU', protocol: 'spi', bus: 'sensors', pins: [{ name: 'CS', pin: 'PA4', function: 'GPIO_Output' }] }],
        pins: [{ pin: 'PB0', function: 'GPIO_Output', label: 'LED_STATUS' }],
      }),
    )
    expect(ids('led_status', used)).toEqual(['PB0'])
    expect(ids('main imu', used)).toEqual(['PA4'])
    expect(ids('sensors', used)).toEqual(['PA5'])
    // Without the board, the same words find nothing.
    expect(ids('led_status')).toEqual([])
    expect(ids('main imu')).toEqual([])
  })

  it('finds supply pins by name', () => {
    const found = [...findPins(def, empty, 'vss')]
    expect(found.length).toBeGreaterThan(1)
    expect(found.every((pin) => pin.type !== 'io')).toBe(true)
  })

  it('finds nothing for empty text or text that names nothing', () => {
    expect(ids('')).toEqual([])
    expect(ids('  ')).toEqual([])
    expect(ids('_-')).toEqual([])
    expect(ids('zzzz')).toEqual([])
  })
})

describe('diff', () => {
  it('marks added and removed lines', () => {
    expect(diffLines('a\nb\nc\n', 'a\nx\nc\nd\n')).toEqual([
      { type: 'same', text: 'a' },
      { type: 'del', text: 'b' },
      { type: 'add', text: 'x' },
      { type: 'same', text: 'c' },
      { type: 'add', text: 'd' },
    ])
    expect(diffLines('', 'a\n')).toEqual([{ type: 'add', text: 'a' }])
    expect(diffLines('a\n', 'a\n').every((line) => line.type === 'same')).toBe(true)
  })

  it('folds unchanged stretches', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')
    const folded = foldDiff(diffLines(before, before.replace('line 10', 'changed')), 2)
    expect(folded[0]).toEqual({ type: 'skip', count: 8 })
    expect(folded.filter((line) => line.type === 'add' || line.type === 'del')).toHaveLength(2)
    expect(folded.at(-1)).toEqual({ type: 'skip', count: 7 })
  })

  it('summarises changes in words', () => {
    const before = exampleBoard()
    const after = exampleBoard()
    after.mcu = { ref: 'STM32H750XBHx', pin_data: 'fixture' }
    after.buses[0]!.pins.SCK = 'PB3'
    after.buses.pop()
    after.devices.push({ ...after.devices[1]!, id: 'temp_b' })
    expect(summariseChanges(before, after)).toEqual([
      'MCU changed from STM32H753ZITx to STM32H750XBHx',
      'Changed bus sens_a',
      'Removed bus can_main',
      'Added device temp_b',
    ])
    expect(summariseChanges(before, exampleBoard())).toEqual([])
    expect(summariseChanges(null, after)[0]).toBe('New board example (Example board)')
  })
})

describe('small helpers', () => {
  it('makes ids', () => {
    expect(slugify('IMU A (primary)', 'device')).toBe('imu_a_primary')
    expect(slugify('42 things', 'device')).toBe('device_42_things')
    expect(slugify('***', 'device')).toBe('device')
    expect(uniqueId('spi', ['spi', 'spi_2'])).toBe('spi_3')
    expect(uniqueId('spi', [])).toBe('spi')
    expect(hashText('abc')).toBe(hashText('abc'))
    expect(hashText('abc')).not.toBe(hashText('abd'))
  })
})

describe('GitHub', () => {
  it('builds editor links and parses repository names', () => {
    const ref = { repo: 'some-org/avionics-acm', branch: 'main' }
    expect(editFileUrl(ref, 'configs/fc.yaml')).toBe('https://github.com/some-org/avionics-acm/edit/main/configs/fc.yaml')
    expect(newFileUrl(ref, 'configs')).toBe('https://github.com/some-org/avionics-acm/new/main/configs')
    expect(parseRepo('https://github.com/some-org/avionics-acm.git')).toBe('some-org/avionics-acm')
    expect(parseRepo(' some-org/avionics-acm ')).toBe('some-org/avionics-acm')
    expect(parseRepo('not a repo')).toBeNull()
    expect(toBase64('µ-ok')).toBe(Buffer.from('µ-ok', 'utf8').toString('base64'))
  })

  function fakeGitHub(overrides: Record<string, { status: number; body: unknown }> = {}) {
    const calls: { method: string; url: string; body: any; auth: string | null }[] = []
    const responses: Record<string, { status: number; body: unknown }> = {
      'GET /git/ref/heads/main': { status: 200, body: { object: { sha: 'base-sha' } } },
      'POST /git/refs': { status: 201, body: {} },
      'GET /contents/configs/fc.yaml?ref=config%2Ffc-1': { status: 200, body: { sha: 'file-sha' } },
      'PUT /contents/configs/fc.yaml': { status: 200, body: {} },
      'POST /pulls': { status: 201, body: { html_url: 'https://github.com/some-org/avionics-acm/pull/7', number: 7 } },
      ...overrides,
    }
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace('https://api.github.com/repos/some-org/avionics-acm', '')
      const method = init?.method ?? 'GET'
      calls.push({
        method,
        url: path,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        auth: new Headers(init?.headers).get('Authorization'),
      })
      const response = responses[`${method} ${path}`] ?? { status: 500, body: { message: `unexpected ${method} ${path}` } }
      return new Response(JSON.stringify(response.body), { status: response.status })
    })
    return { calls, fetchImpl: fetchImpl as unknown as typeof fetch }
  }

  const input = {
    repo: 'some-org/avionics-acm',
    branch: 'main',
    token: 'secret-token',
    path: 'configs/fc.yaml',
    content: 'schema: 1\n',
    title: 'configs: update fc',
    body: 'Changed bus sens_a',
    headBranch: 'config/fc-1',
  }

  it('creates a branch, commits the file and opens the pull request, in that order', async () => {
    const { calls, fetchImpl } = fakeGitHub()
    const result = await createPullRequest({ ...input, fetchImpl })
    expect(result).toEqual({ url: 'https://github.com/some-org/avionics-acm/pull/7', number: 7 })
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /git/ref/heads/main',
      'POST /git/refs',
      'GET /contents/configs/fc.yaml?ref=config%2Ffc-1',
      'PUT /contents/configs/fc.yaml',
      'POST /pulls',
    ])
    expect(calls.every((call) => call.auth === 'Bearer secret-token')).toBe(true)
    expect(calls[1]?.body).toEqual({ ref: 'refs/heads/config/fc-1', sha: 'base-sha' })
    expect(calls[3]?.body).toEqual({
      message: 'configs: update fc',
      content: Buffer.from('schema: 1\n').toString('base64'),
      branch: 'config/fc-1',
      sha: 'file-sha',
    })
    expect(calls[4]?.body).toEqual({ title: 'configs: update fc', body: 'Changed bus sens_a', head: 'config/fc-1', base: 'main' })
  })

  it('commits a new file without a previous sha', async () => {
    const { calls, fetchImpl } = fakeGitHub({ 'GET /contents/configs/fc.yaml?ref=config%2Ffc-1': { status: 404, body: { message: 'Not Found' } } })
    await createPullRequest({ ...input, fetchImpl })
    expect(calls[3]?.body).not.toHaveProperty('sha')
  })

  it('stops at the failing step and says which one', async () => {
    const { calls, fetchImpl } = fakeGitHub({ 'POST /git/refs': { status: 403, body: { message: 'Resource not accessible by personal access token' } } })
    await expect(createPullRequest({ ...input, fetchImpl })).rejects.toThrow(
      /Creating the branch failed: Resource not accessible by personal access token\. Check that the token has Contents and Pull requests write access/,
    )
    expect(calls).toHaveLength(2)
  })
})
