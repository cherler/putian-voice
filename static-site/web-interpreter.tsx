import { useEffect, useRef, useState } from 'react'
import { Mic, Square, Upload, Volume2 } from 'lucide-react'
import { endOfPhrase, preferred } from '../lib/interpret'
import { openMic, readClip, type Mic as Microphone } from '../lib/voice-audio'
import { fingerprint, nearest, type Sample } from '../lib/voice-match'
import { soundKey, type Soundpack, type AudioRow } from '../lib/soundpack'

type Row = Omit<AudioRow, 'variants'> & { variants: Array<{ video:string; start:number; accent:string; dialect:string }> }
type Side = '莆田话' | '普通话'
const directions: Side[] = ['莆田话', '普通话']
type Reply = { audio: Blob; label: string }
type Dictionaries = { inputs: Record<Side, Sample[]>; outputs: Record<Side, Map<string, Reply>> }

function stopAfterPhrase(rec: Microphone) {
  const since = performance.now()
  const complete = endOfPhrase()
  return window.setInterval(() => {
    if (complete((performance.now() - since) / 1000, rec.level())) rec.stop()
  }, 55)
}

// Only compare local templates with the recorded sound. No web speech service,
// no guessed dialect spelling, no automatic fallback to a cloud endpoint.
async function templates(pack: Soundpack, rows: Row[], canceled: () => boolean) {
  const dict: Dictionaries = { inputs: {莆田话: [], 普通话: []}, outputs: {莆田话: new Map(), 普通话: new Map()} }
  async function add(side: Side, key: string, blob: Blob) {
    const pcm = new Int16Array(await blob.arrayBuffer(), 44)
    const print = fingerprint(Float32Array.from(pcm, value => value/32768))
    dict.inputs[side].push({ id: key, text: key, print, added: 0 })
  }
  for (const row of rows) {
    if (canceled()) return
    const zh = pack.mandarin.get(row.key)
    if (!zh) continue
    const available = row.variants.filter(v => {
      const id = soundKey(row.key, v)
      return pack.has(id) && !pack.listenOnly.has(id)
    })
    const first = preferred(available)
    if (!first) continue
    await add('普通话',row.key,zh)
    for (const v of available) await add('莆田话',row.key,pack.get(soundKey(row.key,v))!)
    dict.outputs.莆田话.set(row.key, {audio:zh,label:'普通话 · ' + row.mandarin})
    dict.outputs.普通话.set(row.key, {audio:pack.get(soundKey(row.key,first))!,
      label:(first.accent || '莆田话') + ' · ' + (first.dialect || row.mandarin)})
  }
  if (!dict.inputs.普通话.length) throw Error()
  return dict
}

export function WebInterpreter({ pack, catalog }: { pack: Soundpack; catalog: Row[] }) {
  const bank = useRef<Dictionaries | undefined>(undefined)
  const [ready, setReady] = useState(false)
  const [side, setSide] = useState<Side>()
  const [live, setLive] = useState(false)
  const [reply, setReply] = useState<Reply>()
  const [error, setError] = useState('')
  const mic = useRef<Microphone | null>(null)
  const player = useRef<HTMLAudioElement>(null)
  const timer = useRef<number>(0)
  const run = useRef(0)
  const play = useRef(0)
  const inputs = useRef<Partial<Record<Side, HTMLInputElement | null>>>({})
  useEffect(() => {
    let active = true
    const el = player.current!
    templates(pack,catalog,() => !active).then(result => {
      if (active && result) {bank.current=result;setReady(true)}
    }).catch(() => { if (active) setError('这个文件没有可用的双语对照。') })
    const leave = () => {
      run.current++
      play.current++
      clearInterval(timer.current)
      mic.current?.cancel()
      mic.current = null
      el.pause()
      setLive(false)
      setSide(undefined)
    }
    window.addEventListener('pagehide',leave)
    return () => {
      active = false
      window.removeEventListener('pagehide', leave)
      leave()
      URL.revokeObjectURL(el.src)
    }
  }, [pack,catalog])

  function speak(voice: Reply) {
    const el = player.current!
    document.querySelectorAll('audio').forEach(a => a.pause())
    URL.revokeObjectURL(el.src)
    el.src = URL.createObjectURL(voice.audio)
    const playback = ++play.current
    setError('')
    void el.play().catch(() => {
      if (play.current === playback) setError('声音未自动播放，请点重播。')
    })
  }
  async function start(from: Side, file?: File) {
    const dict = bank.current
    if (!dict || side) return
    const id = ++run.current
    play.current++
    document.querySelectorAll('audio').forEach(a => a.pause())
    setSide(from)
    setReply(undefined)
    setError('')
    function fail(message: string) {
      if (id !== run.current) return
      clearInterval(timer.current)
      setError(message)
      setSide(undefined)
      setLive(false)
      mic.current = null
    }
    const answer = async (blob: Blob) => {
      if (id !== run.current) return
      clearInterval(timer.current)
      setLive(false)
      mic.current = null
      try {
        const audio = await readClip(blob)
        if (id !== run.current) return
        const key = nearest(fingerprint(audio.samples),dict.inputs[from])
        const result = key && dict.outputs[from].get(key)
        if (!result) return fail('这句没听准，请再说一遍。')
        setReply(result)
        setSide(undefined)
        speak(result)
      } catch (e) { fail((e as Error).message) }
    }
    if (file) return answer(file)
    try {
      const rec = await openMic(answer, fail, from === '莆田话' ? 'dialect' : 'voice')
      if (run.current !== id) { rec.cancel(); return }
      mic.current=rec
      setLive(true)
      timer.current = stopAfterPhrase(rec)
    } catch { fail('请允许使用麦克风，或导入一段录音。') }
  }

  return <section className="web-voice" aria-label="双向语音互译">
    <audio ref={player} onPlay={e => {
      document.querySelectorAll('audio').forEach(a => { if (a!==e.currentTarget) a.pause() })
    }}/>
    <div className="speech-pair">
      {directions.map(name => <div key={name}>
        <button className="record-btn" disabled={!ready || (!!side && !(side === name && live))}
          onClick={() => live ? mic.current?.stop() : void start(name)}>
          {side === name && live ? <><Square size={15}/>停止并翻译</> : <><Mic size={16}/>说{name}</>}
        </button>
        <button className="voice-import" disabled={!ready || !!side} aria-label={'导入' + name + '录音'}
          onClick={() => inputs.current[name]?.click()}><Upload size={16}/></button>
        <input aria-label={'选择' + name + '录音'} ref={el => { inputs.current[name]=el }} type="file" accept="audio/*" hidden
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void start(name,file)
          }}/>
      </div>)}
    </div>
    <div aria-live="polite">
      {reply ? <p className="voice-answer">{reply.label}<button onClick={() => speak(reply)}><Volume2 size={17}/>重播</button></p>
        : !error && <p>{!ready ? '正在准备原声…' : live ? '正在听…' : side ? '正在匹配…' : '说完自动朗读译文。网页只匹配与原声包读音相近的短句。'}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </section>
}
