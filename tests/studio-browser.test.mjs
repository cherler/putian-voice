import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { encodeWav } from '../lib/voice-audio.ts'

let browser, server, base
before(async () => {
  base = process.env.PUSHENG_TEST_URL
  if (!base) {
    server = await preview({ configFile: 'vite.pages.config.ts', preview: { host: '127.0.0.1', port: 0 } })
    base = 'http://127.0.0.1:' + server.httpServer.address().port + '/'
  }
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
})
after(async () => {
  await browser?.close()
  if (server) await server.close()
})

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })
const wav = encodeWav(Float32Array.from({ length: 19200 }, (_, i) =>
  0.32 * Math.sin(Math.PI * i / 19200) ** 2 * Math.sin(i * (0.09 + 0.000002 * i))))
const fixture = { name: 'test.wav', mimeType: 'audio/wav', buffer: Buffer.from(await wav.arrayBuffer()) }
const cloudURL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
async function desk(t, init, relay) {
  const ctx = await browser.newContext({ permissions: ['microphone'], serviceWorkers: 'block' })
  t.after(() => ctx.close())
  if (init) await ctx.addInitScript(init)
  const calls = { recognitions: 0, text: [], audio: 0 }
  const appOrigin = new URL(base).origin
  await ctx.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url())
    if (relay && url.origin === 'https://api.xiamimate.com') {
      const headers = { 'access-control-allow-origin': appOrigin, 'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': 'authorization,content-type,cache-control,pragma' }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const response = relay(url.pathname, req)
      return route.fulfill({ status: response.status || 200, headers, json: response.body })
    }
    if (url.protocol === 'blob:' || (url.origin === appOrigin && req.method() === 'GET')) return route.continue()
    if (url.href !== cloudURL) return route.abort()
    const headers = {
      'access-control-allow-origin': appOrigin, 'access-control-allow-methods': 'POST',
      'access-control-allow-headers': 'authorization,content-type,cache-control,pragma',
    }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const data = req.postDataJSON()
    let reply
    if (data.model === 'qwen-plus') {
      const input = data.messages[1].content
      calls.text.push(input)
      reply = { status: 'clear', heard: input, putian: '反向测试译文', mandarin: '正向测试译文' }
    } else {
      calls.audio++
      reply = { status: 'clear', heard: '音频测试原话', putian: '反向音频译文', mandarin: '正向音频译文' }
    }
    const event = JSON.stringify({ choices: [{ delta: { content: JSON.stringify(reply) } }] })
    await route.fulfill({ headers: { ...headers, 'content-type': 'text/event-stream' }, body: 'data: ' + event + '\n\ndata: [DONE]\n\n' })
  })
  await ctx.routeWebSocket('**/*', socket => {
    assert.equal(new URL(socket.url()).hostname, 'office-api-ast-dx.iflyaisol.com')
    calls.recognitions++
    socket.send(JSON.stringify({ msg_type: 'action', data: { sessionId: 'fixture' } }))
    socket.onMessage(piece => {
      if (typeof piece !== 'string') return
      socket.send(JSON.stringify({ msg_type: 'result', res_type: 'asr', data: {
        seg_id: 0, ls: true, cn: { st: { type: '0', rt: [{ ws: [{ cw: [{ w: '未经校正的原文' }] }] }] } },
      } }))
    })
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(20000)
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  const forward = page.getByRole('region', { name: '莆田话译普通话', exact: true })
  const reverse = page.getByRole('region', { name: '普通话译莆田话', exact: true })
  await Promise.all([forward.waitFor(), reverse.waitFor()])
  assert.match(await page.locator('#page-title').innerText(), /互译实验/)
  assert.match(await page.locator('.mast-copy p').innerText(), /核对.*仅供参考/)
  await forward.getByText('普通话参考译文', { exact: true }).waitFor()
  await reverse.getByText('莆田话参考译文', { exact: true }).waitFor()
  return { ctx, page, calls, forward, reverse }
}

test('ECS guest quota, shared pass, per-provider direct credentials and ASR retries stay independent', async t => {
  let remaining = 1, audio = 0, lockedCalls = 0
  const uploads = []
  const relay = (path, req) => {
    const h = req.headers(), unlimited = h.authorization === 'Bearer fixture-session'
    assert.ok(!Object.keys(h).some(k => k.startsWith('x-voice-')))
    if (path.endsWith('/status')) return { body:{ bailian:true,xfyun:true,unlimited,passEnabled:true,dailyLimit:1,remaining } }
    if (path.endsWith('/unlock')) {
      assert.equal(req.postData(), 'fixture-pass');return {body:{token:'fixture-session'}}
    }
    uploads.push(path)
    if (!unlimited && remaining <= 0) {lockedCalls++;return {status:429,body:{error:'今天的公共额度已用完。',code:'daily_limit'}}}
    if (!unlimited) remaining--
    if (path.endsWith('/transcribe')) {audio++;return {body:{heard:'中转听写'}}}
    return {body:{status:'clear', text:'中转译文',heard:''}}
  }
  const { page,forward,reverse,calls } = await desk(t, undefined, relay)
  await forward.getByText('讯飞开放平台 · 北京中转').waitFor()
  await field(forward,'上传音频文件').setInputFiles(fixture)
  await button(forward,'识别并译成普通话').click()
  await forward.getByText('今天的公共额度已用完。').waitFor()
  await forward.getByText('中转听写',{exact:true}).waitFor()
  assert.equal(audio,1);assert.equal(lockedCalls,1)
  await button(page,'接入设置').click()
  const modal=page.getByRole('dialog')
  await field(modal,'免限额口令（可选）').fill('fixture-pass');await button(modal,'验证口令').click()
  await modal.getByText(/已凭口令免限额/).waitFor();await button(modal,'使用服务器中转').click()
  await button(forward,'翻译听写原文').click()
  await forward.getByText('中转译文',{exact:true}).waitFor();assert.equal(audio,1)
  await field(reverse,'输入文字，或在下方录音').fill('早上好');await button(reverse,'译成莆田话').click()
  await reverse.getByText('中转译文',{exact:true}).waitFor()
  await page.reload({waitUntil:'domcontentloaded'})
  await button(page,'接入设置').click();await modal.getByText(/已凭口令免限额/).waitFor()
  await button(modal,'阿里云百炼').click();await button(modal,'个人密钥').click()
  await field(modal,'API Key').fill('my-browser-key');await button(modal,'本次使用').click()
  await field(reverse,'输入文字，或在下方录音').fill('换一条路线');await button(reverse,'译成莆田话').click()
  await reverse.getByText('反向测试译文',{exact:true}).waitFor()
  assert.equal(calls.text.at(-1),'换一条路线')
  assert.deepEqual(uploads,['/api/voice/transcribe','/api/voice/to-mandarin','/api/voice/to-mandarin','/api/voice/to-putian'])
})

test('both directions share a single configuration, retain each draft and reuse corrected ASR', async t => {
  const { page, calls, forward, reverse } = await desk(t)
  const dialog = page.getByRole('dialog')
  const draft = field(reverse, '输入文字，或在下方录音')
  await draft.fill('车站怎么走？')
  await button(reverse, '接入百炼').click()
  await field(dialog, 'API Key').fill('test-bailian-key')
  await button(dialog, '本次使用').click()
  await field(forward, '上传音频文件').setInputFiles(fixture)
  await button(forward, '翻译这段录音').click()
  await forward.getByText('正向音频译文', { exact: true }).waitFor()
  await button(reverse, '译成莆田话').click()
  await reverse.getByText('反向测试译文', { exact: true }).waitFor()
  await button(forward, '讯飞识别').click()
  await button(forward, '接入讯飞').click()
  await field(dialog, 'APPID').evaluate(input => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'APPID\ntest-app\nAPISecret：test-secret\nAPI Key: test-key')
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  assert.equal(await field(dialog, 'APIKey').inputValue(), 'test-key')
  assert.equal(await field(dialog, 'APISecret').inputValue(), 'test-secret')
  await button(dialog, '本次使用').click()
  await button(forward, '识别并译成普通话').click()
  await forward.getByText('未经校正的原文', { exact: true }).waitFor()
  await button(forward, '校正听写').click()
  await field(forward, '用于翻译的听写文字').fill('人工校正的原话')
  await button(forward, '用校正文字翻译').click()
  await forward.getByText('已校正的文字 · 人工校正的原话', { exact: true }).waitFor()
  await forward.getByText('正向测试译文', { exact: true }).waitFor()
  assert.equal(calls.recognitions, 1)
  assert.deepEqual(calls.text, ['车站怎么走？', '未经校正的原文', '人工校正的原话'])
  assert.equal(await draft.inputValue(), '车站怎么走？')
  await reverse.getByText('反向测试译文', { exact: true }).waitFor()
  await field(reverse, '上传音频文件').setInputFiles(fixture)
  await button(reverse, '回听原声').waitFor()
  await button(reverse, '译成莆田话').click()
  await reverse.getByText('反向音频译文', { exact: true }).waitFor()
  assert.equal(calls.audio, 2)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button(forward, '接入讯飞').click()
  assert.equal(await field(dialog, 'APISecret').inputValue(), '')
  await button(dialog, '阿里云百炼').click()
  assert.equal(await field(dialog, 'API Key').inputValue(), '')
})

test('a remembered provider survives reopening, can be forgotten, and stays separate from session credentials', async t => {
  const { ctx, page, forward, reverse } = await desk(t)
  const dialog = page.getByRole('dialog')
  await button(forward, '接入讯飞').click()
  for (const [name, value] of [['APPID','test-app'], ['APIKey','test-key'], ['APISecret','test-secret']])
    await field(dialog, name).fill(value)
  await field(dialog, '在这台设备记住讯飞凭据').check()
  await button(dialog, '保存到此设备').click()
  await button(reverse, '接入百炼').click()
  await field(dialog, 'API Key').fill('test-bailian-key')
  await button(dialog, '本次使用').click()
  await dialog.waitFor({ state: 'detached' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button(page, '接入设置').click()
  assert.equal(await field(dialog, 'APISecret').inputValue(), 'test-secret')
  assert.equal(await field(dialog, 'APISecret').getAttribute('type'), 'password')
  assert.equal(await field(dialog, '在这台设备记住讯飞凭据').isChecked(), true)
  await button(dialog, '阿里云百炼').click()
  assert.equal(await field(dialog, 'API Key').inputValue(), '')
  await field(dialog, 'API Key').fill('test-kept-key')
  await field(dialog, '在这台设备记住百炼凭据').check()
  await button(dialog, '保存到此设备').click()
  await dialog.waitFor({ state: 'detached' })
  const second = await ctx.newPage()
  await second.goto(base, { waitUntil: 'domcontentloaded' })
  await button(second, '接入设置').click()
  const secondDialog = second.getByRole('dialog')
  assert.equal(await field(secondDialog, 'APPID').inputValue(), 'test-app')
  await button(secondDialog, '关闭设置').click()
  const stored = await second.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('pusheng-device-credentials')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('services', 'readwrite'), store = tx.objectStore('services')
      const read = store.get('xfyun')
      let flags
      read.onsuccess = () => {
        const record = read.result
        flags = { extractable: record.key.extractable, algorithm: record.key.algorithm.name,
          hasPlaintext: new TextDecoder().decode(record.ciphertext).includes('test-secret') }
        // Simulate one damaged encrypted record. The other service must still load.
        new Uint8Array(record.ciphertext)[0] ^= 1
        store.put(record)
      }
      tx.oncomplete = () => { db.close(); resolve(flags) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  assert.deepEqual(stored, { extractable: false, algorithm: 'AES-GCM', hasPlaintext: false })
  await second.reload({ waitUntil: 'domcontentloaded' })
  await second.getByText(/未能读取已保存的讯飞凭据/).waitFor()
  await button(second, '接入设置').click()
  await button(secondDialog, '移除讯飞凭据').click()
  await button(second, '接入设置').click()
  assert.equal(await field(secondDialog, 'APISecret').inputValue(), '')
  await button(secondDialog, '阿里云百炼').click()
  assert.equal(await field(secondDialog, 'API Key').inputValue(), 'test-kept-key')
  await field(secondDialog, '在这台设备记住百炼凭据').uncheck()
  await button(secondDialog, '本次使用').click()
  await secondDialog.waitFor({ state: 'detached' })
  await second.reload({ waitUntil: 'domcontentloaded' })
  await button(second, '接入设置').click()
  assert.equal(await field(secondDialog, 'APPID').inputValue(), '')
  await button(secondDialog, '阿里云百炼').click()
  assert.equal(await field(secondDialog, 'API Key').inputValue(), '')
  await button(page, '接入设置').click()
  assert.equal(await field(dialog, 'APPID').inputValue(), '')
})

test('when device storage refuses a credential the same fields still work for this visit', async t => {
  const { page, reverse } = await desk(t, () => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'services') throw new DOMException('Storage full', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  const dialog = page.getByRole('dialog')
  await button(reverse, '接入百炼').click()
  await field(dialog, 'API Key').fill('test-visit-key')
  const remember = field(dialog, '在这台设备记住百炼凭据')
  await remember.check()
  await button(dialog, '保存到此设备').click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await field(dialog, 'API Key').inputValue(), 'test-visit-key')
  await remember.uncheck()
  await button(dialog, '本次使用').click()
  await field(reverse, '输入文字，或在下方录音').fill('今天星期几？')
  await button(reverse, '译成莆田话').click()
  await reverse.getByText('反向测试译文', { exact: true }).waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button(reverse, '接入百炼').click()
  assert.equal(await field(dialog, 'API Key').inputValue(), '')
})

test('a confirmed local phrase works in both panels without a cloud call; the microphone has one owner', async t => {
  const { page, calls, forward, reverse } = await desk(t)
  await button(forward, '本机常用句').click()
  await field(forward, '上传音频文件').setInputFiles(fixture)
  await field(forward, '这句的普通话意思').fill('测试用短句')
  await field(forward, '在本机保留莆田话原声，供反向播放').check()
  await button(forward, '存入常用句').click()
  await page.locator('.phrasebook li strong').waitFor()
  await button(forward, '讯飞识别').click()
  await field(forward, '上传音频文件').setInputFiles(fixture)
  await forward.getByText('本机常用句匹配', { exact: true }).waitFor()
  await forward.getByText('测试用短句', { exact: true }).waitFor()
  await field(reverse, '输入文字，或在下方录音').fill('测试用短句')
  const player = field(reverse, '播放莆田话原声')
  await player.waitFor()
  const duration = await player.evaluate(async audio => { await audio.play(); audio.pause(); return audio.duration })
  assert.ok(duration > 1)
  await button(forward, '重新录音').click()
  await button(forward, '结束录音').waitFor()
  assert.equal(await button(reverse, '开始录音').isDisabled(), true)
  await button(forward, '结束录音').click()
  await button(reverse, '开始录音').click()
  await button(reverse, '结束录音').click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 820 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }
  assert.deepEqual(calls, { recognitions: 0, text: [], audio: 0 })
})
