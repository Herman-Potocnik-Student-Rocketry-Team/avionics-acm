// Prepares the pin data the app is built with.
//
//   tsx tools/sync-pin-data.ts           Write src/generated/pin-data/<ref>.json for every ST MCU
//                                        referenced in configs/. Runs before `dev` and `build`.
//   tsx tools/sync-pin-data.ts --index   Rebuild pin-data/mcu-index.json (every part by name) and
//                                        pin-data/mcu-summary.json (what each part offers) from the
//                                        pinned tag. Run after changing the tag in pin-data/source.json.
//                                        Both files are committed; nothing rebuilds them otherwise.

import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildMcuDef, parseMcuXml } from '../src/core/mcu'
import { encodeSummaries, stringifySummaryFile, summariseMcu, type McuSummary } from '../src/core/summary'
import { filesOfTarGz } from './lib/archive'
import { readConfigs } from './lib/configs'
import { generatedFileName, loadStMcu, readSource, ROOT } from './lib/pin-data'

async function buildIndex(): Promise<void> {
  const source = await readSource()
  const url = `https://api.github.com/repos/${source.repo}/git/trees/${source.commit}?recursive=1`
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'acm-pin-data' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const response = await fetch(url, { headers })
  if (!response.ok) throw new Error(`Could not list ${source.repo}: HTTP ${response.status}`)
  const body = (await response.json()) as { truncated: boolean; tree: { path: string; type: string }[] }
  if (body.truncated) throw new Error('GitHub returned a truncated file list; the index would be incomplete')
  const refs = body.tree
    .filter((entry) => entry.type === 'blob' && /^mcu\/[^/]+\.xml$/.test(entry.path))
    .map((entry) => entry.path.slice('mcu/'.length, -'.xml'.length))
    .sort()
  await writeFile(join(ROOT, 'pin-data', 'mcu-index.json'), `${JSON.stringify({ tag: source.tag, refs }, null, 1)}\n`)
  console.log(`pin-data/mcu-index.json: ${refs.length} MCUs at ${source.tag}`)
  await buildSummary(refs)
}

/**
 * What every part offers, for finding an MCU by what a board needs. Reading 2,000 parts one
 * request at a time would take minutes, so the repository is downloaded once, as an archive
 * of the pinned commit, and read in memory.
 */
async function buildSummary(refs: string[]): Promise<void> {
  const source = await readSource()
  const url = `https://codeload.github.com/${source.repo}/tar.gz/${source.commit}`
  const response = await fetch(url, { headers: { 'User-Agent': 'acm-pin-data' } })
  if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`)
  const archive = Buffer.from(await response.arrayBuffer())

  const wanted = new Set(refs)
  const summaries: McuSummary[] = []
  const unreadable: string[] = []
  for (const file of filesOfTarGz(archive, (path) => /^mcu\/[^/]+\.xml$/.test(path))) {
    const ref = file.path.slice('mcu/'.length, -'.xml'.length)
    if (!wanted.delete(ref)) continue
    try {
      const def = buildMcuDef(parseMcuXml(file.data.toString('utf8')), null, { kind: 'st', repo: source.repo, tag: source.tag })
      summaries.push({ ...summariseMcu(def), ref })
    } catch (error) {
      unreadable.push(ref)
      console.warn(`warning: ${ref}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  // A part the list names but the archive does not hold would be a mismatch between the two downloads.
  if (wanted.size > 0) throw new Error(`The archive lacks ${wanted.size} of the listed parts, e.g. ${[...wanted].slice(0, 3).join(', ')}`)

  const file = encodeSummaries(source.tag, summaries, unreadable)
  await writeFile(join(ROOT, 'pin-data', 'mcu-summary.json'), stringifySummaryFile(file))
  console.log(`pin-data/mcu-summary.json: ${summaries.length} MCUs summarised, ${unreadable.length} could not be read`)
}

async function syncReferenced(): Promise<void> {
  const source = await readSource()
  const outDir = join(ROOT, 'src', 'generated', 'pin-data')
  await mkdir(outDir, { recursive: true })

  const refs = new Set<string>()
  for (const config of await readConfigs()) {
    const ref = config.board?.mcu?.ref
    if (ref && !ref.startsWith('custom:')) refs.add(ref)
  }

  const wanted = new Set<string>()
  let failed = false
  for (const ref of [...refs].sort()) {
    try {
      const def = await loadStMcu(source, ref)
      const name = generatedFileName(ref)
      wanted.add(name)
      await writeFile(join(outDir, name), JSON.stringify(def))
      console.log(`pin data: ${ref} (${def.package}, ${def.pins.length} pins)`)
    } catch (error) {
      failed = true
      console.error(`pin data: ${ref}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  for (const name of await readdir(outDir)) {
    if (name.endsWith('.json') && !wanted.has(name)) await rm(join(outDir, name))
  }
  if (refs.size === 0) console.log('pin data: no ST MCU referenced in configs/')
  if (failed) process.exitCode = 1
}

await (process.argv.includes('--index') ? buildIndex() : syncReferenced())
