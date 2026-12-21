// Node-side access to ST's pin data: download at the pinned tag, cache on disk, parse.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildMcuDef,
  generatedFileName,
  gpioModesPath,
  mcuXmlPath,
  parseGpioModesXml,
  parseMcuXml,
  pinDataUrl,
  unresolvedIoPins,
  type McuDef,
  type PinDataSource,
} from '../../src/core/mcu'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export async function readSource(): Promise<PinDataSource> {
  return JSON.parse(await readFile(join(ROOT, 'pin-data', 'source.json'), 'utf8')) as PinDataSource
}

function cachePath(source: PinDataSource, path: string): string {
  return join(ROOT, 'node_modules', '.cache', 'acm-pin-data', source.tag, path)
}

/** One file from ST's repository at the pinned tag. Downloaded once, then read from the cache. */
export async function fetchPinDataFile(source: PinDataSource, path: string): Promise<string> {
  const cached = cachePath(source, path)
  try {
    return await readFile(cached, 'utf8')
  } catch {
    // Not cached yet.
  }
  const url = pinDataUrl(source, path)
  const response = await fetch(url)
  if (response.status === 404) throw new Error(`${path} does not exist in ${source.repo} at ${source.tag}`)
  if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`)
  const text = await response.text()
  await mkdir(dirname(cached), { recursive: true })
  await writeFile(cached, text)
  return text
}

export async function loadStMcu(source: PinDataSource, ref: string): Promise<McuDef> {
  const raw = parseMcuXml(await fetchPinDataFile(source, mcuXmlPath(ref)))
  const af = raw.gpioVersion ? parseGpioModesXml(await fetchPinDataFile(source, gpioModesPath(raw.gpioVersion))) : null
  if (af) {
    const missing = unresolvedIoPins(raw, af)
    if (missing.length > 0) {
      console.warn(`warning: ${ref}: ${missing.length} I/O pins have no GPIO modes entry: ${missing.join(', ')}`)
    }
  }
  return buildMcuDef(raw, af, { kind: 'st', repo: source.repo, tag: source.tag })
}

export { generatedFileName }
