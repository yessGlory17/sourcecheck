// Small English text helpers for the pane's labels.

/** `count` with its noun, singular or plural: "1 search", "3 searches". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
}
