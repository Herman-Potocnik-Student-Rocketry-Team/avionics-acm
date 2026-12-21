# Avionics Configuration Manager project

## Scope

The project owns the common board config format, the web app that shows and edits it, and the checks that run on every change. Each subsystem team owns the config file of its own boards in `configs/`.

The tool describes wiring: MCU, buses, devices and pins on each board, and the connections between boards. It checks physical consistency only. Requirements, criticality and redundancy decisions belong to the teams and to `avionics-system`. Message content, IDs and bit rates belong to `avionics-protocol`.

## Team

| Responsibility | Assignment |
| --- | --- |
| Owning team | Avionics integration lead and subsystem representatives |
| Config owners | Main FC, RFC, PSU and BB, each for its own boards |
| Maintainers of the app | Pending confirmation |

## Open decisions

Confirm who reviews changes to each board config. Connections between boards are recorded here, in the board configs; decide whether `avionics-system/docs/interfaces/` links to the Overview tab or keeps its own agreements for what this tool does not hold (connectors, harness pinouts, electrical levels).
