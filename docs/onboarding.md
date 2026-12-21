# Onboarding

1. Read the [project scope](project.md) and the [config format](config-format.md).
2. Open the published site, or run it locally with `npm install` and `npm run dev`.
3. Open your board's tab and edit. Your edits are a draft in your browser; nobody else sees them yet.
4. Choose **Propose change** to send the draft for review as a pull request.

## Proposing a change

The dialog shows what changed, the file diff and the check results. Then either:

- **Copy and open GitHub editor.** The file is copied to your clipboard and GitHub's editor opens on `configs/<board>.yaml`. Select everything, paste, choose "Create a new branch for this commit and start a pull request".
- **Create the pull request from here.** Optional. Paste a fine-grained personal access token limited to this repository, with read and write access to Contents and Pull requests. The token stays in your browser.

You can also edit `configs/<board>.yaml` by hand in a normal branch. Run `npm run format:configs` before committing; it rewrites the files in canonical form.

## Connections between boards

The Overview tab shows how the boards are connected. Work that crosses teams starts there.

1. **+ Connection**: say what it is, name it, tick the boards on it. Each board gets its end as a need: a bus without an instance, or for a signal line a pin still to choose.
2. Each team opens its own tab and fills in its end: instance and pins for a bus, an MCU pin for a signal line.
3. The chart shows a filled dot where a board's end is decided and a hollow one where it is not.

A connection is recorded in each board's own file, so a change that touches four boards is four proposals, one per file, each reviewed by the team that owns the board. The Overview lists the boards you have edited with a **Propose** button for each. Every proposal passes the checks alone: a connection with one board so far is an open item, not an error.

Each proposal is checked against the other boards as they are on `main`, not against drafts in your browser. Two proposals that each pass can therefore disagree once both are merged, for example CAN on one board and UART on another under the same name. To catch that before the merge, protect `main` with "Require branches to be up to date before merging". If it happens anyway, CI fails on `main` until one board is corrected; the site still deploys and shows the error on the connection.

To change what an existing connection is (its kind), give it a new name. The boards then move over one proposal at a time, where a change of kind under the same name would fail on the first proposal.

## Review

CI runs `npm run check:configs` on every pull request. Errors fail the check. Warnings and open items do not: a board that only lists what it needs is a valid state. Ask the team that owns the board to review, and every team whose board is on a connection the change touches.

After the merge the site rebuilds and shows the new config. A draft that matches the published file is dropped by itself.

## Working on the app

```sh
npm test            # unit tests
npm run typecheck
npm run schema      # after changing src/core/schema.ts
```

Keep logic in `src/core/` free of browser and React code so the tools and tests can use it. A change to the format needs a matching change to `docs/config-format.md` and the schema.
