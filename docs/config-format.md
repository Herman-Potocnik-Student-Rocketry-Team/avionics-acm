# Config format

One file per board: `configs/<id>.yaml`. The app writes it; it can also be edited by hand.

```yaml
# yaml-language-server: $schema=../schema/board.schema.json
schema: 1
id: fc
name: Main Flight Computer
team: Main FC
mcu:
  ref: STM32H753ZITx
  pin_data: STM32CubeMX-DB.6.0.190
buses:
  - id: spi1
    kind: spi
    instance: SPI1
    label: Sensor bus A
    pins: { SCK: PA5, MISO: PA6, MOSI: PA7 }
  - id: can
    kind: can
    connection: avionics_can
devices:
  - id: imu_a
    name: IMU A
    part: ICM-42688-P
    protocol: spi
    bus: spi1
    links:
      - { label: Datasheet, url: https://example.com/imu.pdf }
    pins:
      - { name: CS, pin: PE4, function: GPIO_Output }
      - { name: INT1, function: GPIO_EXTI }
    notes: Free text.
pins:
  - { pin: PB0, function: GPIO_Output, label: LED_STATUS }
  - { pin: PB3, function: GPIO_Output, label: ARM, connection: arm }
connections:
  - { id: rail_5v, kind: power }
```

## Fields

| Field | Meaning |
| --- | --- |
| `schema` | Format version. Always `1`. |
| `id` | Must equal the file name. Lowercase letters, digits and underscores. |
| `name`, `team` | Shown on the tab and in the overview. |
| `mcu` | `null` while undecided. Otherwise `ref`, an ST RefName (`STM32H753ZITx`, `STM32G474R(B-C-E)Tx`) or `custom:<id>`, and `pin_data`, the pin data tag the config was written against (`custom` for custom parts). |
| `buses[]` | A peripheral bus the board needs. `kind` is `spi`, `i2c`, `uart`, `can`, `sdmmc`, `qspi`, `usb` or `other`. `instance` (`SPI1`) and `pins` can be left out until decided, so a bus can first be recorded as a need. |
| `buses[].pins` | Role to MCU pin. The role is the part of ST's signal name after the instance: `SCK` for `SPI1_SCK`. `null` marks a role as deliberately not connected. A role left out is still undecided. |
| `devices[]` | A part wired to the MCU. `protocol` is a bus kind, `gpio`, `analog` or `other`. `bus` is the id of the bus it sits on. `address` is for I2C. `part`, `links` and `notes` are free text. |
| `devices[].pins` | The device's own lines to the MCU besides the shared bus lines: chip-select, interrupts, reset. `pin` can be left out until decided. Chip-select is a GPIO here, not `SPIx_NSS`. |
| `pins[]` | MCU pins used directly: LEDs, PWM, debug, oscillator. |
| `function` | `GPIO_Input`, `GPIO_Output`, `GPIO_EXTI`, `GPIO_Analog`, or an ST signal name verbatim such as `TIM3_CH3`. |
| `buses[].connection`, `pins[].connection` | Name of the board-to-board connection this bus or pin is this board's end of. See below. |
| `connections[]` | This board's ends of connections that use no MCU pin here: `id`, `kind` (`signal`, `power`, `rf` or `other`) and `notes`. |

Pins are named by their short id: `PA5`, `PC14` (for `PC14-OSC32_IN`), `PC2_C`. Package positions are never used, so a config survives a change of package.

Empty optional fields are left out. `label`, `notes`, `part`, `links`, `address`, `bus`, `instance`, `pins`, `connection` and `connections` can all be omitted.

## Connections between boards

A connection is anything that runs from one board to another: a CAN bus, a UART, a single signal line, a power rail, an RF link. It has no file of its own. Each board names the connections it is on, in its own file, and ends with the same name on different boards are the same connection, like net labels across schematic sheets.

In `configs/fc.yaml`, where the instance and pins are already chosen:

```yaml
buses:
  - id: fdcan1
    kind: can
    instance: FDCAN1
    connection: avionics_can
    pins: { TX: PD1, RX: PD0 }
```

In `configs/rfc.yaml`, where the bus is only a need so far:

```yaml
buses:
  - id: can
    kind: can
    connection: avionics_can
```

| How a board is on a connection | Written as |
| --- | --- |
| Through a bus on an MCU peripheral | `connection` on the bus. Works before an MCU or an instance is chosen. |
| Through a single MCU pin | `connection` on a direct pin. |
| Signal line whose pin is not chosen yet | An entry under `connections` with `kind: signal`. The app moves it to `pins` when a pin is assigned. |
| With no MCU pin at all | An entry under `connections` with `kind: power`, `rf` or `other`. |

- Names are shared by all boards and follow the same rule as ids: lowercase letters, digits and underscores.
- The name lives on the bus, not the other way round, so a bus can be renamed or get its instance without breaking the connection.
- In the app, pick an existing connection from the list instead of typing its name. A mistyped name is a separate connection with one board on it, which shows up as an open item.
- To record that another team's board should be on a connection, add a bus without an instance (or a `connections` entry) to that board's file. The Overview tab does this for you with **+ Connection** and **+ Board**.
- The tool records what is connected. Bit rates, IDs and message content belong to `avionics-protocol`; use `notes` for anything else worth saying.

## Canonical form

The app always writes a board the same way: fixed key order, the schema line first, no other comments. A file loaded and saved without edits is byte-identical, so pull request diffs show only real changes.

CI rejects files that are not in canonical form. `npm run format:configs` rewrites them. Comments are not kept: put the text in a `notes` field.

## Checks

| Severity | Examples |
| --- | --- |
| Error | A pin used twice. A signal the pin does not offer. A pin or instance the MCU does not have. An instance used by two buses. More buses of a kind than the MCU has instances. A device on a bus of another kind. Duplicate ids. Ends of one connection that are not the same kind, such as CAN on one board and UART on another (`other` goes with any kind). |
| Warning | Two I2C devices with the same address on one bus. One line shared by two devices. A config written against an older pin data tag. A UART connection that joins more than two boards. A signal line that has a pin and is still listed under `connections`. |
| Open | No MCU yet. A bus without an instance. A role or device pin without an MCU pin. An SPI device without a chip-select pin. A connection with only one board on it. A signal line without an MCU pin. |

Only errors fail CI. A connection is checked across all board files, and each finding is listed under every board it concerns.
