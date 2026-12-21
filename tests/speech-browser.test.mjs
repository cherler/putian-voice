import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { preferred } from '../lib/interpret.ts'
import { chromium } from 'playwright'
import { encodeWav } from '../lib/voice-audio.ts'

const base = process.env.PUSHENG_SPEECH_URL
const local = { skip: base ? false : 'Requires the local H3 pilot' }
test('one microphone tap in either direction ends on a pause and speaks the other language', local, async t => {
  assert.equal(new URL(base).hostname, '127.0.0.1')
  const folder = mkdtempSync(join(tmpdir(), 'pusheng-voice-'))
  t.after(() => rmSync(folder, { recursive:true, force:true }))
  const { phrases } = await (await fetch(base + '/local/phrases')).json()
  const row = phrases.find(p => p.key === 'dinner')
  const path = join(folder, 'input.wav')
  for (const [side, url] of [['莆田话', '/local/audio/' + row.variants[0].clip], ['普通话', '/local/mandarin/dinner']]) {
    const input = Buffer.from(await (await fetch(base + url)).arrayBuffer())
    execFileSync('ffmpeg', ['-nostdin','-v','error','-i','pipe:0','-af','adelay=400:all=1,apad=pad_dur=10',
      '-ac','1','-ar','48000','-y',path], { input })
    const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture=' + path + '%noloop'] })
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(6800)
      await page.goto(base)
      await page.getByText('原声已就绪',{exact:true}).waitFor()
      await page.getByRole('button',{name:'说' + side,exact:true}).click()
      await page.waitForFunction(forward => {
        const a = document.querySelector('main > audio')
        return a.currentTime > .03 && (forward ? a.src.endsWith('/local/mandarin/dinner')
          : a.src.startsWith('blob:') && document.querySelector('textarea').value.includes('晚饭'))
      },side === '莆田话')
    } finally { await browser.close() }
  }
})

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
  await r.locator('.other-takes summary').click()
  await r.getByText('汝食暝未？', { exact: true }).waitFor()
  assert.equal(await r.locator('.take').count(), 2)
  await r.locator('.take-play').last().click()
  await page.waitForFunction(() => document.querySelector('main > audio').currentTime > .02)
  const { phrases } = await (await page.request.get(base + '/local/phrases')).json()
  for (const phrase of phrases) {
    await input.fill(phrase.mandarin)
    const first = preferred(phrase.variants)
    assert.equal(await r.locator('.take b').first().innerText(), first.dialect || '莆田话原声')
  }
  await page.locator('.book-toggle button').click()
  await page.getByRole('button', { name: '两地对读' }).click()
  await page.getByRole('button', { name: /^太阳/ }).click()
  await r.locator('.other-takes summary').click()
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
  await r.getByText(/还没有对应/).waitFor()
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
  await page.locator('.book-toggle button').click()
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
  for (const path of ['/local/teaching.pusheng','/local/mandarin/dinner']) {
    assert.equal((await get(path, { Origin: 'https://example.org' })).status, 403)
  }
  for (const path of ['/local/mandarin/unknown','/local/audio/missing', '/work/speech/sources.json', '/config.json', '/assets/sources.json',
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

test('a loaded local page can play the fourth 爸爸 take with the server disconnected', local, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(base)
  await page.getByText('原声已就绪', {exact:true}).waitFor()
  await page.context().setOffline(true)
  await page.getByLabel('普通话短句').fill('爸爸')
  await page.locator('.other-takes summary').click()
  await page.getByRole('button', {name:/听爸爸的第4段原声/}).click()
  await page.waitForFunction(() => document.querySelector('main > audio').currentTime > .02)
  assert.equal(await page.locator('main > audio').evaluate(el => el.duration), 1.25)
})

test('both directions automatically speak the translation without a lookup or play click', local, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  await page.addInitScript(() => {
    const makeUrl = URL.createObjectURL.bind(URL)
    const sounds = new Map()
    URL.createObjectURL = blob => {
      const url = makeUrl(blob)
      sounds.set(url, blob)
      return url
    }
    window.playedBytes = async url => Array.from(new Uint8Array(await sounds.get(url).arrayBuffer()))
  })
  await page.goto(base)
  await page.getByText('原声已就绪', {exact:true}).waitFor()
  const player = page.locator('main > audio')
  const playCount = () => player.evaluate(a => a.played.length ? a.played.end(0) : 0)
  const { phrases } = await (await page.request.get(base + '/local/phrases')).json()
  const dinner = phrases.find(x => x.key === 'dinner')
  const dialect = await (await page.request.get(base + '/local/audio/' + dinner.variants[0].clip)).body()
  const file = { name:'sample.wav', mimeType:'audio/wav',buffer:dialect }
  const forward = page.getByRole('region', {name:'莆田话译普通话'})
  const reverse = page.getByRole('region', {name:'普通话译莆田话'})
  await forward.locator('input[type=file]').setInputFiles(file)
  await forward.getByText('吃晚饭了吗？', {exact:true}).waitFor()
  await page.waitForFunction(() => {
    const a = document.querySelector('main > audio')
    return a.src.endsWith('/local/mandarin/dinner') && a.currentTime > .03
  })
  assert.ok(await playCount() > 0)
  const standard = await (await page.request.get(base + '/local/mandarin/dinner')).body()
  assert.notDeepEqual(standard, dialect)
  await reverse.locator('input[type=file]').setInputFiles({...file,buffer:standard})
  await page.waitForFunction(() => {
    const a = document.querySelector('main > audio')
    return a.src.startsWith('blob:') && a.currentTime > .03
  })
  const played = await player.evaluate(a => window.playedBytes(a.src))
  assert.deepEqual(Buffer.from(played),dialect)
  assert.equal(await page.locator('a[href*="douyin.com"]').count(),0)
  await page.route('**/local/putian', route => route.fulfill({json:{state:'hint',clips:[dinner.variants[0].clip]}}))
  await forward.locator('input[type=file]').setInputFiles(file)
  await forward.getByText(/没听准/).waitFor()
  assert.equal(await player.evaluate(a => a.paused),true)
  await page.route('**/local/mandarin', route => route.fulfill({json:{text:'今天我还没吃晚饭'}}))
  await reverse.locator('input[type=file]').setInputFiles({...file,buffer:standard})
  await reverse.getByText(/还没有/).waitFor()
  assert.equal(await player.evaluate(a => a.paused),true)
})
