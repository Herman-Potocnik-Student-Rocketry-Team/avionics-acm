// Writes schema/board.schema.json from the Zod schema.
//   tsx tools/emit-schema.ts           write the file
//   tsx tools/emit-schema.ts --check   fail if the committed file is out of date

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { BoardSchema } from '../src/core/schema'
import { ROOT } from './lib/pin-data'

const schema = {
  $id: 'board.schema.json',
  title: 'Avionics board pin configuration',
  ...z.toJSONSchema(BoardSchema, { target: 'draft-2020-12', io: 'input' }),
}
const text = `${JSON.stringify(schema, null, 2)}\n`
const path = join(ROOT, 'schema', 'board.schema.json')

if (process.argv.includes('--check')) {
  const current = await readFile(path, 'utf8').catch(() => '')
  if (current !== text) {
    console.error('schema/board.schema.json is out of date. Run: npm run schema')
    process.exitCode = 1
  } else {
    console.log('schema/board.schema.json is up to date')
  }
} else {
  await writeFile(path, text)
  console.log('wrote schema/board.schema.json')
}
