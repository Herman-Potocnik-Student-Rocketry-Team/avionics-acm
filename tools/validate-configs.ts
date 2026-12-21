// Checks every file in configs/: schema, canonical formatting, design checks against
// the MCU's pin data, and the connections between boards. Exits non-zero on errors;
// warnings and open items do not fail.
//
//   tsx tools/validate-configs.ts [dir]         check
//   tsx tools/validate-configs.ts --fix [dir]   rewrite files in canonical form first

import { writeFile } from 'node:fs/promises'
import { relative } from 'node:path'
import type { McuDef } from '../src/core/mcu'
import { indexMcu } from '../src/core/resolve'
import { validateSystem } from '../src/core/system'
import { validateBoard } from '../src/core/validate'
import { checkFormat, stringifyBoard } from '../src/core/yaml'
import { readConfigs, readCustomMcu } from './lib/configs'
import { loadStMcu, readSource, ROOT } from './lib/pin-data'

const args = process.argv.slice(2)
const fix = args.includes('--fix')
const dir = args.find((arg) => !arg.startsWith('--'))

const source = await readSource()
const configs = await readConfigs(dir)
let errors = 0
let warnings = 0
let open = 0

const fail = (file: string, message: string) => {
  errors++
  console.log(`  error    ${message}`)
  if (process.env.GITHUB_ACTIONS) console.log(`::error file=${file}::${message}`)
}

if (configs.length === 0) console.log('No config files found.')

// Connections are checked across all boards at once; each finding is listed under the board it concerns.
const systemIssues = validateSystem(configs.flatMap((config) => (config.board && config.board.id === config.id ? [config.board] : [])))

for (const config of configs) {
  const file = relative(ROOT, config.path)
  console.log(file)

  if (!config.board) {
    for (const message of config.errors) fail(file, message)
    continue
  }
  const board = config.board
  if (board.id !== config.id) fail(file, `id is "${board.id}" but the file is named ${config.id}.yaml; they must match`)

  const format = checkFormat(config.text)
  if (!format.canonical) {
    const comments = format.comments.filter((comment) => comment.text.trim() !== '')
    if (fix) {
      await writeFile(config.path, stringifyBoard(board))
      console.log(`  fixed    rewritten in canonical form${comments.length > 0 ? ` (${comments.length} comment(s) dropped)` : ''}`)
    } else {
      for (const comment of comments) {
        fail(file, `line ${comment.line}: comments are not kept by the app (${comment.text}). Move the text into a notes field.`)
      }
      fail(file, 'not in canonical form. Run: npm run format:configs')
    }
  }

  let mcu: McuDef | null = null
  if (board.mcu) {
    try {
      mcu = board.mcu.ref.startsWith('custom:') ? await readCustomMcu(board.mcu.ref) : await loadStMcu(source, board.mcu.ref)
    } catch (error) {
      console.log(`  note     ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const issues = [
    ...validateBoard(board, mcu ? indexMcu(mcu) : null, { currentTag: source.tag }),
    ...systemIssues.filter((issue) => issue.boardId === board.id),
  ]
  for (const issue of issues) {
    if (issue.severity === 'error') fail(file, issue.message)
    else {
      if (issue.severity === 'warning') warnings++
      else open++
      console.log(`  ${issue.severity.padEnd(8)} ${issue.message}`)
    }
  }
}

console.log(`\n${configs.length} file(s): ${errors} error(s), ${warnings} warning(s), ${open} open item(s)`)
if (errors > 0) process.exitCode = 1
