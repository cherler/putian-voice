// A translation is one whole meaning. A weak neighbour is never spoken.
export function translation<T extends {variants: {clip: string}[]}>(
  rows: T[], answer?: {state: string; clips: string[]},
) {
  if (answer?.state !== 'match' || answer.clips.length !== 1) return
  return rows.find(p => p.variants.some(v => v.clip === answer.clips[0]))
}

export function preferred<T extends {accent?: string; usage?: string}>(takes: T[]) {
  const clear = takes.filter(t => t.usage !== 'listen')
  return clear.find(v => v.accent === '莆田腔') ??
    clear.find(v => v.accent !== '仙游腔') ?? clear[0]
}

// Ignore isolated input pops. A user can also press stop at any time.
export function endOfPhrase() {
  let last = 0, voiced = 0, peak = 0
  return (elapsed: number, level: number) => {
    peak = Math.max(level, peak)
    if (level > Math.max(.052, peak * .13)) {
      last = elapsed
      voiced++
    }
    return elapsed >= 8.65 || (voiced >= 4 && elapsed - last >= .85)
  }
}
