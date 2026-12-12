import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createVoiceRelay } from '../relay/server.mjs'
import { createAccess } from '../relay/access.mjs'
import { encodeWav } from '../lib/voice-audio.ts'

const code = 'unit-test-unlimited', origin = 'https://cherler.github.io'
const env = { PUSHENG_DAILY_LIMIT: '1', PUSHENG_UNLIMITED_CODE: code, DASHSCOPE_API_KEY: 'test-qwen',
  XFYUN_APP_ID: 'test-app', XFYUN_API_KEY: 'test-key', XFYUN_API_SECRET: 'test-secret' }
async function ledger(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pusheng-test-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  return path.join(root, 'usage.json')
}
test('free ledger survives a restart, resets at Beijing midnight and rotates or expires signed sessions', async t => {
  const usageFile = await ledger(t)
  let time = Date.parse('2026-12-12T23:58:00+08:00')
  const settings = { code, limit: 1, usageFile, now: () => time }
  const access = createAccess(settings)
  assert.equal(access.unlock('wrong'), null)
  const { token, expiresAt } = access.unlock(code)
  assert.equal(access.accepts(token), true)
  assert.ok(access.reserve()); assert.equal(access.reserve(), false)
  const restarted = createAccess(settings)
  assert.equal(restarted.status().remaining, 0); assert.ok(restarted.accepts(token))
  assert.equal(createAccess({ ...settings, code: 'rotated' }).accepts(token), false)
  assert.equal(access.accepts(token.slice(0,-2)), false)
  time += 120000; assert.equal(restarted.status().remaining, 1)
  time = expiresAt; assert.equal(access.accepts(token), false)
  assert.deepEqual(Object.keys(JSON.parse(await readFile(usageFile))), ['day','used'])
})
test('public and privileged traffic use server credentials, with validated inputs and one shared call budget', async t => {
  const usageFile = await ledger(t), calls = []
  const app = createVoiceRelay({ env, usageFile,
    translate: async (input, target, keys, signal, upstream, maxTokens) => {
      assert.equal(keys.key, env.DASHSCOPE_API_KEY); assert.equal(maxTokens, 2048)
      calls.push([target, typeof input]); return { status: 'clear', heard: '听写', text: '译文' }
    },
    transcribe: async (blob, keys) => { assert.ok(blob instanceof Blob); assert.equal(keys.secret, env.XFYUN_API_SECRET); calls.push('asr'); return '测试原声' },
  })
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve))
  t.after(() => new Promise(resolve => app.close(resolve)))
  const base = 'http://127.0.0.1:' + app.address().port + '/api/voice/'
  const post = (route, body, headers = {}) => fetch(base + route, {
    method:'POST', headers: { origin, 'content-type': body instanceof Blob ? 'audio/wav' : 'text/plain', ...headers }, body,
  })
  const initial = await fetch(base+'status',{headers:{origin}})
  assert.equal(initial.headers.get('access-control-allow-origin'),origin)
  assert.deepEqual(await initial.json(), {bailian:true,xfyun:true,dailyLimit:1,remaining:1,passEnabled:true,unlimited:false})
  assert.equal((await fetch(base+'transcribe',{method:'OPTIONS',headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'authorization,content-type'}})).status,204)
  assert.equal((await post('to-mandarin','x',{origin:'https://other.example'})).status,403)
  assert.equal((await post('to-mandarin','x',{'x-voice-bailian':'not-forwarded'})).status,400)
  assert.equal((await post('to-mandarin','x',{'authorization':'Bearer invalid'})).status,401)
  assert.equal((await post('to-putian',' ')).status,400)
  assert.equal((await post('to-mandarin','x'.repeat(5000))).status,413)
  assert.equal((await post('transcribe',new Blob(['bad']))).status,400)
  const wav = encodeWav(new Float32Array(9000))
  assert.equal((await post('unlock','wrong')).status,401)
  const competing = await Promise.all([post('to-putian','早上好'),post('to-mandarin',wav)])
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,429]);assert.equal(calls.length,1)
  assert.equal((await post('transcribe',wav)).status,429)
  const {token} = await (await post('unlock',code)).json(), headers={Authorization:'Bearer '+token}
  assert.ok(token); assert.ok(!token.includes(code))
  assert.deepEqual(await (await post('transcribe',wav,headers)).json(),{heard:'测试原声'})
  assert.equal((await post('to-mandarin','测试原声',headers)).status,200)
  assert.equal((await post('to-putian',wav,headers)).status,200)
  const privileged = await (await fetch(base+'status',{headers})).json()
  assert.equal(privileged.unlimited,true);assert.equal(privileged.remaining,0)
  assert.equal(calls.length,4)
  assert.equal((await post('to-putian','普通访客')).status,429)
})
