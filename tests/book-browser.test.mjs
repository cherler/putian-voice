import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { encodeWav } from '../lib/voice-audio.ts'

test('public book works below a project path, links to originals, keeps recordings in browser storage', async t => {
  let base = process.env.PUSHENG_TEST_URL
  if (!base) {
    const server = await preview({configFile:'vite.pages.config.ts',preview:{host:'127.0.0.1',port:0}})
    t.after(() => server.close())
    base = 'http://127.0.0.1:' + server.httpServer.address().port + '/'
  }
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const errors = [], leaks = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const req = route.request()
    const u = new URL(req.url())
    if (u.protocol === 'blob:' || (req.method() === 'GET' && u.origin === new URL(base).origin &&
        !u.pathname.includes('/local/'))) return route.continue()
    leaks.push(u.pathname)
    return route.abort()
  })
  await page.goto(new URL('book.html#dinner', base).href)
  await page.getByText('汝食暝未？', { exact: true }).waitFor()
  assert.ok(await page.locator('article a[href^="https://www.douyin.com/video/"]').count() >= 2)
  const search = page.getByLabel('查找短句')
  await search.fill('汝食暝')
  assert.equal(await page.locator('article h2').innerText(), '吃晚饭了吗？')
  await search.fill('没有对应的一整句')
  await page.getByRole('status').waitFor()
  await page.getByRole('button',{name:'两地对读'}).click()
  await search.fill('太阳')
  await page.getByText('仙游腔', {exact:true}).first().waitFor()
  await page.getByText('莆田腔', {exact:true}).first().waitFor()
  await page.locator('summary').click()
  const buffer = Buffer.from(await encodeWav(Float32Array.from({ length: 16000 }, (_,i) => .1*Math.sin(i*.123))).arrayBuffer())
  await page.getByLabel('导入补录').setInputFiles({ name:'test.wav',mimeType:'audio/wav',buffer })
  await page.getByRole('combobox',{name:'说话人'}).selectOption('1')
  await page.getByRole('combobox',{name:'口音'}).selectOption('仙游')
  await page.getByRole('button',{name:'保存补录'}).click()
  assert.equal(await page.locator('.saved').count(),0)
  for (const width of [1280,390,320]) {
    await page.setViewportSize({ width,height:880 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.getByRole('checkbox').check()
  await page.getByRole('button',{name:'保存补录'}).click()
  await page.locator('.saved').waitFor()
  await page.goto(new URL('book.html#sun', base).href)
  await page.reload()
  await page.locator('.saved audio').waitFor()
  await page.waitForFunction(() => document.querySelector('.saved audio').duration > 0)
  await page.getByRole('button',{name:'删除',exact:true}).click()
  await page.getByRole('button',{name:'确认删除'}).click()
  await page.locator('.saved').waitFor({state:'detached'})
  assert.deepEqual(leaks, [])
  assert.deepEqual(errors, [])
})
