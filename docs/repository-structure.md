# Repository structure

| Path | Contents |
| --- | --- |
| `README.md` | Project entry point and links. |
| `.github/pull_request_template.md` | Review and validation checklist. |
| `.github/workflows/` | `ci.yml` checks configs, tests and build on every pull request. `pages.yml` publishes `main` to GitHub Pages, whatever the config checks say. |
| `configs/` | One `<board>.yaml` per board. The app shows one tab per file. |
| `schema/board.schema.json` | JSON Schema of the config format, generated from `src/core/schema.ts`. Gives editors completion and checks. |
| `pin-data/source.json` | The ST pin data release this repository is pinned to. |
| `pin-data/mcu-index.json` | Names of every MCU in that release, for the MCU picker. Generated. |
| `pin-data/mcu-summary.json` | What each of those MCUs offers (package, pin counts, peripheral instances, ADC inputs), one row per part, for finding an MCU by what a board needs. Generated together with the index. |
| `pin-data/custom/` | Hand-written definitions for parts ST's data does not cover. |
| `pin-data/LICENSE-ST.txt` | Licence of ST's pin data, which the files above and the test fixtures derive from. |
| `src/core/` | Format, pin data parser, lookups, design checks, the connections between boards (`system.ts`), the block diagram of a board (`architecture.ts`) and the plane of all diagrams (`plane.ts`). Plain TypeScript, shared by the app, the tools and the tests. |
| `src/data/`, `src/state/`, `src/ui/` | The web app: loading, drafts and GitHub access; application state; views. |
| `src/ui/arch/` | The Architecture view of a board and the Architecture tab of all boards. Drawn with React Flow (`@xyflow/react`); pictures are made with `html-to-image`, kept at exactly `1.11.11`, the version the React Flow documentation says to use. Loaded only when one of the two views is opened. |
| `tools/` | `validate-configs.ts` (CI check and formatter), `sync-pin-data.ts` (pin data for the build, and the MCU index and summary), `emit-schema.ts`. |
| `tests/host/` | Unit tests and fixtures, including ST files for three parts. `fixtures/arch/` holds boards with block diagrams, in a folder of their own because other tests read every file of a fixture folder. |
| `docs/` | Project scope, onboarding and the config format reference. |

`src/generated/` is written by `tools/sync-pin-data.ts` before `dev` and `build` and is not committed.

## Updating the pin data

1. Set the new tag and commit in `pin-data/source.json`.
2. Run `npm run pin-data:index` to rebuild the MCU index and the MCU summary. It downloads ST's repository once, as an archive of that commit, and needs network access. Commit both files.
3. Run `npm run check:configs`. Each config written against the old tag gets a warning: re-check the board in the app and update `mcu.pin_data`.
