/**
 * Whether two values of plain data say the same. The order of an object's fields makes no difference:
 * `chrome.storage` gives them back sorted by name, so the JSON text of a stored value differs from that
 * of the value it was made from. Nor does a field without a value, which is not stored.
 */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [one, other] = [a, b] as Record<string, unknown>[]
  const keys = new Set([...Object.keys(one), ...Object.keys(other)])
  return [...keys].every((key) => equal(one[key], other[key]))
}
