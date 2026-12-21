import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { encodeWav } from '../lib/voice-audio.ts'

const base = process.env.PUSHENG_SPEECH_URL
const local = { skip: base ? false : 'Requires the local H3 pilot' }
test('real clips, local matching, explicit teaching, replay and mobile layout', local, async t => {
  assert.equal(new URL(base).hostname, '127.0.0.1')
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors = [], offsite = [], posts = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => {
    const u = new URL(req.url())
    if (u.origin !== new URL(base).origin) offsite.push(u.origin)
    if (req.method() === 'POST') posts.push(u.pathname)
  })
  await page.goto(base)
  const f = page.getByRole('region', { name: '莆田话译普通话' })
  const r = page.getByRole('region', { name: '普通话译莆田话' })
  const input = page.getByLabel('普通话短句')
  await input.fill('你吃晚饭了没？')
  await r.getByText('汝食暝未？', { exact: true }).waitFor()
  assert.equal(await r.locator('.take').count(), 2)
  await r.locator('.take-play').last().click()
  await page.waitForFunction(() => document.querySelector('main > audio').currentTime > .02)
  const { phrases } = await (await page.request.get(base + '/local/phrases')).json()
  for (const phrase of phrases) {
    await input.fill(phrase.mandarin)
    const first = phrase.variants[0]
    assert.equal(await r.locator('.take b').first().innerText(), first.dialect || first.accent || first.label)
  }
  await page.getByRole('button', { name: '两地对读' }).click()
  await page.getByRole('button', { name: /^太阳/ }).click()
  await r.getByText('莆田腔', { exact: true }).first().waitFor()
  await r.getByText('仙游腔', { exact: true }).first().waitFor()
  assert.equal(await r.locator('.take').count(), phrases.find(p => p.key === 'sun').variants.length)
  await r.locator('.take-play').nth(1).click()
  await page.waitForFunction(() => document.querySelector('main > audio').currentTime > .02)
  await input.fill('晚饭吃了没？')
  const dinner = phrases.find(x => x.key === 'dinner')
  const buffer = await (await page.request.get(base + '/local/audio/' + dinner.variants[1].clip)).body()
  const part = await page.request.get(base + '/local/audio/' + dinner.variants[1].clip, { headers: { Range: 'bytes=0-15' } })
  assert.equal(part.status(), 206)
  assert.deepEqual(await part.body(), buffer.subarray(0, 16))
  const file = { name: 'reference.wav', mimeType: 'audio/wav', buffer }
  await f.locator('input[type=file]').setInputFiles(file)
  await f.getByText('吃晚饭了吗？', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '晚饭吃了没？')
  await input.fill('今天我还没吃晚饭')
  await r.getByText(/短句本还没有/).waitFor()
  assert.equal(await r.locator('.take').count(), 0)
  const mandarin = execFileSync('work/speech/venv/bin/python', ['-c', [
    'import sys',
    'sys.path.insert(0,"speech")',
    'from library import DATA, RATE, sources, table, wav_bytes',
    'row = next(r for r in table(DATA/"mandarin.tsv") if r["key"]=="no")',
    'track = sources()[1][row["source"]]',
    'sys.stdout.buffer.write(wav_bytes(track[round(float(row["start"])*RATE):round(float(row["end"])*RATE)]))',
  ].join('\n')])
  await r.locator('input[type=file]').setInputFiles({ ...file, buffer: mandarin })
  await r.getByText('未曾食', { exact: true }).first().waitFor()
  assert.equal(await input.inputValue(), '还没吃')
  assert.equal(await f.locator('.take b').innerText(), '吃晚饭了吗？')
  await input.fill('早饭吃了吗')
  await f.getByText('教莆声记住这句').click()
  await f.getByLabel('这段录音的普通话意思').fill('自定义测试说法')
  await f.getByRole('checkbox').check()
  await f.getByRole('button', { name: '存在此浏览器' }).click()
  await f.getByText('自定义测试说法', { exact: true }).waitFor()
  await page.reload()
  await input.fill('自定义测试说法')
  await r.locator('audio').waitFor()
  await f.locator('input[type=file]').setInputFiles(file)
  await f.getByText('自定义测试说法', { exact: true }).waitFor()
  assert.deepEqual(posts, ['/local/putian', '/local/mandarin'])
  await f.getByRole('button', { name: '说莆田话' }).click()
  await f.getByText('停止并翻译').waitFor()
  assert.equal(await r.getByRole('button', { name: '说普通话' }).isDisabled(), true)
  await page.waitForTimeout(700)
  await f.getByText('停止并翻译').click()
  await f.getByText('说莆田话', { exact: true }).waitFor()
  const silent = Buffer.from(await encodeWav(new Float32Array(16000)).arrayBuffer())
  await f.locator('input[type=file]').setInputFiles({ ...file, buffer: silent })
  await f.getByText(/太安静/).waitFor()
  await f.locator('input[type=file]').setInputFiles({ ...file, buffer: Buffer.concat([silent, silent]).subarray(0, 50) })
  await f.getByRole('alert').waitFor()
  await page.getByRole('button', { name: '关心', exact: true }).click()
  await page.locator('.saying').first().click()
  await r.locator('.take').first().waitFor()
  for (const width of [320, 390, 720, 1280]) {
    await page.setViewportSize({ width, height: 840 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(offsite, [])
})

test('local API does not serve the archive, model files, other sites or unchecked input', local, async () => {
  const get = (path, headers) => fetch(base + path, { headers })
  assert.equal((await get('/local/phrases', { Origin: 'https://example.org' })).status, 403)
  for (const path of ['/local/audio/missing', '/work/speech/sources.json', '/config.json', '/assets/sources.json',
    '/assets/%2e%2e%2fsources.json', '/local/audio/%2e%2e%2fsources.json'])
    assert.equal((await get(path)).status, 404)
  const post = headers => fetch(base + '/local/putian', { method: 'POST', headers, body: new Uint8Array(32044) })
  assert.equal((await post({ 'Content-Type': 'audio/wav' })).status, 415)
  assert.equal((await post({ 'Content-Type': 'audio/wav', 'X-Pusheng': '1' })).status, 400)
})

test('same-phrase collection on a separate temporary loopback server survives refresh and supports deletion', local, async t => {
  const { spawn } = await import('node:child_process')
  const { createInterface } = await import('node:readline')
  const { once } = await import('node:events')
  // A disposable database keeps tests out of the user's collection. Use the real
  // HTTP handler and UI, a deliberately unknown answer and one local test phrase.
  const proc = spawn('work/speech/venv/bin/python', ['-c', [
    'import sys, tempfile, threading, pathlib',
    'sys.path.insert(0, "speech")',
    'from types import SimpleNamespace',
    'from server import serve, Collection, DATA',
    'from library import load',
    'phrases, _, media = load()',
    'with tempfile.TemporaryDirectory() as temp:',
    '    app = SimpleNamespace(phrases=phrases,media=media,collection=Collection({"dinner"},pathlib.Path(temp)/"test.sqlite3"),recognize=lambda *args: dict(state="unknown",clips=[]))',
    '    with serve(0, app, DATA/"site") as server:',
    '        threading.Thread(target=server.serve_forever,daemon=True).start()',
    '        print(server.server_port,flush=True)',
    '        sys.stdin.readline()',
    '        server.shutdown()',
  ].join('\n')], { stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => proc.stdin.end())
  const lines = createInterface({ input: proc.stdout })
  const [port] = await Promise.race([
    once(lines, 'line'),
    once(proc, 'exit').then(() => { throw Error('Temporary server unavailable') }),
  ])
  const origin = 'http://127.0.0.1:' + port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } })
  page.setDefaultTimeout(5000)
  await page.goto(origin)
  const input = page.getByLabel('普通话短句')
  const open = async () => {
    await input.fill('晚饭吃了没')
    await page.locator('.collect summary').click()
  }
  await open()
  const section = page.locator('.collect')
  const signal = Float32Array.from({ length: 18000 }, (_, i) =>
    i < 3000 || i > 15000 ? 0 : .5 * Math.sin(i * .17))
  const buffer = Buffer.from(await encodeWav(signal).arrayBuffer())
  const file = { name: 'for-test.wav', mimeType: 'audio/wav', buffer }
  await page.getByLabel('导入莆田话').setInputFiles(file)
  await section.getByLabel(/同一人沿用编号/).selectOption('1')
  await section.getByRole('combobox', { name: '口音' }).selectOption('仙游')
  await section.getByLabel('年龄段').selectOption('40–59岁')
  await section.getByRole('button', { name: '保存这段补录' }).click()
  assert.deepEqual((await (await page.request.get(origin + '/local/collection')).json()).rows, [])
  await section.getByRole('checkbox').check()
  await section.getByRole('button', { name: '保存这段补录' }).click()
  await section.getByText('已存入本机补录。').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.reload()
  await open()
  await section.getByRole('button', { name: /第 1 号 · 仙游 · 40–59岁/ }).click()
  await page.waitForFunction(() => document.querySelector('main > audio').currentTime > .02)
  const link = await page.locator('main > audio').getAttribute('src')
  assert.equal((await page.request.delete(origin + link)).status(), 403)
  await section.getByRole('button', { name: '删除', exact: true }).click()
  await section.getByRole('button', { name: '确认删除' }).click()
  await section.locator('.own-take').waitFor({ state: 'detached' })
  assert.equal((await page.request.get(origin + link)).status(), 404)
})
