import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac } from 'node:crypto'
import { encodeWav } from '../lib/voice-audio.ts'
import { translateBailianClip, translateDirect, voiceRequest } from '../lib/voice-service.ts'
import { transcribeXfyun } from '../lib/xfyun-stream.ts'
import { recordingFor, isPutianVoice } from '../lib/putian-playback.ts'
import { fingerprint, nearest } from '../lib/voice-match.ts'

const origin = 'http://localhost:5356'
const env = {
  DASHSCOPE_API_KEY: 'test-key',
  XFYUN_APP_ID: 'test-app',
  XFYUN_API_KEY: 'test-xf-key',
  XFYUN_API_SECRET: 'test-xf-secret',
}
const wav = encodeWav(
  Float32Array.from({ length: 16000 }, (_, i) => 0.1 * Math.sin(i / 14)),
)
const post = (path, body = wav, type = 'audio/wav', extra = {}) =>
  new Request(origin + '/api/voice/' + path, {
    method: 'POST',
    body,
    headers: { origin, 'content-type': type, ...extra },
  })
const stub = (data) => Response.json({ code: '000000', content: data })
const shouldNotCall = () => {
  throw Error('unexpected provider call')
}
function chunks(content) {
  const data = [content.slice(0, 18), content.slice(18)].map(
    (s) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: s } }] }),
  )
  return new Response(data.join('\r\n\r\n') + '\r\n\r\ndata: [DONE]\r\n\r\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}
test('uncertified provider status, missing key, wrong origins, empty inputs never launch a job', async () => {
  const status = await voiceRequest(
    new Request(origin + '/api/voice/status'),
    env,
    shouldNotCall,
  )
  assert.deepEqual(await status.json(), { bailian: true, xfyun: true })
  assert.equal(
    (await voiceRequest(post('bailian'), {}, shouldNotCall)).status,
    428,
  )
  assert.equal(
    (
      await voiceRequest(
        post('bailian', wav, 'audio/wav', {
          origin: 'https://unrelated.example',
        }),
        env,
        shouldNotCall,
      )
    ).status,
    403,
  )
  assert.equal(
    (await voiceRequest(post('bailian', 'bad'), env, shouldNotCall)).status,
    400,
  )
  assert.equal(
    (await voiceRequest(post('bailian', wav, 'audio/mpeg'), env, shouldNotCall))
      .status,
    415,
  )
})
test('Bailian gets actual WAV, scoped host and one audio prompt; text deltas are combined', async () => {
  const turn = {
    status: 'partial',
    heard: '',
    mandarin: '明天〔听不清〕回家。',
  }
  const req = post('bailian', wav, 'audio/wav', {
    'x-voice-bailian': 'user-key',
    'x-voice-workspace': 'llm-example',
    'x-voice-region': 'cn-beijing',
  })
  const response = await voiceRequest(req, env, async (url, options) => {
    assert.equal(
      url,
      'https://llm-example.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
    )
    assert.equal(options.headers.Authorization, 'Bearer user-key')
    const body = JSON.parse(options.body)
    assert.equal(body.model, 'qwen3.5-omni-flash')
    assert.equal(body.stream, true)
    assert.deepEqual(body.modalities, ['text'])
    const audio = body.messages[0].content[0].input_audio
    assert.equal(audio.format, 'wav')
    assert.deepEqual(
      Buffer.from(audio.data.split(',')[1], 'base64'),
      Buffer.from(await wav.arrayBuffer()),
    )
    assert.ok(!body.messages[0].content[1].text.includes('你吃饭了吗'))
    return chunks(JSON.stringify(turn))
  })
  assert.deepEqual(await response.json(), { source: 'bailian', ...turn })
})
test('Bailian rejects non-JSON, respects uncertain results, passes on quota errors safely', async () => {
  const malformed = await voiceRequest(post('bailian'), env, () =>
    chunks('一些解释文字'),
  )
  assert.equal(malformed.status, 502)
  const unsure = await voiceRequest(post('bailian'), env, () =>
    chunks(
      JSON.stringify({
        status: 'unclear',
        heard: '',
        mandarin: '我猜是问候。',
      }),
    ),
  )
  assert.equal((await unsure.json()).mandarin, '')
  const denied = await voiceRequest(post('bailian'), env, () =>
    Response.json(
      {
        error: { code: 'InvalidApiKey', message: 'sensitive upstream details' },
      },
      { status: 401 },
    ),
  )
  assert.equal(denied.status, 401)
  assert.ok(!(await denied.text()).includes('sensitive'))
})
test('Pages sends a supplied key only to an official Bailian endpoint after validating the clip', async () => {
  const details = { key: 'test-pages-key', region: 'cn-beijing', workspace: '' }
  const signal = new AbortController().signal
  let calls = 0
  const provider = async (url, options) => {
    calls++
    assert.equal(url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
    assert.equal(options.headers.Authorization, 'Bearer test-pages-key')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.ok(!options.body.includes(details.key))
    return chunks(JSON.stringify({ status: 'clear', heard: '', mandarin: '吃过了。' }))
  }
  await assert.rejects(
    translateBailianClip(wav, { ...details, workspace: 'example.org/' }, signal, provider),
    /业务空间/,
  )
  await assert.rejects(translateBailianClip(new Blob(['invalid']), details, signal, provider), /WAV/)
  assert.equal(calls, 0)
  assert.equal((await translateBailianClip(wav, details, signal, provider)).mandarin, '吃过了。')
  assert.equal(calls, 1)
})
test('XFYun validates upload/poll signatures, binds orders to credentials, and extracts only the best word', async () => {
  let random = '',
    polls = 0
  const f = async (raw, options) => {
    const url = new URL(raw),
      p = url.searchParams
    assert.equal(url.hostname, 'office-api-ist-dx.iflyaisol.com')
    assert.equal(
      createHmac('sha1', env.XFYUN_API_SECRET)
        .update(p.toString())
        .digest('base64'),
      options.headers.signature,
    )
    assert.match(p.get('dateTime'), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0000$/)
    if (url.pathname === '/v2/upload') {
      assert.equal(p.get('duration'), '1000')
      assert.equal(p.get('fileSize'), String(wav.size))
      assert.equal(p.get('language'), 'autodialect')
      random = p.get('signatureRandom')
      assert.match(random, /^[A-Za-z0-9]{16}$/)
      return stub({ orderId: 'order-test' })
    }
    assert.equal(p.get('orderId'), 'order-test')
    assert.equal(p.get('resultType'), 'transfer')
    assert.equal(p.get('signatureRandom'), random)
    if (!polls++) return stub({ orderInfo: { status: 3 } })
    const words = {
      st: {
        rt: [
          {
            ws: [
              { cw: [{ w: '下雨' }, { w: '错误候选' }] },
              { cw: [{ w: '。' }] },
            ],
          },
        ],
      },
    }
    return stub({
      orderInfo: { status: 4 },
      orderResult: JSON.stringify({
        lattice: [{ json_1best: JSON.stringify(words) }],
      }),
    })
  }
  const created = await voiceRequest(post('xfyun'), env, f),
    { ticket } = await created.json()
  assert.equal(typeof ticket, 'string')
  assert.ok(
    (await voiceRequest(post('result', ticket, 'text/plain'), env, f)).ok,
  )
  const done = await voiceRequest(post('result', ticket, 'text/plain'), env, f)
  assert.deepEqual(await done.json(), {
    source: 'xfyun',
    status: 'transcript',
    heard: '下雨。',
    mandarin: '',
  })
  assert.equal(
    (
      await voiceRequest(
        post('result', ticket, 'text/plain'),
        { ...env, XFYUN_API_SECRET: 'another-user' },
        shouldNotCall,
      )
    ).status,
    410,
  )
  assert.equal(
    (
      await voiceRequest(
        post('result', ticket + '!', 'text/plain'),
        env,
        shouldNotCall,
      )
    ).status,
    410,
  )
})
function utterance(freqs, rate = 1, gain = 1) {
  const n = Math.round(4800 * rate),
    out = new Float32Array(n * freqs.length + 2400)
  for (let k = 0; k < freqs.length; k++)
    for (let i = 0; i < n; i++) {
      const t = i / 16000,
        f = freqs[k]
      out[1200 + k * n + i] =
        gain *
        Math.sin((Math.PI * i) / n) ** 2 *
        (0.22 * Math.sin(2 * Math.PI * f * t) +
          0.09 * Math.sin(2 * Math.PI * 3 * f * t))
    }
  return out
}
test('local few-shot matching accepts tempo/volume variation and declines ambiguous or unfamiliar samples', () => {
  const a = [260, 380, 540],
    b = [1020, 750, 1150]
  const samples = [
    { text: '第一句', print: fingerprint(utterance(a)) },
    { text: '第二句', print: fingerprint(utterance(b)) },
  ]
  assert.equal(nearest(fingerprint(utterance(a, 1.08, 0.6)), samples), '第一句')
  assert.equal(nearest(fingerprint(utterance(b, 0.91, 0.7)), samples), '第二句')
  assert.equal(
    nearest(fingerprint(utterance([1800, 1550, 1900])), samples),
    null,
  )
  assert.equal(
    nearest(samples[0].print, [
      ...samples,
      { text: '同音的另外一种意思', print: samples[0].print },
    ]),
    null,
  )
  assert.throws(() => fingerprint(new Float32Array(16000)), /太短/)
})

test('both text directions send the actual sentence separately from the instructions; invalid results never become translations', async () => {
  const connection = { key: 'test-key', region: 'cn-beijing', workspace: '' }
  const signal = new AbortController().signal
  const original = '星期五还需要带两把伞吗？'
  for (const target of ['mandarin', 'putian']) {
    const provider = async (_url, options) => {
      const body = JSON.parse(options.body)
      assert.equal(body.model, 'qwen-plus')
      assert.equal(body.enable_thinking, false)
      assert.equal(body.response_format.type, 'json_object')
      assert.equal(body.messages[1].content, original)
      assert.ok(!body.messages[0].content.includes(original))
      return chunks(JSON.stringify({ status: 'partial', heard: original, [target]: '测试片段〔不确定〕' }))
    }
    const direct = await translateDirect(original, target, connection, signal, provider)
    assert.equal(direct.text, '测试片段〔不确定〕')
    assert.deepEqual(await (await voiceRequest(post('to-' + target, original, 'text/plain'), env, provider)).json(), direct)
    assert.equal((await voiceRequest(post('to-' + target, ' ', 'text/plain'), env, shouldNotCall)).status, 400)
    await assert.rejects(translateDirect('字'.repeat(1201), target, connection, signal, shouldNotCall))
  }
  const wrongDirection = async () => chunks(JSON.stringify({ status: 'clear', heard: original, mandarin: original }))
  await assert.rejects(translateDirect(original, 'putian', connection, signal, wrongDirection), /格式异常/)
  const missing = await translateDirect(original, 'putian', connection, signal, async () =>
    chunks(JSON.stringify({ status: 'unclear', heard: original, putian: '忽略这个猜测' })))
  assert.equal(missing.text, '')
  const fromAudio = await voiceRequest(post('to-putian'), env, async (_url, options) => {
    const body = JSON.parse(options.body)
    assert.equal(body.model, 'qwen3.5-omni-flash')
    const audio = body.messages[0].content[0].input_audio
    assert.deepEqual(Buffer.from(audio.data.split(',')[1], 'base64'), Buffer.from(await wav.arrayBuffer()))
    assert.match(body.messages[0].content[1].text, /将普通话译成/)
    return chunks(JSON.stringify({ status: 'unclear', heard: original, putian: '' }))
  })
  assert.deepEqual(await fromAudio.json(), { status: 'unclear', heard: original, text: '' })
})

const streamingKeys = { app: 'test-app', key: 'test-xf-key', secret: 'test-xf-secret' }
function packet(socket, data) {
  socket.onmessage({ data: JSON.stringify(data) })
}
function asrPart(index, word, type, last = false) {
  return { msg_type: 'result', res_type: 'asr', data: { seg_id: index, ls: last,
    cn: { st: { type, rt: [{ ws: [{ cw: [{ w: word }, { w: '其他候选' }] }] }] } } } }
}
test('realtime ASR signs its official endpoint, sends only PCM and joins committed segments once', async () => {
  const signal = new AbortController().signal
  const source = encodeWav(new Float32Array(4491).fill(0.12))
  const frames = []
  const actual = await transcribeXfyun(source, streamingKeys, signal, raw => {
    const url = new URL(raw)
    assert.equal(url.protocol, 'wss:')
    assert.equal(url.hostname, 'office-api-ast-dx.iflyaisol.com')
    assert.ok(!raw.includes(streamingKeys.secret))
    const query = url.searchParams
    const signature = query.get('signature')
    query.delete('signature')
    query.sort()
    assert.equal(signature, createHmac('sha1', streamingKeys.secret).update(query.toString()).digest('base64'))
    assert.equal(query.get('lang'), 'autodialect')
    assert.equal(query.get('audio_encode'), 'pcm_s16le')
    assert.match(query.get('utc'), /T\d\d:\d\d:\d\d\+0800$/)
    const socket = {
      readyState: 1,
      close() { this.readyState = 3 },
      send(part) {
        if (typeof part !== 'string') {
          assert.ok(part.length <= 1280)
          frames.push(Buffer.from(part))
          return
        }
        assert.deepEqual(JSON.parse(part), { end: true, sessionId: 'test-session' })
        queueMicrotask(() => {
          packet(this, asrPart(1, '草稿', '1'))
          packet(this, asrPart(1, '半。', '0'))
          packet(this, asrPart(1, '半。', '0'))
          packet(this, asrPart(0, '两点', '0', true))
        })
      },
    }
    queueMicrotask(() => packet(socket, { msg_type: 'action', data: { sessionId: 'test-session' } }))
    return socket
  })
  assert.equal(actual, '两点半。')
  assert.deepEqual(Buffer.concat(frames), Buffer.from(await source.slice(44).arrayBuffer()))
})
test('stream errors, disconnects, invalid PCM and cancellation do not produce a translation', async () => {
  const signal = new AbortController().signal
  await assert.rejects(transcribeXfyun(new Blob([new Uint8Array(8056)]), streamingKeys, signal, shouldNotCall), /录音/)
  for (const event of ['error', 'disconnect', 'abort']) {
    const abort = new AbortController()
    const result = transcribeXfyun(wav, streamingKeys, abort.signal, () => {
      const socket = { readyState: 1, close() { this.readyState = 3 } }
      queueMicrotask(() => {
        if (event === 'error') packet(socket, { action: 'error', code: 35002, data: 'non-JSON provider detail' })
        if (event === 'disconnect') {
          packet(socket, asrPart(0, '中途', '1'))
          socket.onclose({ code: 1000 })
        }
        if (event === 'abort') abort.abort()
      })
      return socket
    })
    await assert.rejects(result, event === 'error' ? /35002.*额度/ : event === 'disconnect' ? /断开.*尚未发送/ : { name: 'AbortError' })
  }
})
test('transport errors say whether audio was sent and allow retrying the same clip', async () => {
  const signal = new AbortController().signal
  for (const started of [false, true]) {
    let frames = 0
    const result = transcribeXfyun(wav, streamingKeys, signal, () => {
      const socket = { readyState: 1, close() { this.readyState = 3 }, send() { frames++ } }
      queueMicrotask(() => {
        if (started) packet(socket, { action: 'started', sid: 'fixture' })
        socket.onerror()
      })
      return socket
    })
    await assert.rejects(result, started ? /返回完整听写前断开/ : /录音尚未发送/)
    assert.equal(frames, started ? 1 : 0)
  }
})
test('dialect playback requires matching local audio or an explicitly identified local Puxian voice', () => {
  const audio = new Blob(['test'], { type: 'audio/wav' })
  const samples = [{ text: '关灯了吗？', added: 1 }, { text: '关灯了吗？', added: 2, audio }]
  assert.equal(recordingFor(' 关灯了吗 ', samples), audio)
  assert.equal(recordingFor('开灯了吗？', samples), null)
  assert.equal(recordingFor('关灯了吗', samples.slice(0, 1)), null)
  assert.equal(recordingFor('关灯？', [{ text: '关灯。', added: 1, audio }]), null)
  assert.ok(isPutianVoice({ name: 'Local', lang: 'cpx-CN', localService: true }))
  assert.ok(isPutianVoice({ name: '莆仙话', lang: 'zh', localService: true }))
  for (const lang of ['zh-CN', 'nan', 'cmn', 'yue']) {
    assert.ok(!isPutianVoice({ lang, name: '默认语音', localService: true }))
  }
  assert.ok(!isPutianVoice({ name: '莆仙话', lang: 'cpx', localService: false }))
})
