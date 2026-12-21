import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { findPhrase } from '../lib/phrase-lookup.ts'

const report = JSON.parse(execFileSync('work/speech/venv/bin/python', ['speech/evaluate.py', ...process.argv.slice(2)], { encoding: 'utf8' }))
const tsv = readFileSync(new URL('../work/speech/phrases.tsv', import.meta.url), 'utf8')
const rows = tsv.split(/\r?\n/).slice(1).filter(Boolean).map(line => {
  const [key, category, mandarin, aliases] = line.split('\t')
  return { key, category, mandarin, aliases: aliases.split('|'), variants: [] }
})
const mandarin = { correct: 0, wrong: 0, unavailable: 0 }
for (const { expected, heard } of report.mandarin ?? []) {
  const key = findPhrase(rows, heard)?.key
  mandarin[key === expected ? 'correct' : key ? 'wrong' : 'unavailable']++
  if (key !== expected) console.error('复查', expected, heard, key || '未命中')
}
console.log(JSON.stringify({ ...report, mandarin }, null, 2))
