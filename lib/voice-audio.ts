export const MAX_SECONDS = 30
export type Clip = {
  id: string
  samples: Float32Array
  wav: Blob
  seconds: number
  peaks: number[]
}

export function encodeWav(samples: Float32Array) {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const name = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++)
      view.setUint8(offset + i, str.charCodeAt(i))
  }
  name(0, 'RIFF')
  view.setUint32(4, buffer.byteLength - 8, true)
  name(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  name(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

export async function readClip(blob: Blob): Promise<Clip> {
  if (!blob.size || blob.size > 20 * 1024 * 1024)
    throw Error('请选择 20 MB 以内的音频文件。')
  let audio: AudioBuffer
  const decoding = new AudioContext()
  try {
    audio = await decoding.decodeAudioData(await blob.arrayBuffer())
  } catch {
    throw Error('浏览器无法解码这段音频，可以换成 WAV、MP3 或 M4A。')
  } finally {
    await decoding.close().catch(() => {})
  }
  if (audio.duration < 0.25) throw Error('录音太短，请录完整一句。')
  // Some recorders append a brief codec tail when stopped at the time limit.
  if (audio.duration > MAX_SECONDS + 0.25)
    throw Error('每次最多 30 秒，请先截取要翻译的一句。')
  const count = Math.min(
    MAX_SECONDS * 16000,
    Math.round(audio.duration * 16000),
  )
  const offline = new OfflineAudioContext(1, count, 16000)
  const source = offline.createBufferSource()
  source.buffer = audio
  source.connect(offline.destination)
  source.start()
  const samples = (await offline.startRendering()).getChannelData(0)
  const peaks: number[] = []
  for (let col = 0; col < 100; col++) {
    let sum = 0
    const from = Math.floor((count * col) / 100),
      to = Math.floor((count * (col + 1)) / 100)
    for (let i = from; i < to; i++) sum += samples[i] * samples[i]
    peaks.push(Math.sqrt(sum / Math.max(1, to - from)))
  }
  const loud = Math.max(...peaks)
  if (loud < 0.0015) throw Error('这段录音太安静，请靠近麦克风再说一次。')
  return {
    id: crypto.randomUUID(),
    samples,
    wav: encodeWav(samples),
    seconds: count / 16000,
    peaks: peaks.map((v) => Math.sqrt(v / loud)),
  }
}

export type Mic = { stop: () => void; cancel: () => void; level: () => number }
export async function openMic(
  onAudio: (blob: Blob) => void,
  onError: (msg: string) => void,
  mode: 'voice' | 'dialect' = 'voice',
): Promise<Mic> {
  if (
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined'
  )
    throw Error(
      '这个浏览器无法录音。可以上传音频，或在 Safari、Chrome 中打开此页。',
    )
  // Call processing attenuates the quiet syllables used by the local matcher.
  // The phrase pages pause playback before starting a dialect recording.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: mode === 'dialect'
      ? { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  let meter: AudioContext | undefined,
    limit: ReturnType<typeof setTimeout> | undefined,
    discard = false
  const cleanup = () => {
    clearTimeout(limit)
    stream.getTracks().forEach((t) => t.stop())
    if (meter && meter.state !== 'closed') void meter.close().catch(() => {})
  }
  try {
    const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(
      (type) => MediaRecorder.isTypeSupported(type),
    )
    const options: MediaRecorderOptions = mime ? { mimeType: mime } : {}
    if (mode === 'dialect') options.audioBitsPerSecond = 128000
    const rec = new MediaRecorder(stream, options)
    meter = new AudioContext()
    const analyser = meter.createAnalyser()
    analyser.fftSize = 512
    meter.createMediaStreamSource(stream).connect(analyser)
    void meter.resume().catch(() => {})
    const data = new Float32Array(analyser.fftSize),
      parts: BlobPart[] = []
    rec.ondataavailable = (e) => {
      if (e.data.size && !discard) parts.push(e.data)
    }
    rec.onerror = () => {
      discard = true
      cleanup()
      onError('麦克风连接中断，请重新录音。')
    }
    rec.onstop = () => {
      cleanup()
      if (!discard)
        onAudio(new Blob(parts, { type: rec.mimeType || mime || 'audio/webm' }))
    }
    const stop = () => {
      if (rec.state !== 'inactive') rec.stop()
    }
    rec.start(250)
    limit = setTimeout(stop, MAX_SECONDS * 1000)
    return {
      stop,
      cancel: () => {
        discard = true
        stop()
        cleanup()
      },
      level: () => {
        analyser.getFloatTimeDomainData(data)
        let sum = 0
        for (const v of data) sum += v * v
        return Math.min(1, Math.sqrt(sum / data.length) * 6)
      },
    }
  } catch (error) {
    cleanup()
    throw error
  }
}
