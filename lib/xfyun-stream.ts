import { maxWavBytes, validVoiceWav } from './pcm-wav.mjs'

type Keys = { app: string; key: string; secret: string }
const endpoint = 'wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1'
const frameBytes = 1280

async function signedUrl(keys: Keys) {
  if (![keys.app, keys.key, keys.secret].every(k => /^[\x21-\x7e]{1,300}$/.test(k)))
    throw Error('请填写讯飞实时语音转写大模型的 APPID、APIKey 和 APISecret。')
  const beijing = new Date(Date.now() + 8 * 3600000)
  const query = new URLSearchParams({
    appId: keys.app, accessKeyId: keys.key, lang: 'autodialect',
    audio_encode: 'pcm_s16le', samplerate: '16000',
    utc: beijing.toISOString().slice(0, 19) + '+0800',
    uuid: crypto.randomUUID().replaceAll('-', ''),
  })
  query.sort()
  const enc = new TextEncoder()
  const signing = await crypto.subtle.importKey('raw', enc.encode(keys.secret),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const escape = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, c =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase())
  const canonical = Array.from(query, ([k, v]) => escape(k) + '=' + escape(v)).join('&')
  const sig = await crypto.subtle.sign('HMAC', signing, enc.encode(canonical))
  query.set('signature', btoa(String.fromCharCode(...new Uint8Array(sig))))
  return endpoint + '?' + query
}

function recognitionError(code: unknown) {
  const id = String(code ?? '')
  if (id === '35002') return Error('讯飞实时转写额度不足，请核对账号余量。')
  if (['35001', '35004', '35005', '35010'].includes(id))
    return Error('讯飞鉴权失败，请核对 APPID、密钥、服务权限和设备时间。')
  return Error('讯飞实时转写失败' + (/^\d{1,8}$/.test(id) ? '（' + id + '）' : '') +
    '。请确认已开通「实时语音转写大模型」。')
}

type Word = { cw?: { w?: string }[] }
type PacketData = {
  sessionId?: string; ls?: boolean; seg_id?: number; normal?: boolean; code?: number | string
  cn?: { st?: { bg?: number; type?: number | string; rt?: { ws?: Word[] }[] } }
}

/** The recorder supplies the canonical 44-byte-header, 16 kHz mono PCM WAV. */
export async function transcribeXfyun(
  wav: Blob, keys: Keys, signal: AbortSignal,
  connect: (url: string) => WebSocket = url => new WebSocket(url),
): Promise<string> {
  signal.throwIfAborted()
  if (wav.size > maxWavBytes) throw Error('请截取 30 秒以内的录音。')
  const bytes = new Uint8Array(await wav.arrayBuffer())
  if (!validVoiceWav(bytes))
    throw Error('讯飞需要 0.25 至 30 秒的单声道录音。')
  const pcm = bytes.subarray(44)
  const url = await signedUrl(keys)
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    let socket: WebSocket
    try { socket = connect(url) }
    catch { reject(Error('无法连接讯飞实时语音服务。')); return }
    const segments = new Map<number, string>()
    let session = '', offset = 0, ended = false, done = false
    let nextFrame: ReturnType<typeof setTimeout> | undefined
    const timeout = setTimeout(() => finish(Error('讯飞识别超时，请核对网络和服务权限。')), 75000)
    const abort = () => finish(new DOMException('已取消', 'AbortError'))
    function finish(error?: Error) {
      if (done) return
      done = true
      clearTimeout(timeout)
      clearTimeout(nextFrame)
      signal.removeEventListener('abort', abort)
      socket.onmessage = socket.onerror = socket.onclose = null
      if (socket.readyState < 2) socket.close()
      if (error) reject(error)
      else resolve([...segments].sort(([a], [b]) => a - b).map(([, text]) => text).join('').trim())
    }
    function sendFrame() {
      if (done) return
      try {
        if (offset >= pcm.length) {
          socket.send(JSON.stringify({ end: true, sessionId: session }))
          ended = true
          return
        }
        const frame = pcm.subarray(offset, offset + frameBytes)
        socket.send(frame)
        offset += frame.length
        nextFrame = setTimeout(sendFrame, 40)
      } catch { finish(Error('讯飞音频发送中断，原声仍可回听。')) }
    }
    socket.onerror = () => finish(Error('讯飞未建立连接。请核对「实时语音转写大模型」权限、对应的 APPID、APIKey、APISecret 和网络。'))
    socket.onclose = () => finish(Error('讯飞在返回完整结果前断开了连接。'))
    socket.onmessage = event => {
      try {
        const packet = JSON.parse(event.data)
        const data: PacketData = typeof packet.data === 'string'
          ? (packet.data ? JSON.parse(packet.data) : {}) : packet.data ?? {}
        const code = packet.code ?? data.code
        if (packet.action === 'error' || packet.msg_type === 'error' || data.normal === false ||
            (code != null && !/^0+$/.test(String(code)))) {
          finish(recognitionError(code))
          return
        }
        if (!session && (packet.msg_type === 'action' || packet.action === 'started')) {
          session = data.sessionId || packet.sid || ''
          if (session) sendFrame()
        }
        if (packet.res_type && packet.res_type !== 'asr') return
        const st = data.cn?.st
        if (st && String(st.type) === '0') {
          const words = (st.rt || []).flatMap(r => (r.ws || []).map(w => w.cw?.[0]?.w || '')).join('')
          const index = Number(data.seg_id ?? st.bg ?? segments.size)
          if (words && Number.isFinite(index)) segments.set(index, words)
        }
        if (ended && data.ls === true) finish()
      } catch { finish(Error('无法读取讯飞的转写结果。')) }
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}
