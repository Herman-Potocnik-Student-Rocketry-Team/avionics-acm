// Reads the board configs and custom MCU definitions from disk.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { McuDef } from '../../src/core/mcu'
import { parseBoardYaml, parseCustomMcuYaml, type ParsedBoard } from '../../src/core/yaml'
import { ROOT } from './pin-data'

export interface ConfigFile extends ParsedBoard {
  /** File name without .yaml. */
  id: string
  path: string
  text: string
}

export async function readConfigs(dir = join(ROOT, 'configs')): Promise<ConfigFile[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.yaml')).sort()
  return Promise.all(
    names.map(async (name) => {
      const path = join(dir, name)
      const text = await readFile(path, 'utf8')
      return { id: name.replace(/\.yaml$/, ''), path, text, ...parseBoardYaml(text) }
    }),
  )
}

export async function readCustomMcu(ref: string): Promise<McuDef> {
  const id = ref.replace(/^custom:/, '')
  const def = parseCustomMcuYaml(await readFile(join(ROOT, 'pin-data', 'custom', `${id}.yaml`), 'utf8'))
  if (def.ref !== ref) throw new Error(`pin-data/custom/${id}.yaml declares ref ${def.ref}, expected ${ref}`)
  return def
}
