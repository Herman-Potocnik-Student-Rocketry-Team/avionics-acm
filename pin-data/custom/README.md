# Custom MCU definitions

ST's pin data covers STM32 parts only. To plan a board around another MCU or module, add `<id>.yaml` here and set `mcu.ref: custom:<id>` and `mcu.pin_data: custom` in the board config. The part then appears in the MCU picker.

```yaml
ref: custom:example-module
package: QFN32
pins:
  - { name: GND, position: 1, type: power }
  - { name: IO4, position: 2, signals: [SPI2_SCK, { name: ADC1_IN4, af: 2 }] }
  - { name: IO5, position: 3, signals: [SPI2_MISO] }
  - { name: EN, position: 4, type: reset }
```

- `position` is the package pin number, or a ball name such as `A1`. The package is drawn when the positions are complete: `1..N` for leaded packages, a full grid for ball grids. Otherwise the pin table is shown.
- `type` is `io` (default), `power`, `reset`, `boot`, `mono`, `nc` or `other`. Only `io` pins can be assigned.
- `signals` lists what an I/O pin can do besides GPIO. Name them the ST way, `<INSTANCE>_<ROLE>` (`SPI2_SCK`, `I2C1_SDA`, `USART1_TX`, `FDCAN1_RX`), and the bus tools and the fit check work for the part.
