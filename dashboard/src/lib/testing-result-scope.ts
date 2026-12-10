/** Keeps a late Testing response from replacing the result for a newer selection. */
export function createTestingResultScope() {
  let generation = 0
  return {
    begin: () => ++generation,
    invalidate: () => { generation += 1 },
    isCurrent: (ticket: number) => ticket === generation,
  }
}
