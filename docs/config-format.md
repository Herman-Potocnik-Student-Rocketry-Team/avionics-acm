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
| `architecture` | The board's block diagram. Left out while the board has none. See [Block diagram](#block-diagram). |

Pins are named by their short id: `PA5`, `PC14` (for `PC14-OSC32_IN`), `PC2_C`. Package positions are never used, so a config survives a change of package.

Empty optional fields are left out. `label`, `notes`, `part`, `links`, `address`, `bus`, `instance`, `pins`, `connection`, `connections` and `architecture` can all be omitted.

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

## Block diagram

The `architecture` section holds what the Architecture view of the board draws. It is written by dragging things around in the app; the format is plain enough to read in a diff and to fix by hand.

```yaml
architecture:
  frame: [ 40, 2 ]
  legend:
    - { color: orange, label: Processing }
    - { color: blue, label: Sensors }
  boxes:
    - id: mcu
      name: MCU
      part: STM32H753ZI
      purpose: Runs the flight software.
      components:
        - 25 MHz crystal
        - SWD header
      owner: Main FC
      links:
        - { label: Datasheet, url: https://example.com/h753.pdf }
      notes: Free text.
      at: [ 24, 2 ]
      size: [ 8, 22 ]
      color: orange
      ref: { type: mcu }
    - id: sensors_a
      name: Sensor branch A
      at: [ 2, 2 ]
      size: [ 12, 14 ]
      border: dashed
    - id: imu_a
      name: IMU A
      parent: sensors_a
      at: [ 2, 2 ]
      size: [ 8, 3 ]
      color: blue
      ref: { type: device, id: imu_a }
    - id: can_xcvr
      name: CAN FD transceiver
      at: [ 36, 4 ]
      size: [ 8, 3 ]
      ref: { type: bus, id: fdcan1 }
    - id: other_boards
      name: Other boards on CAN FD
      at: [ 48, 4 ]
      size: [ 10, 3 ]
      border: dashed
      offboard: true
    - id: psu
      name: PSU
      at: [ 48, 14 ]
      size: [ 10, 6 ]
      border: dashed
      offboard: true
      board: psu
  notes:
    - id: note
      text: Sensor branch B mirrors branch A.
      at: [ 2, 18 ]
      size: [ 12, 3 ]
  lines:
    - { id: line, from: mcu, to: imu_a, label: "SPI 1, CS 1, (INT)", kind: spi, arrows: both }
    - { id: line_2, from: mcu, to: can_xcvr, label: FDCAN1, kind: can, arrows: both }
    - { id: line_3, from: can_xcvr, to: other_boards, arrows: both, connection: avionics_can }
    - { id: line_4, from: mcu, from_side: bottom, to: psu, to_side: left, label: 5 V, kind: power, arrows: forward, style: dashed }
```

Positions and sizes are whole grid cells, `[ x, y ]` and `[ width, height ]`. One cell is 20 pixels on screen at full zoom. The position of a box that has a `parent` is counted from the corner of that parent, so moving a group changes one line of the file.

| Field | Meaning |
| --- | --- |
| `frame` | Where the board's frame sits on the combined plane of the Architecture tab. Left out until someone drags the board there; until then it takes a place in a row, in tab order. |
| `legend[]` | What the team means by a colour: `color` and `label`. Drawn as a small block under the diagram. The tool attaches no meaning to a colour. |
| `boxes[]` | A block. `id` is unique among the boxes and notes of the board; `name`, `at` and `size` are always there. |
| `boxes[].part`, `purpose`, `owner`, `notes` | Free text. `part`, `purpose` and `owner` are shown on the box when they fit. |
| `boxes[].components` | Parts inside the block, one string each. |
| `boxes[].links` | Labelled URLs, as on a device. |
| `boxes[].parent` | Id of the box this one sits inside. Boxes can be nested to any depth. |
| `boxes[].color` | `blue`, `emerald`, `violet`, `orange`, `cyan`, `pink`, `lime`, `indigo`, `teal` or `yellow`: the colours buses have in the pin view. Red and amber are kept for errors and warnings. |
| `boxes[].border` | `dashed`. Left out for a solid border. |
| `boxes[].ref` | The item of the pin-level config the box stands for: `{ type: mcu }`, `{ type: device, id: ... }` or `{ type: bus, id: ... }`. The box then shows what the pin view knows about it. Renaming the device or bus in the app keeps the link. |
| `boxes[].offboard` | `true` for a box that stands for something outside the board. Boxes inside it count as off-board too. Off-board boxes are not drawn on the combined plane. |
| `boxes[].board` | For an off-board box: id of the board it stands for. |
| `notes[]` | Free-standing text: `id`, `text`, `at`, `size`, and `parent` when it sits inside a box. |
| `lines[]` | A line between two boxes: `id`, `from` and `to` (box ids). |
| `lines[].from_side`, `to_side` | `top`, `right`, `bottom` or `left`. Left out: chosen from where the two boxes sit. |
| `lines[].label` | Text on the line. |
| `lines[].kind` | `can`, `uart`, `spi`, `i2c`, `usb`, `sdmmc`, `qspi`, `signal`, `power`, `rf` or `other`. Gives the line the colour that kind has in the Overview. Left out for a neutral line. |
| `lines[].arrows` | `forward` for an arrowhead at the `to` end, `both` for one at each end. Left out for none. |
| `lines[].style` | `dashed`. Left out for a solid line. |
| `lines[].connection` | Ties the line to a board-to-board connection this board is on. The line must run between a box of the board and an off-board box. It takes the colour of the connection, and on the combined plane the connection is drawn from the box on the board's side instead of from the board's frame. Of several lines tied to the same connection, the plane uses the first. |

How the combined plane uses this:

- Every board gets a frame with its diagram inside. Off-board boxes, what is inside them, and the lines to them are left out there: the other board's own diagram takes their place.
- Every connection between boards is drawn in the colour of its kind, with its name on it. It meets a board at the box of the line tied to it, or at the board's frame when no line is tied.
- A connection of more than two boards is drawn with one line fewer than it has boards. Each board is joined to the nearest of the boards already joined, starting from the leftmost (the topmost, where the boards are spread out more up and down than sideways). For boards in a row or in a column that is a chain from each to the next. Which board is drawn joined to which carries no meaning.
- A connection with one board so far ends in a hollow dot a short way out from that board.

## Canonical form

The app always writes a board the same way: fixed key order, the schema line first, no other comments. Short lists are written on one line with a space inside the brackets, `[ 24, 2 ]`. A file loaded and saved without edits is byte-identical, so pull request diffs show only real changes.

CI rejects files that are not in canonical form. `npm run format:configs` rewrites them. Comments are not kept: put the text in a `notes` field.

## Checks

| Severity | Examples |
| --- | --- |
| Error | A pin used twice. A signal the pin does not offer. A pin or instance the MCU does not have. An instance used by two buses. More buses of a kind than the MCU has instances. A device on a bus of another kind. Duplicate ids. Ends of one connection that are not the same kind, such as CAN on one board and UART on another (`other` goes with any kind). In the block diagram: a line whose `from` or `to` names no box, or that joins a box to itself; a `parent` that names no box, or boxes that sit inside each other in a loop. |
| Warning | Two I2C devices with the same address on one bus. One line shared by two devices. A config written against an older pin data tag. A UART connection that joins more than two boards. A signal line that has a pin and is still listed under `connections`. In the block diagram: a box linked to a device or bus that is no longer there, or to the MCU when none is chosen; a line tied to a connection the board is not on, or that does not have exactly one off-board end; an off-board box that names a board that does not exist. |
| Open | No MCU yet. A bus without an instance. A role or device pin without an MCU pin. An SPI device without a chip-select pin. A connection with only one board on it. A signal line without an MCU pin. |

Only errors fail CI. A connection is checked across all board files, and each finding is listed under every board it concerns. The checks on a block diagram are about whether it holds together, never about the design it shows. In the app a finding on a box or line is a small mark on it, and a click on the finding opens the diagram there.
