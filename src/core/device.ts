// What a device needs besides the shared lines of its bus, and how that follows its protocol.

import type { Device, DeviceProtocol } from './schema'

type DevicePin = Device['pins'][number]

/** The chip-select pin an SPI device starts with. */
const CHIP_SELECT = 'CS'

/**
 * Pins a device of this protocol starts with. Only SPI has one: it has no addressing,
 * so every device needs its own chip-select line from the MCU.
 */
export function defaultDevicePins(protocol: DeviceProtocol): DevicePin[] {
  return protocol === 'spi' ? [{ name: CHIP_SELECT, pin: null, function: 'GPIO_Output' }] : []
}

/** Whether the device has a pin that reads as a chip-select: CS, NSS, CS_IMU1, SEL. */
export function hasChipSelect(device: Pick<Device, 'pins'>): boolean {
  return device.pins.some((pin) => /cs|ss|sel/i.test(pin.name))
}

/**
 * Change a device's protocol in place. The bus is cleared, because a bus of the old kind
 * no longer fits, and the address with it unless the device is I2C. The CS pin goes when
 * the device leaves SPI, assigned or not, and comes when it becomes SPI. Pins under any
 * other name are the user's and stay.
 */
export function applyDeviceProtocol(device: Device, protocol: DeviceProtocol): void {
  const previous = device.protocol
  if (previous === protocol) return
  device.protocol = protocol
  device.bus = null
  if (protocol !== 'i2c') device.address = null
  if (previous === 'spi') device.pins = device.pins.filter((pin) => pin.name !== CHIP_SELECT)
  if (protocol === 'spi' && !hasChipSelect(device)) device.pins = [...defaultDevicePins('spi'), ...device.pins]
}
