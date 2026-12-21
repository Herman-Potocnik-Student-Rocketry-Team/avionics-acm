// Reads files out of a .tar.gz held in memory. Enough of the tar format for the archives
// GitHub serves: ustar headers, and pax records for names too long for a header. Nothing is
// written to disk.

import { gunzipSync } from 'node:zlib'

const BLOCK = 512

function text(block: Buffer, start: number, length: number): string {
  const end = block.indexOf(0, start)
  return block.toString('utf8', start, end >= 0 && end < start + length ? end : start + length)
}

/** The `path` record of a pax extended header, if it has one. */
function paxPath(data: Buffer): string | null {
  let offset = 0
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset)
    if (space < 0) break
    const length = Number(data.toString('utf8', offset, space))
    if (!Number.isInteger(length) || length <= 0) break
    const record = data.toString('utf8', space + 1, offset + length - 1)
    const equals = record.indexOf('=')
    if (equals > 0 && record.slice(0, equals) === 'path') return record.slice(equals + 1)
    offset += length
  }
  return null
}

/**
 * Every regular file of the archive whose path, without the archive's top folder, passes
 * `want`. Yields that path and the file's bytes.
 */
export function* filesOfTarGz(archive: Buffer, want: (path: string) => boolean): Generator<{ path: string; data: Buffer }> {
  const tar = gunzipSync(archive)
  let offset = 0
  let longPath: string | null = null
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK)
    if (header.every((byte) => byte === 0)) break
    const size = parseInt(text(header, 124, 12).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0) throw new Error('The archive is damaged: a file has no valid size')
    const type = String.fromCharCode(header[156] ?? 0)
    const body = tar.subarray(offset + BLOCK, offset + BLOCK + size)
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK

    if (type === 'x') {
      longPath = paxPath(body)
      continue
    }
    if (type === 'g') continue
    const prefix = text(header, 345, 155)
    const name = longPath ?? (prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100))
    longPath = null
    if (type !== '0' && type !== '\0') continue
    const path = name.slice(name.indexOf('/') + 1)
    if (want(path)) yield { path, data: Buffer.from(body) }
  }
}
