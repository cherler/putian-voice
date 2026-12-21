export type Take = {
  clip: string
  key: string
  dialect: string
  spelling: string
  start: number
  video: string
  creator: string
  title: string
  accent?: string
  ageBand?: string
  label?: string
  note?: string
  usage?: 'listen' | 'index'
}
export type Phrase = {
  key: string
  mandarin: string
  aliases: string[]
  category: string
  variants: Take[]
}

function key(s: string) {
  return s.normalize('NFKC').replace(/[\s，,]/gu, '').replace(/[。.!?]+$/gu, '')
}

// Whole phrases only. In particular, "没吃过了" must never resolve to "吃过了".
export function findPhrase(rows: Phrase[], text: string) {
  const needle = key(text)
  if (!needle) return
  const question = /[?？]\s*$/.test(text)
  const matches = rows.filter(row => (!question || /[?？]$/.test(row.mandarin))
    && [row.mandarin, ...row.aliases].some(alias => key(alias) === needle))
  return matches.length === 1 ? matches[0] : undefined
}
