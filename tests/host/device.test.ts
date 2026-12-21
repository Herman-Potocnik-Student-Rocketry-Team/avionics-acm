import { describe, expect, it } from 'vitest'
import { applyDeviceProtocol, defaultDevicePins, hasChipSelect } from '../../src/core/device'
import { DEVICE_PROTOCOLS, type Device } from '../../src/core/schema'

function device(over: Partial<Device> = {}): Device {
  return { id: 'dev', name: 'Dev', part: '', protocol: 'spi', bus: null, address: null, links: [], pins: defaultDevicePins('spi'), notes: '', ...over }
}

const names = (target: Device) => target.pins.map((pin) => pin.name)

describe('default device pins', () => {
  it('gives only SPI a pin: its chip-select', () => {
    expect(defaultDevicePins('spi')).toEqual([{ name: 'CS', pin: null, function: 'GPIO_Output' }])
    for (const protocol of DEVICE_PROTOCOLS) {
      if (protocol !== 'spi') expect(defaultDevicePins(protocol)).toEqual([])
    }
  })

  it('returns a fresh list each time', () => {
    defaultDevicePins('spi')[0]!.name = 'changed'
    expect(defaultDevicePins('spi')[0]!.name).toBe('CS')
  })
})

describe('changing the protocol of a device', () => {
  it('removes CS when the device leaves SPI', () => {
    const target = device()
    applyDeviceProtocol(target, 'i2c')
    expect(target.protocol).toBe('i2c')
    expect(target.pins).toEqual([])
  })

  it('removes CS even when it already has an MCU pin', () => {
    const target = device({ pins: [{ name: 'CS', pin: 'PA4', function: 'GPIO_Output' }] })
    applyDeviceProtocol(target, 'uart')
    expect(target.pins).toEqual([])
  })

  it('keeps a renamed chip-select and every other pin', () => {
    const target = device({
      pins: [
        { name: 'CS_IMU1', pin: 'PA4', function: 'GPIO_Output' },
        { name: 'INT', pin: 'PB0', function: 'GPIO_EXTI' },
        { name: 'CS', pin: null, function: 'GPIO_Output' },
      ],
    })
    applyDeviceProtocol(target, 'i2c')
    expect(names(target)).toEqual(['CS_IMU1', 'INT'])
    expect(target.pins[0]!.pin).toBe('PA4')
  })

  it('adds CS in first place when the device becomes SPI', () => {
    const target = device({ protocol: 'i2c', pins: [{ name: 'INT', pin: 'PB0', function: 'GPIO_EXTI' }] })
    applyDeviceProtocol(target, 'spi')
    expect(target.pins).toEqual([
      { name: 'CS', pin: null, function: 'GPIO_Output' },
      { name: 'INT', pin: 'PB0', function: 'GPIO_EXTI' },
    ])
  })

  it('does not add CS when a chip-select pin is already there', () => {
    const target = device({ protocol: 'i2c', pins: [{ name: 'NSS', pin: 'PA4', function: 'GPIO_Output' }] })
    applyDeviceProtocol(target, 'spi')
    expect(names(target)).toEqual(['NSS'])
  })

  it('brings CS back after a round trip, without the old assignment', () => {
    const target = device({ pins: [{ name: 'CS', pin: 'PA4', function: 'GPIO_Output' }] })
    applyDeviceProtocol(target, 'i2c')
    applyDeviceProtocol(target, 'spi')
    expect(target.pins).toEqual([{ name: 'CS', pin: null, function: 'GPIO_Output' }])
  })

  it('leaves a pin named CS alone between two protocols that are not SPI', () => {
    const target = device({ protocol: 'i2c', pins: [{ name: 'CS', pin: null, function: 'GPIO_Output' }] })
    applyDeviceProtocol(target, 'uart')
    expect(names(target)).toEqual(['CS'])
  })

  it('clears the bus, and the address unless the device becomes I2C', () => {
    const leaving = device({ protocol: 'i2c', bus: 'i2c1', address: '0x48', pins: [] })
    applyDeviceProtocol(leaving, 'uart')
    expect([leaving.bus, leaving.address]).toEqual([null, null])

    const arriving = device({ bus: 'spi1', address: '0x48' })
    applyDeviceProtocol(arriving, 'i2c')
    expect([arriving.bus, arriving.address]).toEqual([null, '0x48'])
  })

  it('changes nothing when the protocol stays the same', () => {
    const target = device({ bus: 'spi1', pins: [{ name: 'CS', pin: 'PA4', function: 'GPIO_Output' }] })
    applyDeviceProtocol(target, 'spi')
    expect(target).toEqual(device({ bus: 'spi1', pins: [{ name: 'CS', pin: 'PA4', function: 'GPIO_Output' }] }))
  })
})

describe('recognising a chip-select pin', () => {
  it('goes by the pin name', () => {
    expect(hasChipSelect({ pins: [{ name: 'CS', pin: null, function: 'GPIO_Output' }] })).toBe(true)
    expect(hasChipSelect({ pins: [{ name: 'nss', pin: null, function: 'GPIO_Output' }] })).toBe(true)
    expect(hasChipSelect({ pins: [{ name: 'INT', pin: null, function: 'GPIO_EXTI' }] })).toBe(false)
    expect(hasChipSelect({ pins: [] })).toBe(false)
  })
})
