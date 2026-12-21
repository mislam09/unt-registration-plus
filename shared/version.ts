declare const __VERSION__: string

/** This release, written once in package.json. The builds put it here and in the extension's manifest. */
export const version = __VERSION__

/** A version as Chrome accepts it for extensions, one to four dot-separated numbers. */
export const versionPattern = /^\d+(\.\d+){0,3}$/

/** Whether `version` comes before `other`, by number from the left. A missing part counts as zero. */
export function olderThan(version: string, other: string) {
  const [a, b] = [version, other].map((v) => v.split('.').map(Number))
  const differs = [0, 1, 2, 3].find((i) => (a[i] ?? 0) !== (b[i] ?? 0))
  return differs !== undefined && (a[differs] ?? 0) < (b[differs] ?? 0)
}
