import { describe, expect, it } from 'vitest'
import { fitByKind, instanceOptions, pinUsage } from '../../src/core/resolve'
import { countBySeverity, errorPins, validateBoard, type Issue } from '../../src/core/validate'
import { board, loadFixtureMcu } from './helpers'
import { exampleBoard } from './make-example'

const mcu = loadFixtureMcu('STM32H753ZITx').index

function codes(issues: Issue[], severity: Issue['severity']): string[] {
  return issues.filter((issue) => issue.severity === severity).map((issue) => issue.code)
}

function check(partial: Record<string, unknown>): Issue[] {
  return validateBoard(board(partial), mcu)
}

describe('a consistent board', () => {
  const issues = validateBoard(exampleBoard(), mcu)

  it('has no errors or warnings', () => {
    expect(codes(issues, 'error')).toEqual([])
    expect(codes(issues, 'warning')).toEqual([])
  })

  it('lists what is still undecided as open items', () => {
    expect(codes(issues, 'open').sort()).toEqual(['bus-no-instance', 'device-pin-unassigned'])
  })

  it('does not ask for a pin on a role marked as not connected', () => {
    expect(issues.some((issue) => issue.busId === 'debug_uart')).toBe(false)
  })
})

describe('errors', () => {
  it('pin used twice', () => {
    const issues = check({
      buses: [{ id: 'a', kind: 'spi', instance: 'SPI1', pins: { SCK: 'PA5', MISO: 'PA6', MOSI: 'PA7' } }],
      pins: [{ pin: 'PA5', function: 'GPIO_Output', label: 'LED' }],
    })
    expect(codes(issues, 'error')).toEqual(['pin-conflict'])
    expect(issues[0]?.message).toContain('PA5 is used 2 times')
    expect(errorPins(issues)).toEqual(new Set(['PA5']))
  })

  it('signal not available on that pin', () => {
    const issues = check({ buses: [{ id: 'a', kind: 'spi', instance: 'SPI1', pins: { SCK: 'PB0', MISO: 'PA6', MOSI: 'PA7' } }] })
    expect(codes(issues, 'error')).toEqual(['signal-unavailable'])
    expect(issues[0]?.message).toContain('PB0 cannot be SPI1_SCK')
  })

  it('device pin function not available on that pin', () => {
    const issues = check({ devices: [{ id: 'd', name: 'D', protocol: 'gpio', pins: [{ name: 'PWM', pin: 'PB0', function: 'TIM2_CH1' }] }] })
    expect(codes(issues, 'error')).toEqual(['signal-unavailable'])
  })

  it('pin not on the MCU, including power pins', () => {
    const issues = check({ pins: [{ pin: 'PZ9', function: 'GPIO_Input' }, { pin: 'VDD', function: 'GPIO_Input' }] })
    expect(codes(issues, 'error')).toEqual(['pin-unknown', 'pin-unknown'])
  })

  it('instance not on the MCU, or of another kind', () => {
    expect(codes(check({ buses: [{ id: 'a', kind: 'spi', instance: 'SPI7' }] }), 'error')).toEqual(['instance-unknown'])
    expect(codes(check({ buses: [{ id: 'a', kind: 'spi', instance: 'I2C1' }] }), 'error')).toEqual(['instance-unknown'])
  })

  it('instance used by two buses', () => {
    const issues = check({
      buses: [
        { id: 'a', kind: 'spi', instance: 'SPI1', pins: { SCK: null, MISO: null, MOSI: null } },
        { id: 'b', kind: 'spi', instance: 'SPI1', pins: { SCK: null, MISO: null, MOSI: null } },
      ],
    })
    expect(codes(issues, 'error')).toEqual(['instance-reused', 'instance-reused'])
  })

  it('more buses of a kind than the MCU has instances', () => {
    const issues = check({ buses: ['a', 'b', 'c'].map((id) => ({ id, kind: 'can' })) })
    expect(codes(issues, 'error')).toEqual(['kind-over-capacity'])
    expect(issues.find((issue) => issue.code === 'kind-over-capacity')?.message).toContain('has only 2')
  })

  it('device on an unknown bus, or on a bus of another kind', () => {
    const issues = check({
      buses: [{ id: 'i2c_a', kind: 'i2c', instance: 'I2C1', pins: { SCL: 'PB6', SDA: 'PB7' } }],
      devices: [
        { id: 'x', name: 'X', protocol: 'i2c', bus: 'nope' },
        { id: 'y', name: 'Y', protocol: 'spi', bus: 'i2c_a', pins: [{ name: 'CS', pin: 'PE4', function: 'GPIO_Output' }] },
      ],
    })
    expect(codes(issues, 'error')).toEqual(['device-bus-unknown', 'device-bus-kind'])
  })

  it('duplicate bus, device and device-pin ids', () => {
    const issues = check({
      buses: [{ id: 'a', kind: 'i2c' }, { id: 'a', kind: 'uart' }],
      devices: [
        { id: 'd', name: 'D', protocol: 'gpio', pins: [{ name: 'EN', function: 'GPIO_Output' }, { name: 'EN', function: 'GPIO_Output' }] },
        { id: 'd', name: 'D2', protocol: 'gpio' },
      ],
    })
    expect(codes(issues, 'error')).toEqual(['duplicate-id', 'duplicate-id', 'duplicate-id'])
  })

  it('pins on a bus that has no instance', () => {
    const issues = check({ buses: [{ id: 'a', kind: 'spi', pins: { SCK: 'PA5' } }] })
    expect(codes(issues, 'error')).toEqual(['bus-pins-without-instance'])
  })

  it('pins assigned on a board without an MCU', () => {
    const issues = validateBoard(board({ mcu: null, pins: [{ pin: 'PA5', function: 'GPIO_Output' }] }), null)
    expect(codes(issues, 'error')).toEqual(['pins-without-mcu'])
    expect(codes(issues, 'open')).toEqual(['no-mcu'])
  })

  it('MCU that is not in the pin data', () => {
    const issues = validateBoard(board({ mcu: { ref: 'STM32X999', pin_data: 'fixture' } }), null)
    expect(codes(issues, 'error')).toEqual(['mcu-unknown'])
  })
})

describe('warnings', () => {
  it('two I2C devices with the same address on one bus, however it is written', () => {
    const issues = check({
      buses: [{ id: 'i2c_a', kind: 'i2c', instance: 'I2C1', pins: { SCL: 'PB6', SDA: 'PB7' } }],
      devices: [
        { id: 'x', name: 'X', protocol: 'i2c', bus: 'i2c_a', address: '0x48' },
        { id: 'y', name: 'Y', protocol: 'i2c', bus: 'i2c_a', address: '72' },
        { id: 'z', name: 'Z', protocol: 'i2c', bus: 'i2c_a', address: '0x49' },
      ],
    })
    expect(codes(issues, 'warning')).toEqual(['i2c-address-clash', 'i2c-address-clash'])
    expect(codes(issues, 'error')).toEqual([])
  })

  it('one line shared by two devices in the same function', () => {
    const issues = check({
      devices: [
        { id: 'x', name: 'X', protocol: 'gpio', pins: [{ name: 'RST', pin: 'PE3', function: 'GPIO_Output' }] },
        { id: 'y', name: 'Y', protocol: 'gpio', pins: [{ name: 'RST', pin: 'PE3', function: 'GPIO_Output' }] },
      ],
    })
    expect(codes(issues, 'warning')).toEqual(['pin-shared'])
    expect(codes(issues, 'error')).toEqual([])
  })

  it('config written against another pin data tag', () => {
    const issues = validateBoard(board(), mcu, { currentTag: 'newer-tag' })
    expect(codes(issues, 'warning')).toEqual(['pin-data-tag'])
    expect(validateBoard(board(), mcu, { currentTag: 'fixture' })).toEqual([])
  })
})

describe('open items', () => {
  it('are never errors: a board that only lists needs is fine', () => {
    const issues = check({
      buses: [{ id: 'a', kind: 'spi' }, { id: 'b', kind: 'spi', instance: 'SPI2' }],
      devices: [{ id: 'd', name: 'D', protocol: 'spi' }],
    })
    // One bus without an instance, three unassigned roles on the other, and a device with no bus and no chip-select.
    expect(countBySeverity(issues)).toEqual({ error: 0, warning: 0, open: 6 })
    expect(codes(issues, 'open').sort()).toEqual([
      'bus-no-instance',
      'device-no-bus',
      'role-unassigned',
      'role-unassigned',
      'role-unassigned',
      'spi-no-cs',
    ])
  })
})

describe('needs against what the MCU offers', () => {
  it('counts declared buses, with or without an instance', () => {
    const fit = fitByKind(board({ buses: [{ id: 'a', kind: 'spi' }, { id: 'b', kind: 'spi', instance: 'SPI2' }, { id: 'c', kind: 'can' }] }), mcu)
    expect(fit.find((entry) => entry.kind === 'spi')).toEqual({ kind: 'spi', needed: 2, offered: 6, assigned: ['SPI2'] })
    expect(fit.find((entry) => entry.kind === 'can')).toEqual({ kind: 'can', needed: 1, offered: 2, assigned: [] })
    expect(fit.find((entry) => entry.kind === 'i2c')).toMatchObject({ needed: 0, offered: 4 })
  })

  it('shows needs alone when there is no MCU', () => {
    const fit = fitByKind(board({ mcu: null, buses: [{ id: 'a', kind: 'uart' }] }), null)
    expect(fit.find((entry) => entry.kind === 'uart')).toEqual({ kind: 'uart', needed: 1, offered: null, assigned: [] })
  })

  it('says which instances are taken and how many roles still have a free pin', () => {
    const example = exampleBoard()
    const options = instanceOptions(example, mcu, 'spi', ['SCK', 'MISO', 'MOSI'], null)
    expect(options.find((option) => option.instance === 'SPI1')).toMatchObject({ takenBy: 'sens_a' })
    expect(options.find((option) => option.instance === 'SPI2')).toEqual({ instance: 'SPI2', takenBy: null, freeRoles: 3, totalRoles: 3 })
    // Editing sens_a itself: its own pins do not count against it.
    expect(instanceOptions(example, mcu, 'spi', ['SCK', 'MISO', 'MOSI'], 'sens_a').find((option) => option.instance === 'SPI1')).toEqual({
      instance: 'SPI1',
      takenBy: null,
      freeRoles: 3,
      totalRoles: 3,
    })
  })

  it('maps every use of a pin', () => {
    const usage = pinUsage(exampleBoard())
    expect(usage.get('PA5')).toEqual([{ type: 'bus', busId: 'sens_a', role: 'SCK', function: 'SPI1_SCK', label: 'SPI1_SCK' }])
    expect(usage.get('PE4')?.[0]).toMatchObject({ type: 'device', deviceId: 'imu_a', pinName: 'CS' })
    expect(usage.get('PB0')?.[0]).toMatchObject({ type: 'direct', label: 'LED_STATUS' })
    // Nine pins: three SPI, two I2C, one UART (RX is not connected), CS, LED and buzzer. INT1 is unassigned.
    expect(usage.size).toBe(9)
  })
})
