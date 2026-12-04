/** Short random ids. Uses crypto.getRandomValues (available in Node 19+, Electron and browsers). */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function createId(prefix = ''): string {
  const bytes = new Uint8Array(12)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return prefix ? `${prefix}_${out}` : out
}

/**
 * Deep-copy a model value. Works on immer drafts (structuredClone does not) and
 * is valid because the whole model is JSON-serializable by contract.
 */
export function cloneModel<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
