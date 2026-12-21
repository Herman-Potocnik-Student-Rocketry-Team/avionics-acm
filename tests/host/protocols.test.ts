import { describe, expect, it } from 'vitest'
import { orderRoles, splitSignal } from '../../src/core/protocols'

describe('splitSignal', () => {
  it.each([
    ['SPI1_SCK', 'spi', 'SPI1', 'SCK'],
    ['I2C4_SMBA', 'i2c', 'I2C4', 'SMBA'],
    ['USART10_TX', 'uart', 'USART10', 'TX'],
    ['LPUART1_RX', 'uart', 'LPUART1', 'RX'],
    ['FDCAN1_TX', 'can', 'FDCAN1', 'TX'],
    ['CAN_RX', 'can', 'CAN', 'RX'],
    ['SDMMC1_D0', 'sdmmc', 'SDMMC1', 'D0'],
    ['QUADSPI_BK1_IO0', 'qspi', 'QUADSPI', 'BK1_IO0'],
    ['OCTOSPIM_P1_CLK', 'qspi', 'OCTOSPIM_P1', 'CLK'],
    ['USB_OTG_FS_DM', 'usb', 'USB_OTG_FS', 'DM'],
    ['USB_OTG_HS_ULPI_CK', 'usb', 'USB_OTG_HS', 'ULPI_CK'],
    ['USB_DP', 'usb', 'USB', 'DP'],
    ['TIM2_CH1', 'other', 'TIM2', 'CH1'],
    ['I2S1_CK', 'other', 'I2S1', 'CK'],
    ['DEBUG_JTMS-SWDIO', 'other', 'DEBUG', 'JTMS-SWDIO'],
  ])('%s', (signal, kind, instance, role) => {
    expect(splitSignal(signal)).toEqual({ kind, instance, role })
  })

  it('returns null for names without an instance', () => {
    expect(splitSignal('EVENTOUT')).toBeNull()
  })
})

describe('orderRoles', () => {
  it('puts expected roles first, then the rest alphabetically', () => {
    expect(orderRoles('spi', ['NSS', 'MOSI', 'SCK', 'MISO'])).toEqual(['SCK', 'MISO', 'MOSI', 'NSS'])
    expect(orderRoles('sdmmc', ['D3', 'D10', 'D2', 'CMD', 'CK', 'D0'])).toEqual(['CK', 'CMD', 'D0', 'D2', 'D3', 'D10'])
  })
})
