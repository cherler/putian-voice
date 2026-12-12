import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createProjectRelay } from '../relay/projects/server.mjs'
import { projects } from '../relay/projects/catalog.mjs'

test('五站隔离、北京时间重置、重启持久化与口令豁免', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'five-sites-'))
  let time = Date.parse('2026-12-11T15:59:00Z'), calls = 0, server, root
  async function start() {
    server = createProjectRelay({ stateDirectory: dir, now: () => time, limit: 1,
      env: { DASHSCOPE_API_KEY: 'test-key', PUSHENG_UNLIMITED_CODE: 'test-pass' },
      ask: async (_target, project, input) => { calls++; return project.name + ' ' + input.title } })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    root = 'http://127.0.0.1:' + server.address().port + '/api/llm/'
  }
  const stop = () => new Promise(resolve => server.close(resolve))
  t.after(async () => { await stop(); await rm(dir, { recursive: true, force: true }) })
  await start()
  const request = (site, action, body, token) => fetch(root + site + '/' + action, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const form = { title: '当前主题', material: '一份资料', question: '怎么理解？' }
  for (const id of Object.keys(projects)) {
    assert.equal((await (await request(id, 'status')).json()).remaining, 1)
    assert.match(await (await request(id, 'panel')).text(), /你的问题/)
  }
  assert.equal((await request('other', 'status')).status, 404)
  assert.equal((await request('cs', 'ask', { ...form, model: 'untrusted' })).status, 400)
  assert.equal((await request('cs', 'ask', { ...form, material: 'a'.repeat(6001) })).status, 400)
  const requests = await Promise.all([request('cs', 'ask', form), request('cs', 'ask', form)])
  assert.deepEqual(requests.map(r => r.status).sort(), [200, 429])
  assert.equal(calls, 1)
  await stop(); await start()
  assert.equal((await (await request('cs', 'status')).json()).remaining, 0)
  for (const id of Object.keys(projects).filter(id => id !== 'cs')) assert.equal((await (await request(id, 'status')).json()).remaining, 1)
  const pass = await (await request('atlas', 'unlock', 'test-pass')).json()
  for (const id of Object.keys(projects)) {
    const reply = await (await request(id, 'ask', form, pass.token)).json()
    assert.equal(reply.answer, projects[id].name + ' 当前主题')
    assert.equal(reply.unlimited, true); assert.equal(reply.remaining, id === 'cs' ? 0 : 1)
  }
  assert.equal((await request('cs', 'ask', form, 'expired')).status, 401)
  time += 60001
  assert.equal((await (await request('cs', 'status')).json()).remaining, 1)
  for (let i = 0; i < 8; i++) assert.equal((await request('cs', 'unlock', 'incorrect')).status, 401)
  assert.equal((await request('atlas', 'unlock', 'incorrect')).status, 429)
})
