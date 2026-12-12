import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createAccess } from './access.mjs'
import { maxWavBytes, validVoiceWav } from '../lib/pcm-wav.mjs'
import { translateDirect, VoiceProblem } from '../lib/voice-service.ts'
import { transcribeXfyun } from '../lib/xfyun-stream.ts'

class Fault extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code }
}
async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new Fault(413, '内容过长，请截取一句再试。')
  let size = 0
  const parts = []
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length
    if (size > limit) throw new Fault(413, '内容过长，请截取一句再试。')
    parts.push(part)
  }
  return Buffer.concat(parts, size)
}
const routes = new Set(['/api/voice/status', '/api/voice/unlock', '/api/voice/transcribe', '/api/voice/to-mandarin', '/api/voice/to-putian'])
const corsHeaders = ['authorization', 'content-type', 'cache-control', 'pragma']

export function createVoiceRelay({ env, usageFile, origins = ['https://cherler.github.io'],
  translate = translateDirect, transcribe = transcribeXfyun, now }) {
  const access = createAccess({ code: env.PUSHENG_UNLIMITED_CODE, limit: Number(env.PUSHENG_DAILY_LIMIT ?? 60), usageFile, now })
  const bailian = { key: env.DASHSCOPE_API_KEY || '', region: env.BAILIAN_REGION || 'cn-beijing', workspace: env.BAILIAN_WORKSPACE || '' }
  const xfyun = { app: env.XFYUN_APP_ID || '', key: env.XFYUN_API_KEY || '', secret: env.XFYUN_API_SECRET || '' }
  const available = { bailian: !!bailian.key, xfyun: Object.values(xfyun).every(Boolean) }
  const attempts = new Map(), clock = now || Date.now
  let active = 0
  return createServer({ requestTimeout: 20000, headersTimeout: 12000 }, async (req, res) => {
    const origin = req.headers.origin, route = req.url
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    res.setHeader('Vary', 'Origin')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const send = (status, value) => {
      if (!res.destroyed) res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
    }
    try {
      if (origin && !origins.includes(origin)) throw new Fault(403, '请从莆声翻译台使用中转。')
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
      if (!routes.has(route)) throw new Fault(404, '没有这个接口。')
      const method = route.endsWith('/status') ? 'GET' : 'POST'
      if (req.method === 'OPTIONS') {
        const requested = (req.headers['access-control-request-headers'] || '').toLowerCase().split(',').map(h => h.trim()).filter(Boolean)
        if (!origin || req.headers['access-control-request-method'] !== method || requested.some(h => !corsHeaders.includes(h)))
          throw new Fault(403, '此中转只接受莆声的请求格式。')
        res.writeHead(204, { 'Access-Control-Allow-Methods': method, 'Access-Control-Allow-Headers': corsHeaders.join(', '), 'Access-Control-Max-Age': '600' }).end()
        return
      }
      if (req.method !== method) throw new Fault(405, '请求方式不正确。')
      if (Object.keys(req.headers).some(k => k.startsWith('x-voice-'))) throw new Fault(400, '中转只使用服务器配置的服务商凭据。')
      const auth = req.headers.authorization
      const unlimited = !!auth && auth.startsWith('Bearer ') && access.accepts(auth.slice(7))
      if (auth !== undefined && !unlimited) throw new Fault(401, '口令授权已失效，请重新输入口令。', 'invalid_session')
      if (method === 'GET') { send(200, { ...available, ...access.status(), unlimited }); return }
      const type = (req.headers['content-type'] || '').split(';')[0].trim()
      if (route.endsWith('/unlock')) {
        if (type !== 'text/plain') throw new Fault(415, '请提交口令。')
        const phrase = (await readBody(req, 512)).toString('utf8').trim()
        const ip = req.headers['x-real-ip'] || req.socket.remoteAddress, time = clock()
        for (const [id, value] of attempts) if (value.until <= time) attempts.delete(id)
        const recent = attempts.get(ip) || { count: 0, until: time + 300000 }
        if (recent.count >= 8 || (!attempts.has(ip) && attempts.size >= 4096))
          throw new Fault(429, '口令尝试过多，请五分钟后重试。')
        const session = access.unlock(phrase)
        if (!session) {
          recent.count++; attempts.set(ip, recent)
          throw new Fault(401, '免限额口令不正确或尚未启用。')
        }
        attempts.delete(ip)
        send(200, session); return
      }
      const asr = route.endsWith('/transcribe')
      if (!(asr ? available.xfyun : available.bailian)) throw new Fault(503, (asr ? '讯飞' : '百炼') + '中转尚未配置，可使用自己的密钥。')
      if (type !== 'audio/wav' && (asr || type !== 'text/plain')) throw new Fault(415, '请提交原句或 16 kHz WAV 录音。')
      if (active >= 3) throw new Fault(429, '中转正在处理其他请求，请稍后再试。')
      active++
      try {
        const audio = type === 'audio/wav', bytes = await readBody(req, audio ? maxWavBytes : 4800)
        const input = audio ? new Blob([bytes], { type: 'audio/wav' }) : bytes.toString('utf8').trim()
        if (audio && !validVoiceWav(bytes)) throw new Fault(400, '需要 0.25 至 30 秒的单声道 16 kHz PCM WAV。')
        if (!audio && (!input || input.length > 1200)) throw new Fault(400, '请输入 1 至 1200 字的原句。')
        controller.signal.throwIfAborted()
        if (!unlimited && !access.reserve()) throw new Fault(429, '今天的公共额度已用完。可输入免限额口令、使用自己的密钥，或北京时间零点后再来。', 'daily_limit')
        if (asr) {
          let heard
          try { heard = await transcribe(input, xfyun, controller.signal) }
          catch { throw new Fault(502, '讯飞实时听写未完成，请检查中转账号的实时转写权限、额度和连接。') }
          send(200, { heard }); return
        }
        const target = route.endsWith('/to-putian') ? 'putian' : 'mandarin'
        send(200, await translate(input, target, bailian, controller.signal, fetch, 2048))
      } finally { active-- }
    } catch (error) {
      if (error instanceof Fault || error instanceof VoiceProblem) send(error.status, { error: error.message, code: error.code })
      else send(502, { error: '语音中转暂时不可用，请稍后再试。' })
    } finally { if (!req.complete) req.resume() }
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createVoiceRelay({ env: process.env, usageFile: process.env.PUSHENG_USAGE_FILE || '/var/lib/putian-voice/usage.json' })
  server.listen(Number(process.env.PORT || 7861), '127.0.0.1')
}
