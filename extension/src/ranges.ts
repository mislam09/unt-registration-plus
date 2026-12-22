/** Option numbers in short, such as "1–3, 7" for 1, 2, 3 and 7. */
export function ranges(numbers: string[]) {
  const sorted = [...new Set(numbers)].map(Number).sort((a, b) => a - b)
  const parts: [first: number, last: number][] = []
  for (const n of sorted) {
    const part = parts.at(-1)
    if (part && n === part[1] + 1) part[1] = n
    else parts.push([n, n])
  }
  return parts
    .map(([first, last]) => (first === last ? first : first + (last === first + 1 ? ', ' : '–') + last))
    .join(', ')
}
