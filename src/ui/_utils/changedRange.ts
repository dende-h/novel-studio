/** 共通の先頭と末尾を除いた置換範囲。各 end は範囲に含まない。 */
export function changedRange(before: readonly string[], after: readonly string[]) {
  let start = 0
  let end = before.length
  let nextEnd = after.length
  while (start < end && start < nextEnd && before[start] === after[start]) start++
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
    end--
    nextEnd--
  }
  return { start, end, nextEnd }
}
