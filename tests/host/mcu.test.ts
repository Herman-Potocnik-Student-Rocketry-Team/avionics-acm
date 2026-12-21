import { describe, expect, it } from 'vitest'
import { packageLayout } from '../../src/core/layout'
import { pinDataUrl, shortPinId, unresolvedIoPins } from '../../src/core/mcu'
import { afOf, instancesOf, rolesOf } from '../../src/core/resolve'
import { loadFixtureMcu } from './helpers'

describe('STM32H753ZITx (LQFP144)', () => {
  const { raw, af, def, index } = loadFixtureMcu('STM32H753ZITx')

  it('has 144 pins, 114 of them I/O', () => {
    expect(def.package).toBe('LQFP144')
    expect(def.pins).toHaveLength(144)
    expect(def.pins.filter((pin) => pin.type === 'io')).toHaveLength(114)
    expect(index.ioCount).toBe(114)
  })

  it('resolves every I/O pin in the GPIO modes file', () => {
    expect(unresolvedIoPins(raw, af)).toEqual([])
  })

  it('offers SPI1_SCK on AF5 and SPI6_SCK on AF8 at PA5', () => {
    const pa5 = index.pinById.get('PA5')
    expect(pa5?.position).toBe('41')
    expect(afOf(pa5!, 'SPI1_SCK')).toBe(5)
    expect(afOf(pa5!, 'SPI6_SCK')).toBe(8)
    expect(afOf(pa5!, 'ADC1_INP19')).toBeUndefined()
    expect(pa5?.gpio).toBe(true)
  })

  it('gives awkwardly named pins short, unique ids', () => {
    const ids = def.pins.filter((pin) => pin.type === 'io').map((pin) => pin.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(index.pinById.get('PC14')?.name).toBe('PC14-OSC32_IN (OSC32_IN)')
    expect(index.pinById.get('PH0')?.name).toBe('PH0-OSC_IN (PH0)')
    expect(index.pinById.get('PA13')?.name).toBe('PA13 (JTMS/SWDIO)')
    expect(index.pinById.get('PC2_C')?.name).toBe('PC2_C')
    expect(index.pinById.has('PC2')).toBe(false)
  })

  it('derives peripheral instances from signal names', () => {
    expect(instancesOf(index, 'spi')).toEqual(['SPI1', 'SPI2', 'SPI3', 'SPI4', 'SPI5', 'SPI6'])
    expect(instancesOf(index, 'can')).toEqual(['FDCAN1', 'FDCAN2'])
    expect(instancesOf(index, 'i2c')).toEqual(['I2C1', 'I2C2', 'I2C3', 'I2C4'])
    expect(instancesOf(index, 'uart')).toHaveLength(9)
    expect(rolesOf(index, 'spi', 'SPI1')).toEqual(['MISO', 'MOSI', 'NSS', 'SCK'])
  })

  it('lays out as a quad package, 36 pins a side, pin 1 first on the left', () => {
    const layout = packageLayout(def)
    expect(layout.kind).toBe('quad')
    if (layout.kind !== 'quad') return
    expect(layout.perSide).toBe(36)
    expect(layout.left[0]?.position).toBe('1')
    expect(layout.bottom[0]?.position).toBe('37')
    expect(layout.right[0]?.position).toBe('73')
    expect(layout.top[35]?.position).toBe('144')
    expect(layout.center).toEqual([])
  })
})

describe('STM32H750XBHx (TFBGA240)', () => {
  const { raw, af, def } = loadFixtureMcu('STM32H750XBHx')

  it('has 265 balls with A1-style positions', () => {
    expect(def.package).toBe('TFBGA240')
    expect(def.pins).toHaveLength(265)
    expect(def.pins.every((pin) => /^[A-Z]{1,2}\d{1,2}$/.test(pin.position))).toBe(true)
    expect(unresolvedIoPins(raw, af)).toEqual([])
  })

  it('lays out as a grid with A1 in the first row and column', () => {
    const layout = packageLayout(def)
    expect(layout.kind).toBe('grid')
    if (layout.kind !== 'grid') return
    expect(layout.rows[0]).toBe('A')
    expect(layout.cols[0]).toBe(1)
    expect(layout.cells.get('A1')?.name).toBe('VSS')
    expect(layout.cells.size).toBe(265)
  })

  it('keeps PA0 and PA0_C apart', () => {
    const ids = def.pins.filter((pin) => pin.type === 'io').map((pin) => pin.id)
    expect(ids).toContain('PA0')
    expect(ids).toContain('PA0_C')
  })
})

describe('STM32F103C(8-B)Tx (LQFP48, no AF numbers)', () => {
  const { raw, af, def, index } = loadFixtureMcu('STM32F103C(8-B)Tx')

  it('parses and joins on the full pin name', () => {
    expect(def.pins).toHaveLength(48)
    expect(unresolvedIoPins(raw, af)).toEqual([])
    expect(index.pinById.get('PA0')?.name).toBe('PA0-WKUP')
    expect(index.pinById.get('PD0')?.name).toBe('PD0-OSC_IN')
  })

  it('has signals but no AF numbers', () => {
    const pa9 = index.pinById.get('PA9')
    expect(pa9?.signals.map((signal) => signal.name)).toContain('USART1_TX')
    expect(def.pins.flatMap((pin) => pin.signals).every((signal) => signal.af === undefined)).toBe(true)
  })

  it('lays out as a quad package', () => {
    expect(packageLayout(def).kind).toBe('quad')
  })
})

describe('pin names and URLs', () => {
  it('shortens ST pin names', () => {
    expect(shortPinId('PC14-OSC32_IN (OSC32_IN)')).toBe('PC14')
    expect(shortPinId('PH0-OSC_IN (PH0)')).toBe('PH0')
    expect(shortPinId('PA13 (JTMS/SWDIO)')).toBe('PA13')
    expect(shortPinId('PA0-WKUP')).toBe('PA0')
    expect(shortPinId('PC2_C')).toBe('PC2_C')
    expect(shortPinId('PC2')).toBe('PC2')
    expect(shortPinId('PA10')).toBe('PA10')
    expect(shortPinId('PDR_ON')).toBeNull()
    expect(shortPinId('VDD')).toBeNull()
  })

  it('percent-encodes grouped file names', () => {
    const source = { repo: 'STMicroelectronics/STM32_open_pin_data', tag: 'T', commit: 'c' }
    expect(pinDataUrl(source, 'mcu/STM32F103C(8-B)Tx.xml')).toBe(
      'https://raw.githubusercontent.com/STMicroelectronics/STM32_open_pin_data/T/mcu/STM32F103C%288-B%29Tx.xml',
    )
  })
})
