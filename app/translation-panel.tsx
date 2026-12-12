'use client'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Dispatch, type Ref, type RefObject, type SetStateAction } from 'react'
import {
  AudioLines,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  Download,
  Headphones,
  KeyRound,
  LoaderCircle,
  Mic,
  Pause,
  Plus,
  Square,
  Upload,
  Volume2,
} from 'lucide-react'
import {
  openMic,
  readClip,
  type Clip,
  type Mic as Recorder,
} from '../lib/voice-audio'
import { fingerprint, nearest, type Sample } from '../lib/voice-match'
import { readSamples, storeSample } from '../lib/phrase-store'
import {
  engineHeaders,
  type Credentials,
  type Engine,
  type Cloud,
  type ServerStatus,
} from './connections'
import { Wave } from './wave'
import type { TargetLanguage, Translation, translateDirect } from '../lib/voice-service'
import { transcribeXfyun } from '../lib/xfyun-stream'
import { ecsCall } from '../lib/ecs-voice'
import { isPutianVoice, recordingFor } from '../lib/putian-playback'

type Result = {
  source: Engine
  status: 'clear' | 'partial' | 'unclear' | 'transcript' | 'match'
  heard: string
  translationInput?: string
  mandarin: string
  putian?: string
}
type Phase =
  | 'idle'
  | 'permission'
  | 'recording'
  | 'decoding'
  | 'sending'
  | 'teaching'
const names: Record<Engine, string> = {
  bailian: '百炼翻译',
  xfyun: '讯飞识别',
  local: '本机常用句',
}
const engines: Engine[] = ['xfyun', 'bailian', 'local']
const time = (s: number) => '00:' + String(Math.floor(s)).padStart(2, '0')
const emptyPeaks: number[] = []
const message = (err: unknown) =>
  err instanceof Error ? err.message : '操作失败，请再试一次。'
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'))
      return
    }
    const abort = () => {
      clearTimeout(timer)
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}
async function cloudRequest<T>(
  path: string,
  body: BodyInit,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/voice/' + path, {
    method: 'POST',
    headers,
    body,
    signal,
    cache: 'no-store',
  })
  let data
  try {
    data = await response.json()
  } catch {
    throw Error('网页未能连接语音服务，原声仍然可以回听。')
  }
  if (!response.ok) {
    const error = Error((data as { error?: string })?.error || '服务暂时不可用。')
    if (path === 'result' && response.status === 410) error.name = 'OrderClosed'
    throw error
  }
  return data as T
}
function useAudioSource(
  blob: Blob | null | undefined,
  player: RefObject<HTMLAudioElement | null>,
  download?: RefObject<HTMLAnchorElement | null>,
) {
  useEffect(() => {
    const audio = player.current, link = download?.current
    if (!audio || !blob) return
    const url = URL.createObjectURL(blob)
    audio.setAttribute('src', url)
    link?.setAttribute('href', url)
    return () => {
      audio.pause()
      audio.removeAttribute('src')
      link?.removeAttribute('href')
      URL.revokeObjectURL(url)
    }
  }, [blob, player, download])
}

export type PanelActions = {
  teach: (text?: string, fresh?: boolean) => void
  credentialsChanged: (provider: Cloud) => void
  silence: () => void
}

type Props = {
  direction: TargetLanguage
  keys: Credentials
  server: ServerStatus
  relayToken: string
  checkingRelay: boolean
  directBailian?: typeof translateDirect
  openSettings: (provider: Cloud) => void
  settingsReady: boolean
  samples: Sample[]
  setSamples: Dispatch<SetStateAction<Sample[]>>
  storeError: string
  setStoreError: (error: string) => void
  otherMicBusy: boolean
  takeMic: (direction: TargetLanguage) => boolean
  releaseMic: (direction: TargetLanguage) => void
  quietOther: () => void
  ref?: Ref<PanelActions>
}

export function TranslationPanel({
  direction, keys, server, relayToken, checkingRelay, directBailian, openSettings, settingsReady,
  samples, setSamples, storeError, setStoreError, otherMicBusy, takeMic, releaseMic, quietOther, ref,
}: Props) {
  const reverse = direction === 'putian'
  const pages = !!directBailian
  const [chosenEngine, setEngine] = useState<Engine | null>(null)
  const hasBailian = !!keys.bailian || server.bailian
  const hasXfyun = !!keys.xfyun || server.xfyun
  const engine = chosenEngine ?? (reverse || (hasBailian && !hasXfyun) ? 'bailian' : 'xfyun')
  const [draft, setDraft] = useState('')
  const [correction, setCorrection] = useState<string | null>(null)
  const [keepAudio, setKeepAudio] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle'),
    [clip, setClip] = useState<Clip | null>(null)
  const [elapsed, setElapsed] = useState(0),
    [levels, setLevels] = useState<number[]>([])
  const [results, setResults] = useState<Partial<Record<Engine, Result>>>({}),
    [error, setError] = useState(''),
    [note, setNote] = useState('')
  const [teach, setTeach] = useState(false),
    [meaning, setMeaning] = useState('')
  const [copied, setCopied] = useState(false),
    [speaking, setSpeaking] = useState(false),
    [listening, setListening] = useState(false)
  const [pending, setPending] = useState(''),
    [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const mic = useRef<Recorder | null>(null),
    version = useRef(0),
    job = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null),
    player = useRef<HTMLAudioElement>(null),
    download = useRef<HTMLAnchorElement>(null),
    recPanel = useRef<HTMLElement>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    ),
    locked = useRef(false)
  const speakRun = useRef(0)
  const ownsSpeech = useRef(false)
  const dialectPlayer = useRef<HTMLAudioElement>(null)

  useAudioSource(clip?.wav, player, download)
  const localMeaning = useMemo(() => {
    if (reverse || !clip || clip.seconds > 9 || !samples.length) return null
    try { return nearest(fingerprint(clip.samples), samples) }
    catch { return null }
  }, [reverse, clip, samples])
  const machineResult = results[engine]
  const result: Result | undefined = localMeaning && !teach && (!machineResult || engine === 'local')
    ? { source: 'local', status: 'match', heard: '', mandarin: localMeaning }
    : machineResult?.status === 'match' && !localMeaning ? undefined : machineResult
  const translatingTranscript = engine === 'xfyun' && !!results.xfyun?.heard
  const requiredCloud: Cloud = engine === 'xfyun' && !translatingTranscript ? 'xfyun' : 'bailian'
  const configured = translatingTranscript ? hasBailian : engine === 'local' || !!keys[engine] || server[engine]
  const checkingService = checkingRelay && !configured && engine !== 'local'
  const busy = phase !== 'idle',
    recording = phase === 'recording'
  const resultText = (reverse ? result?.putian : result?.mandarin) || ''
  const nativeVoice = voices.find(isPutianVoice)
  const nativeAudio = reverse ? recordingFor(draft.trim() || result?.heard || '', samples) : null
  useAudioSource(nativeAudio, dialectPlayer)

  useEffect(() => {
    let active = true
    const synth = window.speechSynthesis
    const updateVoices = () => {
      if (active) setVoices(synth?.getVoices() || [])
    }
    updateVoices()
    synth?.addEventListener('voiceschanged', updateVoices)
    const leave = () => {
      version.current++
      mic.current?.cancel()
      mic.current = null
      job.current?.abort()
      locked.current = false
      releaseMic(direction)
      if (ownsSpeech.current) {
        ownsSpeech.current = false
        speakRun.current++
        synth?.cancel()
      }
    }
    const hide = () => {
      leave()
      if (active) {
        setPhase('idle')
        setSpeaking(false)
        setPending('')
      }
    }
    window.addEventListener('pagehide', hide)
    return () => {
      active = false
      leave()
      clearTimeout(copyTimer.current)
      synth?.removeEventListener('voiceschanged', updateVoices)
      window.removeEventListener('pagehide', hide)
    }
  }, [direction, releaseMic])
  useEffect(() => {
    if (!recording) return
    const began = performance.now()
    const timer = setInterval(() => {
      setElapsed(Math.min(30, (performance.now() - began) / 1000))
      const v = mic.current?.level() ?? 0
      setLevels((old) => [...old.slice(-77), Math.sqrt(v)])
    }, 75)
    return () => clearInterval(timer)
  }, [recording])
  function stopSpeech() {
    speakRun.current++
    if (ownsSpeech.current) {
      ownsSpeech.current = false
      window.speechSynthesis?.cancel()
    }
    setSpeaking(false)
  }
  function stopSound() {
    stopSpeech()
    player.current?.pause()
    dialectPlayer.current?.pause()
    setListening(false)
    setCopied(false)
  }
  function resetWork() {
    version.current++
    job.current?.abort()
    job.current = null
    mic.current?.cancel()
    mic.current = null
    releaseMic(direction)
    locked.current = false
    stopSound()
    setPhase('idle')
    setError('')
    setNote('')
  }
  function selectEngine(next: Engine) {
    if (engine === next) { setEngine(next); return }
    resetWork()
    setEngine(next)
    setTeach(false)
    setCorrection(null)
    setMeaning('')
    setKeepAudio(false)
  }
  async function prepare(blob: Blob, id: number) {
    setPhase('decoding')
    try {
      const parsed = await readClip(blob)
      if (version.current !== id) return
      setClip(parsed)
      setDraft('')
      setCorrection(null)
      setResults({})
      setPending('')
      setElapsed(parsed.seconds)
      setLevels([])
      setNote('')
      setError('')
    } catch (e) {
      if (version.current === id) setError(message(e))
    } finally {
      if (version.current === id) {
        setPhase('idle')
        locked.current = false
      }
    }
  }
  async function record() {
    if (mic.current && phase === 'recording') {
      mic.current.stop()
      setPhase('decoding')
      return
    }
    if (locked.current || busy || otherMicBusy) return
    resetWork()
    if (!takeMic(direction)) return
    quietOther()
    locked.current = true
    const id = version.current
    setPhase('permission')
    setElapsed(0)
    setLevels([])
    try {
      const session = await openMic(
        (blob) => {
          if (version.current === id) {
            mic.current = null
            releaseMic(direction)
            void prepare(blob, id)
          }
        },
        (msg) => {
          if (version.current === id) {
            mic.current = null
            releaseMic(direction)
            locked.current = false
            setPhase('idle')
            setError(msg)
          }
        },
      )
      if (version.current !== id) {
        session.cancel()
        return
      }
      mic.current = session
      setPhase('recording')
    } catch (e) {
      if (version.current !== id) return
      releaseMic(direction)
      setPhase('idle')
      locked.current = false
      const code = (e as DOMException)?.name
      setError(
        code === 'NotAllowedError'
          ? '麦克风权限未开启。请在浏览器允许录音，或直接上传音频。'
          : code === 'NotFoundError'
            ? '没有找到麦克风，请连接麦克风或上传音频。'
            : message(e),
      )
    }
  }
  function fileChange(file?: File) {
    if (!file || busy || locked.current) return
    resetWork()
    locked.current = true
    void prepare(file, version.current)
  }
  function applyCorrection(event: React.FormEvent) {
    event.preventDefault()
    const original = results.xfyun, text = correction?.trim()
    if (!original?.heard || !text || busy) return
    setCorrection(null)
    if (hasBailian) { void run(text); return }
    setResults(prev => ({
      ...prev, xfyun: { ...original, translationInput: text, mandarin: '', status: 'transcript' },
    }))
    openSettings('bailian')
  }
  function startTeach(text = '', fresh = false) {
    resetWork()
    if (fresh) {
      setClip(null)
      setResults({})
      setPending('')
    }
    setEngine('local')
    setTeach(true)
    setMeaning(text)
    setKeepAudio(false)
    recPanel.current?.scrollIntoView({ block: 'nearest' })
  }
  async function saveExample(e: React.FormEvent) {
    e.preventDefault()
    if (!clip || !meaning.trim() || locked.current) return
    stopSound()
    setError('')
    locked.current = true
    setPhase('teaching')
    const id = version.current
    try {
      const text = meaning.trim(),
        print = fingerprint(clip.samples)
      await storeSample({ id: clip.id, text, print,
        ...(keepAudio ? { audio: clip.wav } : {}) })
      const latest = await readSamples()
      if (id !== version.current) return
      setSamples(latest)
      setStoreError('')
      setTeach(false)
      setMeaning('')
      setKeepAudio(false)
      setNote('已存入常用句。再录一遍，试试本机能否认出来。')
      setClip(null)
      setResults({})
      setPending('')
    } catch (err) {
      if (id === version.current) setError(message(err))
    } finally {
      if (id === version.current) {
        locked.current = false
        setPhase('idle')
      }
    }
  }
  function translate(input: string | Blob, target: TargetLanguage, signal: AbortSignal) {
    if (directBailian) {
      if (server.bailian) return ecsCall<Translation>(target === 'putian' ? 'to-putian' : 'to-mandarin', input, relayToken, signal)
      if (!keys.bailian) throw Error('请先接入百炼。')
      return directBailian(input, target, keys.bailian, signal)
    }
    return cloudRequest<Translation>('to-' + target, input, {
      ...engineHeaders('bailian', keys),
      'Content-Type': typeof input === 'string' ? 'text/plain' : 'audio/wav',
    }, signal)
  }
  async function run(edited?: string) {
    const original = (reverse && draft.trim()) || clip?.wav
    if (!original || locked.current || busy) return
    if (!configured) {
      openSettings(requiredCloud)
      return
    }
    setEngine(engine)
    const previous = engine === 'xfyun' ? results.xfyun : undefined
    stopSound()
    setError('')
    setNote('')
    locked.current = true
    const id = ++version.current,
      controller = new AbortController()
    job.current = controller
    setPhase('sending')
    const update = (value: Result) => {
      if (id === version.current)
        setResults((prev) => ({ ...prev, [engine]: value }))
    }
    const finishTranscript = async (heard: string, text = heard) => {
      if (id !== version.current) return
      const evidence = { source: 'xfyun' as const, heard, translationInput: text !== heard ? text : undefined }
      update({ ...evidence, status: heard ? 'transcript' : 'unclear', mandarin: '' })
      if (!heard || !hasBailian) return
      const translated = await translate(text, 'mandarin', controller.signal)
      update({ ...evidence, status: translated.status, mandarin: translated.text })
    }
    try {
      if (engine === 'bailian') {
        const translated = await translate(original, reverse ? 'putian' : 'mandarin', controller.signal)
        update({
          source: engine, status: translated.status,
          heard: typeof original === 'string' ? original : translated.heard,
          mandarin: reverse ? '' : translated.text,
          putian: reverse ? translated.text : undefined,
        })
        return
      }
      if (!clip) return
      if (engine === 'local') {
        const text = localMeaning ?? nearest(fingerprint(clip.samples), samples)
        update({
          source: 'local',
          status: text ? 'match' : 'unclear',
          heard: '',
          mandarin: text || '',
        })
        return
      }
      if (previous?.heard) {
        await finishTranscript(previous.heard, edited ?? previous.translationInput ?? previous.heard)
        return
      }
      if (pages) {
        if (server.xfyun) {
          const { heard } = await ecsCall<{ heard: string }>('transcribe', clip.wav, relayToken, controller.signal)
          await finishTranscript(heard)
          return
        }
        if (!keys.xfyun) throw Error('请先接入讯飞。')
        await finishTranscript(await transcribeXfyun(clip.wav, keys.xfyun, controller.signal))
        return
      }
      const headers = engineHeaders(engine, keys)
      let ticket = pending
      if (!ticket) {
        const data = await cloudRequest<{ ticket: string }>(
          'xfyun',
          clip.wav,
          { ...headers, 'Content-Type': 'audio/wav' },
          controller.signal,
        )
        if (id !== version.current) return
        ticket = data.ticket
        if (!ticket) throw Error('未获得转写订单，可以稍后重试。')
        setPending(ticket)
      }
      for (let i = 0; i < 24; i++) {
        if (i > 0 || !pending)
          await wait(i < 3 ? 3500 : 5000, controller.signal)
        const data = await cloudRequest<Result | { pending: true }>(
          'result',
          ticket,
          { ...headers, 'Content-Type': 'text/plain' },
          controller.signal,
        )
        if (id !== version.current) return
        if (!('pending' in data)) {
          setPending('')
          await finishTranscript(data.heard)
          return
        }
      }
      setNote('讯飞还在转写。点击「继续查询」可查看同一订单。')
    } catch (e) {
      if (id === version.current) {
        if (e instanceof Error && e.name === 'OrderClosed') setPending('')
        setError(message(e))
      }
    } finally {
      if (id === version.current) {
        setPhase('idle')
        locked.current = false
        job.current = null
      }
    }
  }
  function say(text: string, dialect = false) {
    quietOther()
    const wasSpeaking = speaking
    stopSound()
    if (wasSpeaking) return
    const synth = window.speechSynthesis
    if (!synth || (dialect && !nativeVoice)) {
      setError('当前浏览器没有语音朗读功能。')
      return
    }
    const speech = new SpeechSynthesisUtterance(text),
      id = speakRun.current
    const preferred = dialect ? nativeVoice : voices.find((v) =>
      /^(zh[-_]CN|zh[-_]Hans|cmn)/i.test(v.lang),
    )
    speech.lang = dialect ? preferred!.lang : 'zh-CN'
    if (preferred) speech.voice = preferred
    speech.onend = () => {
      if (id === speakRun.current) {
        ownsSpeech.current = false
        setSpeaking(false)
      }
    }
    speech.onerror = (e) => {
      if (id === speakRun.current) {
        ownsSpeech.current = false
        setSpeaking(false)
        if (e.error !== 'canceled' && e.error !== 'interrupted')
          setError('当前朗读声音不可用，请检查系统语音。')
      }
    }
    ownsSpeech.current = true
    setSpeaking(true)
    synth.speak(speech)
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('复制权限未开启，可以选中文字复制。')
    }
  }
  const status = recording
    ? '正在录音'
    : phase === 'permission'
      ? '正在打开麦克风'
      : phase === 'decoding'
        ? '读取录音'
        : clip
          ? '原声就绪'
          : '等待录音'
  const cloudName = requiredCloud === 'xfyun' ? '讯飞' : '百炼'

  useImperativeHandle(ref, () => ({
    teach: startTeach,
    silence: stopSound,
    credentialsChanged(provider) {
      if (provider === 'xfyun') setPending('')
      if (phase === 'sending' && (engine === provider || engine === 'xfyun')) resetWork()
    },
  }))
  return (
    <section className="direction-panel" id={'to-' + direction}
      aria-labelledby={'heading-' + direction} ref={recPanel}>
      <div className="input-card">
        <div className="card-head">
          <div>
            <Mic size={18} />
            <h2 id={'heading-' + direction}>{reverse ? '普通话译莆田话' : '莆田话译普通话'}</h2>
          </div>
          <span className="engine-label">
            {engine === 'local'
              ? '本机匹配'
              : engine === 'xfyun'
                ? '讯飞开放平台'
                : '阿里云百炼'}{pages && engine !== 'local' && (server[engine] ? ' · 北京中转' : keys[engine] ? ' · 个人直连' : '')}
          </span>
        </div>
        {!reverse && <div className="engine-bar" role="group" aria-label="识别方式">
          {engines.map(id => (
            <button key={id} aria-pressed={engine === id} onClick={() => selectEngine(id)}>
              {names[id]}
            </button>
          ))}
        </div>}
        {reverse && <div className="text-source">
          <label htmlFor="mandarin-source">输入文字，或在下方录音</label>
          <textarea id="mandarin-source" value={draft} maxLength={1200} rows={2}
            placeholder="写下想用莆田话说的一句话" disabled={busy}
            onChange={e => {
              stopSound()
              setDraft(e.target.value)
              if (e.target.value.trim()) setClip(null)
              setResults({})
              setNote('')
              setError('')
            }} />
        </div>}
        {(!reverse || recording || clip) && <div className={'display' + (recording ? ' is-live' : '')}>
          <div className="display-top">
            <span className="rec-status">
              <i />
              {status}
            </span>
            <span className="clock">
              {time(recording ? elapsed : clip?.seconds || 0)}
            </span>
          </div>
          <Wave
            live={recording}
            peaks={recording ? levels : clip?.peaks || emptyPeaks}
          />
          <div className="display-bottom">
            <span>
              {recording ? '实时波形' : clip ? '录音波形' : '麦克风输入'}
            </span>
            <span>最长 30 s</span>
          </div>
        </div>}
        <div className="record-row">
          <button
            className={'record-btn' + (recording ? ' recording' : '')}
            onClick={record}
            disabled={otherMicBusy || (busy && !recording)}
          >
            {recording ? (
              <Square size={15} fill="currentColor" />
            ) : (
              <Mic size={18} />
            )}
            {recording ? '结束录音' : clip ? '重新录音' : '开始录音'}
          </button>
          <button
            className="quiet"
            onClick={() => input.current?.click()}
            disabled={busy}
          >
            <Upload size={16} />
            上传音频
          </button>
          <input
            hidden
            type="file"
            ref={input}
            accept="audio/*,.wav,.m4a,.mp3,.ogg,.webm,.flac"
            aria-label="上传音频文件"
            onChange={(e) => {
              fileChange(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>
        {clip && (
          <div className="listen-row">
            <audio
              ref={player}
              onPlay={() => { quietOther(); setListening(true) }}
              onPause={() => setListening(false)}
              onEnded={() => setListening(false)}
            />
            <button
              disabled={recording || otherMicBusy}
              className="text-btn"
              onClick={() => {
                if (listening) {
                  player.current?.pause()
                  return
                }
                stopSound()
                void player.current
                  ?.play()
                  .catch(() => setError('当前无法播放这段原声。'))
              }}
            >
              {listening ? <Pause size={15} /> : <Headphones size={15} />}{' '}
              {listening ? '暂停回听' : '回听原声'}
            </button>
            <span>{clip?.seconds.toFixed(1)} 秒</span>
            {pages && (
              <a className="text-btn" ref={download} download="莆声原声.wav">
                <Download size={14} /> 保存原声
              </a>
            )}
          </div>
        )}
        <div className="submit-area">
          {engine === 'local' && (teach || samples.length === 0) ? (
            <form className="teach-form" onSubmit={saveExample}>
              <label htmlFor="meaning">这句的普通话意思</label>
              <div>
                <input
                  id="meaning"
                  maxLength={100}
                  value={meaning}
                  onChange={(e) => setMeaning(e.target.value)}
                  placeholder="填写这段原声的意思"
                />
                <button
                  className="solid"
                  disabled={
                    !clip || !meaning.trim() || busy || !!storeError
                  }
                >
                  存入常用句
                </button>
              </div>
              <label className="keep-audio">
                <input type="checkbox" checked={keepAudio} onChange={e => setKeepAudio(e.target.checked)} />
                在本机保留莆田话原声，供反向播放
              </label>
              {teach && samples.length > 0 && (
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => setTeach(false)}
                >
                  返回匹配
                </button>
              )}
            </form>
          ) : (
            <>
              <button
                className="solid send"
                disabled={busy || checkingService || (!settingsReady && engine !== 'local') || (!clip && !(reverse && draft.trim()) && configured)}
                onClick={() => {
                  if (!configured) openSettings(requiredCloud)
                  else void run()
                }}
              >
                {phase === 'sending' ? (
                  <LoaderCircle className="spin" size={16} />
                ) : !configured ? (
                  <KeyRound size={16} />
                ) : engine === 'local' ? (
                  <BookOpen size={16} />
                ) : (
                  <AudioLines size={16} />
                )}
                {phase === 'sending'
                  ? engine === 'xfyun' && !translatingTranscript ? '正在听写' : '正在翻译'
                  : checkingService ? '正在检查语音服务' : !configured
                    ? translatingTranscript ? '接入百炼翻译原文' : '接入' + cloudName
                    : engine === 'local'
                      ? '匹配常用句'
                      : engine === 'xfyun'
                        ? pending
                          ? '继续查询'
                          : translatingTranscript ? '翻译听写原文' : hasBailian ? '识别并译成普通话' : '识别莆田话'
                        : reverse ? '译成莆田话' : '翻译这段录音'}
              </button>
              {phase === 'sending' ? (
                <button
                  className="text-btn"
                  onClick={() => {
                    resetWork()
                    setNote('已停止等待，已提交的请求可能仍由服务商处理。')
                  }}
                >
                  停止等待
                </button>
              ) : (
                <small>
                  {engine === 'local'
                    ? '只匹配这个浏览器里教过的说法。'
                    : engine === 'xfyun'
                      ? translatingTranscript
                        ? '只把已有听写文字发给百炼。'
                        : hasBailian ? '原声交给讯飞识别，听写文字交给百炼翻译。'
                          : '讯飞听写莆仙话，接入百炼后可翻译听写原文。'
                      : reverse ? '原句交给百炼，莆田话用词需核对。' : '原声交给百炼。千问对莆仙话可能误听。'}
                </small>
              )}
            </>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {note && (
          <p className="notice" role="status">
            {note}
          </p>
        )}
      </div>
      <section className="output-card" aria-labelledby={'result-' + direction}>
        <div className="card-head">
          <div>
            <AudioLines size={19} />
            <h3 id={'result-' + direction}>
              {reverse ? '莆田话参考译文' : '普通话参考译文'}
            </h3>
          </div>
          <span className="result-badge">
            {phase === 'sending'
              ? '处理中'
              : !result
                ? nativeAudio ? '本机原声' : '待翻译'
                : result.status === 'unclear'
                  ? '待重听'
                  : result.status === 'partial'
                    ? '部分不确定'
                    : result.source === 'local'
                      ? '本机常用句匹配'
                      : result.status === 'transcript' ? '已听写' : '待核对'}
          </span>
        </div>
        <div className="result-body" aria-live="polite" aria-atomic="true">
          {resultText ? (
            <p className="translation" lang={reverse ? 'cpx' : 'zh-CN'}>{resultText}</p>
          ) : !nativeAudio && (
            <div className="empty-result">
              <p>
                {phase === 'sending'
                  ? '正在处理原句…'
                  : result?.status === 'unclear'
                    ? engine === 'local'
                      ? '没有匹配到熟悉的说法'
                      : '这句还无法确定'
                    : translatingTranscript ? '已听写，等待翻译' : '译文会显示在这里'}
              </p>
            </div>
          )}
          {result?.source === 'xfyun' && result.heard && (
            correction === null ? <div className="correction">
              {result.translationInput && <p>已校正的文字 · {result.translationInput}</p>}
              <button className="text-btn" disabled={busy}
                onClick={() => setCorrection(result.translationInput ?? result.heard)}>校正听写</button>
            </div> : <form className="text-source correction" onSubmit={applyCorrection}>
              <label htmlFor="corrected-source">用于翻译的听写文字</label>
              <textarea id="corrected-source" value={correction} maxLength={1200} rows={2}
                onChange={e => setCorrection(e.target.value)} />
              <button className="quiet" disabled={busy || !correction.trim()}>{hasBailian ? '用校正文字翻译' : '接入百炼翻译校正文字'}</button>
              <button type="button" className="text-btn" onClick={() => setCorrection(null)}>取消校正</button>
            </form>
          )}
          {result?.heard && (!reverse || !draft.trim()) && (
            <details className="heard" open>
              <summary>
                {engine === 'xfyun' ? '讯飞听写原文' : '模型听到的原话'} <ChevronDown size={14} />
              </summary>
              <p>{result.heard}</p>
            </details>
          )}
          {reverse && nativeAudio && <div className="native-audio">
            <small>这句在本机保存的莆田话原声</small>
            <audio controls ref={dialectPlayer} aria-label="播放莆田话原声"
              onPlay={e => {
                if (otherMicBusy || recording) { e.currentTarget.pause(); return }
                quietOther()
                player.current?.pause()
                stopSpeech()
              }} />
          </div>}
          {reverse && result && !nativeAudio && !nativeVoice && <p className="comparison">这句暂无可播放的莆仙话原声，本机也没有莆仙话语音。</p>}
          {engine === 'xfyun' && results.bailian?.mandarin && (
            <div className="comparison">
              <small>同段百炼译文</small>
              <p>{results.bailian.mandarin}</p>
            </div>
          )}
        </div>
        <div className="result-tools">
          {(!reverse || (nativeVoice && !nativeAudio)) && (
            <button
              disabled={!resultText || busy || otherMicBusy}
              onClick={() => say(resultText, reverse)}
            >
              <Volume2 size={16} />
              {speaking ? '停止朗读' : reverse ? '朗读莆田话' : '朗读普通话'}
            </button>
          )}
          <button
            disabled={!resultText}
            onClick={() => copy(resultText)}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}{' '}
            {copied ? '已复制' : '复制'}
          </button>
          {clip && result && !reverse && engine === 'bailian' && <button onClick={() => selectEngine('xfyun')}>用讯飞重听</button>}
          {clip && result && !reverse && !teach && (
            <button onClick={() => startTeach(resultText)}>
              <Plus size={15} />
              教这句
            </button>
          )}
        </div>
      </section>
    </section>
  )
}
