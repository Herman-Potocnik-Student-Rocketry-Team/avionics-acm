// Loads MCU definitions in the browser. Three sources, tried in this order:
//   1. custom:<id>         a hand-written definition in pin-data/custom/
//   2. built with the site every ST MCU referenced by a config in configs/
//   3. ST's repository     any other part: the two XML files are fetched at the
//                          pinned tag, parsed here and cached in IndexedDB

import { PIN_DATA } from '../config'
import {
  buildMcuDef,
  generatedFileName,
  gpioModesPath,
  mcuXmlPath,
  parseGpioModesXml,
  parseMcuXml,
  pinDataUrl,
  type McuDef,
} from '../core/mcu'
import { decodeSummaries, summariseMcu, type McuSummary, type PartRow, type SummaryFile } from '../core/summary'
import { parseCustomMcuYaml } from '../core/yaml'

const bundled = import.meta.glob<McuDef>('../generated/pin-data/*.json', { import: 'default' })
const customFiles = import.meta.glob<string>('../../pin-data/custom/*.yaml', { query: '?raw', import: 'default' })

const DB_NAME = 'acm-pin-data'
const STORE = 'mcu'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function cacheGet(key: string): Promise<McuDef | undefined> {
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result as McuDef | undefined)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return undefined
  }
}

async function cachePut(key: string, def: McuDef): Promise<void> {
  try {
    const db = await openDb()
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(def, key)
  } catch {
    // The cache is an optimisation; without it the files are fetched again next time.
  }
}

async function fetchText(path: string): Promise<string> {
  const response = await fetch(pinDataUrl(PIN_DATA, path))
  if (response.status === 404) throw new Error(`${path} is not in ST's pin data at ${PIN_DATA.tag}`)
  if (!response.ok) throw new Error(`Could not download ${path}: HTTP ${response.status}`)
  return response.text()
}

async function loadFromSt(ref: string): Promise<McuDef> {
  const key = `${PIN_DATA.tag}/${ref}`
  const cached = await cacheGet(key)
  if (cached) return cached
  const raw = parseMcuXml(await fetchText(mcuXmlPath(ref)))
  const af = raw.gpioVersion ? parseGpioModesXml(await fetchText(gpioModesPath(raw.gpioVersion))) : null
  const def = buildMcuDef(raw, af, { kind: 'st', repo: PIN_DATA.repo, tag: PIN_DATA.tag })
  void cachePut(key, def)
  return def
}

async function load(ref: string): Promise<McuDef> {
  if (ref.startsWith('custom:')) {
    const loader = customFiles[`../../pin-data/custom/${ref.slice('custom:'.length)}.yaml`]
    if (!loader) throw new Error(`There is no pin-data/custom/${ref.slice('custom:'.length)}.yaml`)
    return parseCustomMcuYaml(await loader())
  }
  const loader = bundled[`../generated/pin-data/${generatedFileName(ref)}`]
  return loader ? loader() : loadFromSt(ref)
}

const pending = new Map<string, Promise<McuDef>>()

export function loadMcu(ref: string): Promise<McuDef> {
  let promise = pending.get(ref)
  if (!promise) {
    promise = load(ref)
    pending.set(ref, promise)
    // A failed download should be retried on the next request, not remembered.
    promise.catch(() => pending.delete(ref))
  }
  return promise
}

/** ids of the hand-written definitions shipped with the site, as custom:<id>. */
export function customMcuRefs(): string[] {
  return Object.keys(customFiles)
    .map((path) => `custom:${path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length)}`)
    .sort()
}

let indexPromise: Promise<string[]> | null = null

/** RefNames of every MCU in ST's pin data at the pinned tag. */
export function loadMcuIndex(): Promise<string[]> {
  indexPromise ??= import('../../pin-data/mcu-index.json').then((module) => module.default.refs)
  return indexPromise
}

export interface McuSummaries {
  summaries: Map<string, McuSummary>
  /** Parts in the index whose description could not be read when the summary was built. */
  unreadable: string[]
}

let summaryPromise: Promise<McuSummaries> | null = null

/** What every ST part offers, for finding an MCU by what a board needs. Loaded on first use. */
export function loadMcuSummaries(): Promise<McuSummaries> {
  summaryPromise ??= import('../../pin-data/mcu-summary.json').then((module) => {
    const file = module.default as SummaryFile
    return { summaries: new Map(decodeSummaries(file).map((summary) => [summary.ref, summary])), unreadable: file.unreadable }
  })
  // A failed load should be retried the next time the picker opens.
  summaryPromise.catch(() => (summaryPromise = null))
  return summaryPromise
}

/** The hand-written parts, summarised here because they are not in ST's data. */
export function loadCustomParts(): Promise<PartRow[]> {
  return Promise.all(
    customMcuRefs().map((ref) =>
      loadMcu(ref).then(
        (def): PartRow => ({ ref, summary: { ...summariseMcu(def), ref }, custom: true }),
        (): PartRow => ({ ref, summary: null, custom: true }),
      ),
    ),
  )
}
