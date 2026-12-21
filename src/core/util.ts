const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** Orders PA2 before PA10 and SPI2 before SPI10. */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b)
}

/** Small stable string hash (FNV-1a), used to notice that a published file changed under a draft. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Lowercase identifier made of letters, digits and underscores, starting with a letter. */
export function slugify(text: string, fallback: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32)
  if (slug === '') return fallback
  return /^[a-z]/.test(slug) ? slug : `${fallback}_${slug}`
}

/** `base`, or `base_2`, `base_3`... when taken. */
export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}_${n}`
    if (!used.has(candidate)) return candidate
  }
}
