# Avionics Configuration Manager

A shared record of which MCU each avionics board uses, which buses and devices it carries, and which pin does what. One config file per board, one web page to view and edit them, and checks that the wiring described is possible on the chosen MCU.

**Owning team:** Avionics integration lead and subsystem representatives

- [Project scope and team](docs/project.md)
- [Repository structure](docs/repository-structure.md)
- [Onboarding and review workflow](docs/onboarding.md)
- [Config format](docs/config-format.md)
- [Custom MCU definitions](pin-data/custom/README.md)

## What it does

- **One tab per board.** Choose the MCU, list the buses the board needs, choose instances and pins, add devices and wire their pins. The package is drawn from ST's pin data with every alternate function and AF number. A search field above it finds pins by name, by signal or by what they are used for.
- **Find an MCU by what the board needs.** The Choose MCU dialog starts from the buses the board lists and shows the parts that offer at least that many SPI, I2C, UART, CAN (optionally CAN FD only), SD/MMC, QSPI and USB peripherals, ADC inputs and I/O pins, in the package type and family you pick, smallest first. Enough peripherals is not yet a fit: the checks decide once pins are assigned.
- **Undo and redo.** Every change to a board can be taken back, with the buttons in the header or Ctrl/Cmd+Z, including changes that span several boards and a discarded draft. The history lasts until the page is reloaded.
- **Overview tab.** The whole system: every board, and every bus, signal line, power rail and RF link that runs between boards, with each board's end of it (instance and pins, or what is still undecided). Below that, a table of buses needed against peripheral instances the chosen MCU offers, and all boards side by side.
- **A block diagram per board.** Every board tab has a **Pins | Architecture** switch. The architecture view is a free-form diagram on a grid: boxes with a name, part number, purpose, internal components, owner, links and notes; boxes inside boxes; lines with a label, arrowheads and the colour of their kind; text notes; a colour legend the team writes itself. A box can be linked to the board's MCU, a device or a bus, and then shows what the pin view knows about it. The diagram is saved in the board's config file with everything else.
- **Architecture tab.** The diagrams of all boards on one plane, each in a frame of its own, joined by the connections between boards. A line into an off-board box of a board's diagram says which block a connection meets, and the plane then draws it from that block to the other board's. Drag the frames to arrange the plane. Both views export a PNG.
- **Checks.** A pin used twice, a signal the pin does not have, an instance used by two buses, more buses than the MCU has peripherals, two boards that disagree about what a shared connection is. The same checks run in the browser and on every pull request.
- **Changes by pull request.** Edits stay in your browser as a draft until you propose them. The published site always shows `main`.

The tool records wiring and checks that it is physically consistent. Which devices are flight-critical, and how redundancy is arranged, is the team's decision and is not modelled here.

## Run it

Needs Node.js 22 or newer.

```sh
npm install
npm run dev            # the app on http://localhost:5173
npm test               # unit tests
npm run check:configs  # what CI runs on configs/
npm run build          # static site in dist/
```

## Pin data

MCU descriptions come from [STMicroelectronics/STM32_open_pin_data](https://github.com/STMicroelectronics/STM32_open_pin_data) (BSD-3-Clause, see [pin-data/LICENSE-ST.txt](pin-data/LICENSE-ST.txt)), pinned to the tag in [pin-data/source.json](pin-data/source.json). MCUs used by a board config are built into the site. Any other STM32 can be picked in the app and is fetched from ST's repository at that tag.
