// The board used across tests: a few buses, devices and pins on the H753.
import { board } from './helpers'

export function exampleBoard() {
  return board({
    id: 'example',
    name: 'Example board',
    team: 'Test',
    buses: [
      { id: 'sens_a', kind: 'spi', instance: 'SPI1', label: 'Sensor bus A', pins: { MOSI: 'PA7', SCK: 'PA5', MISO: 'PA6' } },
      { id: 'i2c_aux', kind: 'i2c', instance: 'I2C4', pins: { SCL: 'PD12', SDA: 'PD13' }, notes: 'Line one\nLine two' },
      { id: 'debug_uart', kind: 'uart', instance: 'USART3', pins: { TX: 'PD8', RX: null } },
      { id: 'can_main', kind: 'can' },
    ],
    devices: [
      {
        id: 'imu_a',
        name: 'IMU A',
        part: 'ICM-42688-P',
        protocol: 'spi',
        bus: 'sens_a',
        links: [{ label: 'Datasheet', url: 'https://example.com/imu.pdf?a=1,2' }],
        pins: [
          { name: 'CS', pin: 'PE4', function: 'GPIO_Output' },
          { name: 'INT1', function: 'GPIO_EXTI' },
        ],
        notes: 'Mounted at the centre of mass.\nAxes follow the board silk.',
      },
      { id: 'temp', name: 'Board temperature', part: 'TMP102', protocol: 'i2c', bus: 'i2c_aux', address: '0x48' },
    ],
    pins: [
      { pin: 'PB0', function: 'GPIO_Output', label: 'LED_STATUS' },
      { pin: 'PA0', function: 'TIM2_CH1', label: 'BUZZER', notes: 'PWM, 4 kHz: loud' },
    ],
  })
}
