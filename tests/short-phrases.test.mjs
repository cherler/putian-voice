import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findPhrase } from '../lib/phrase-lookup.ts'

const rows = [
  { key: 'dinner', mandarin: '吃晚饭了吗？', aliases: ['你吃晚饭了没', '你吃晚饭了吗'] },
  { key: 'lunch', mandarin: '吃午饭了吗？', aliases: [] },
  { key: 'yes', mandarin: '吃过了', aliases: ['我吃过了'] },
  { key: 'no', mandarin: '还没吃', aliases: ['我还没吃'] },
]

test('lookup tolerates spaces and final punctuation without changing polarity or meal', () => {
  assert.equal(findPhrase(rows, '你，吃 晚饭了没？')?.key, 'dinner')
  assert.equal(findPhrase(rows, '吃午饭了吗')?.key, 'lunch')
  assert.equal(findPhrase(rows, '我吃过了！')?.key, 'yes')
  assert.equal(findPhrase(rows, '我还没吃。')?.key, 'no')
  for (const text of ['吃过了？', '吃饭了吗', '还没吃过了', '我没吃晚饭', '明天吃饭吗', '？']) {
    assert.equal(findPhrase(rows, text), undefined)
  }
  assert.equal(findPhrase([...rows, { ...rows[0], key: 'ambiguous' }], '你吃晚饭了吗？'), undefined)
})

test('published metadata only contains public phrases and source references', async () => {
  const { readFileSync } = await import('node:fs')
  const book = JSON.parse(readFileSync(new URL('../static-site/catalog.json', import.meta.url), 'utf8'))
  assert.ok(book.length >= 54)
  for (const row of book) {
    assert.deepEqual(Object.keys(row).sort(), ['aliases','category','key','mandarin','variants'])
    assert.ok(row.variants.length)
    assert.equal(findPhrase(book, row.mandarin)?.key, row.key)
    for (const ref of row.variants) {
      assert.deepEqual(Object.keys(ref).sort(), ['accent','creator','dialect','spelling','start','video'])
      assert.match(ref.video,/^\d{15,22}$/)
      assert.ok(ref.start >= 0 && Number.isFinite(ref.start))
      assert.ok(Object.values(ref).every(v => String(v).length < 160))
    }
  }
})

import { translation, preferred, endOfPhrase } from '../lib/interpret.ts'

test('autoplay accepts one reliable meaning and prefers a dry Putian recording', () => {
  const variants = [
    { clip: 'music', usage: 'listen', accent: '莆田腔' },
    { clip: 'x', accent: '仙游腔' }, { clip: 'p', accent: '莆田腔' },
  ]
  const rows = [{ key:'hello', variants }]
  assert.equal(translation(rows, { state:'match', clips:['x'] })?.key, 'hello')
  for (const state of ['compare','hint','unknown']) assert.equal(translation(rows, {state,clips:['x']}), undefined)
  assert.equal(translation(rows, {state:'match',clips:['x','p']}), undefined)
  assert.equal(preferred(variants).clip,'p')
  assert.equal(preferred(variants.slice(0,1)),undefined)
})

test('one tap recording ends after speech followed by a pause, not a single pop', () => {
  const end = endOfPhrase()
  assert.equal(end(.1,.3),false)
  assert.equal(end(1.6,.01),false)
  for (let i=0; i<9; i++) assert.equal(end(1.7+i*.05,.32),false)
  assert.equal(end(2.48,.01),false)
  assert.equal(end(3.02,.01),true)
  assert.equal(endOfPhrase()(8.7,0),true)
})
