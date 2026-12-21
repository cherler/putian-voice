'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { ArrowRight, AudioLines, ChevronDown, Headphones, LockKeyhole, Mic, Pause, Play, Square, Upload, Volume2, X } from 'lucide-react'
import { openMic, readClip, type Clip, type Mic as Recorder } from '../lib/voice-audio'
import { findPhrase, type Take, type Phrase } from '../lib/phrase-lookup'
import { readSoundpack, soundKey } from '../lib/soundpack'
import { endOfPhrase, preferred, translation } from '../lib/interpret'
import { Wave } from './wave'
import { readSamples } from '../lib/phrase-store'
import { fingerprint, nearest, type Sample } from '../lib/voice-match'
import { recordingFor } from '../lib/putian-playback'
import { RememberLine } from './remember-line'
import { LineCollection } from './line-collection'

type Side = 'putian' | 'mandarin'
type Phase = 'request' | 'record' | 'read'
type Answer = { state: 'match' | 'compare' | 'hint' | 'unknown', clips: string[] }
type Pending = { side: Side, phase: Phase }
const sides: Side[] = ['putian', 'mandarin']
const urlFor = (take: Take) => '/local/audio/' + take.clip
const names = { putian: '莆田话', mandarin: '普通话' }
const compare = '两地对读'

function paired(row: Phrase) {
  return ['莆田腔', '仙游腔'].every(a => row.variants.some(t => t.accent === a))
}

export function ShortPhrases() {
  const [rows, setRows] = useState<Phrase[]>([])
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [levels, setLevels] = useState<number[]>([])
  const [draft, setDraft] = useState('')
  const [answer, setAnswer] = useState<Answer>()
  const [samples, setSamples] = useState<Sample[]>([])
  const [personal, setPersonal] = useState('')
  const spoken = useRef<SpeechSynthesisUtterance | null>(null)
  const ownAudio = useRef<HTMLAudioElement>(null)
  const refresh = useCallback(() => {
    void readSamples().then(setSamples).catch(() => setSamples([]))
  }, [])
  const recording = recordingFor(draft, samples)
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  useEffect(() => {
    if (!ownAudio.current || !recording) return
    const url = URL.createObjectURL(recording)
    ownAudio.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [recording])
  const [showBook, setShowBook] = useState(false)
  const [category, setCategory] = useState('吃饭')
  const [problem, setProblem] = useState<Partial<Record<Side, string>>>({})
  const [originals, setOriginals] = useState<Partial<Record<Side, Clip & { url: string }>>>({})
  const [playing, setPlaying] = useState('')
  const [playerError, setPlayerError] = useState('')
  const [listening, setListening] = useState('正在准备原声')
  const sounds = useRef(new Map<string, string>())
  const personalUrl = useRef('')
  const recorder = useRef<Recorder | null>(null)
  const player = useRef<HTMLAudioElement>(null)
  const generation = useRef(0)
  const playId = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const files = useRef<Partial<Record<Side, HTMLInputElement | null>>>({})
  const busy = useRef(false)
  const originalUrls = useRef<Partial<Record<Side, string>>>({})

  const stop = useCallback(() => {
    playId.current++
    player.current?.pause()
    if (personalUrl.current) {
      URL.revokeObjectURL(personalUrl.current)
      personalUrl.current = ''
    }
    if (spoken.current) {
      spoken.current = null
      window.speechSynthesis?.cancel()
    }
    ownAudio.current?.pause()
    setPlaying('')
    setPlayerError('')
  }, [])

  useEffect(() => {
    const run = new AbortController()
    const soundUrls = sounds.current
    fetch('/local/phrases', { signal: run.signal }).then(async r => {
      if (!r.ok) throw Error()
      const data: { phrases: Phrase[] } = await r.json()
      if (!data.phrases.length) throw Error()
      setRows(data.phrases)
      setCategory(data.phrases[0].category)
      try {
        const res = await fetch('/local/teaching.pusheng', { signal: run.signal })
        if (!res.ok) throw Error()
        const pack = await readSoundpack(await res.blob(), data.phrases)
        if (run.signal.aborted) return
        const takes = data.phrases.flatMap(row => row.variants)
        if (pack.size !== takes.length) throw Error()
        for (const t of takes) soundUrls.set(urlFor(t), URL.createObjectURL(pack.get(soundKey(t.key, t))!))
        setListening('原声已就绪')
      } catch {
        if (!run.signal.aborted) setListening('原声按需加载')
      }
    }).catch(() => { if (!run.signal.aborted) setFailed(true) })
    const leave = () => {
      generation.current++
      recorder.current?.cancel()
      recorder.current = null
      controller.current?.abort()
      busy.current = false
      setPending(null)
      stop()
    }
    window.addEventListener('pagehide', leave)
    const urls = originalUrls.current
    return () => {
      window.removeEventListener('pagehide', leave)
      run.abort()
      soundUrls.forEach(url => URL.revokeObjectURL(url))
      soundUrls.clear()
      leave()
      for (const url of Object.values(urls)) if (url) URL.revokeObjectURL(url)
    }
  }, [stop])

  useEffect(() => {
    if (pending?.phase !== 'record') return
    const start = performance.now()
    const complete = endOfPhrase()
    const timer = setInterval(() => {
      const elapsed = (performance.now() - start) / 1000
      setSeconds(elapsed)
      const level = recorder.current?.level() ?? 0
      setLevels(prev => [...prev.slice(-99), level])
      if (complete(elapsed, level)) recorder.current?.stop()
    }, 55)
    return () => clearInterval(timer)
  }, [pending])

  function play(url: string, auto = false, fallback = '') {
    if (!player.current || busy.current) return
    stop()
    if (!auto && url === playing) return
    const id = playId.current
    const src = sounds.current.get(url) ?? url
    player.current.src = src
    setPlaying(url)
    void player.current.play().catch((error: Error) => {
      if (playId.current === id) {
        setPlaying('')
        if (fallback && error.name !== 'NotAllowedError') {
          sayPersonal(fallback)
          return
        }
        setPlayerError(error.name === 'NotAllowedError' ? '浏览器阻止了播放。请允许此页面播放声音。'
          : src.startsWith('/local/') ? '未能读取本机录音。请确认「打开莆声.command」仍在运行，重新启动后再点播放。'
            : '浏览器无法播放这段录音，请重新载入或换一个音频文件。')
      }
    })
  }

  function sayPersonal(text: string) {
    stop()
    const synth = window.speechSynthesis
    const voice = synth?.getVoices().find(v => v.localService && /^(zh[-_]CN|zh[-_]Hans|cmn)/i.test(v.lang))
    if (!voice) { setPlayerError('找不到本机普通话声音，请检查系统语音设置。'); return }
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'zh-CN'
    utterance.voice = voice
    spoken.current = utterance
    setPlaying('personal')
    utterance.onend = utterance.onerror = () => {
      if (spoken.current === utterance) { setPlaying(''); spoken.current = null }
    }
    synth.speak(utterance)
  }

  function speakMandarin(text: string, row?: Phrase, auto = false) {
    if (row) play('/local/mandarin/' + row.key, auto, row.mandarin)
    else if (playing === 'personal' && !auto) stop()
    else sayPersonal(text)
  }

  function speakPutian(text: string) {
    const row = findPhrase(rows, text)
    const own = recordingFor(text, samples)
    if (own) {
      const url = URL.createObjectURL(own)
      play(url, true)
      personalUrl.current = url
      return
    }
    const take = row && preferred(row.variants)
    if (take) play(urlFor(take), true)
  }

  function clear(side: Side) {
    stop()
    const url = originalUrls.current[side]
    if (url) URL.revokeObjectURL(url)
    delete originalUrls.current[side]
    setOriginals(prev => ({ ...prev, [side]: undefined }))
    setProblem(prev => ({ ...prev, [side]: '' }))
    if (side === 'putian') { setAnswer(undefined); setPersonal('') }
    else setDraft('')
  }

  function finish(id: number, side: Side, error?: string) {
    if (id !== generation.current) return
    if (error) setProblem(prev => ({ ...prev, [side]: error }))
    setPending(null)
    busy.current = false
    recorder.current = null
  }

  async function analyze(side: Side, blob: Blob, id: number) {
    if (id !== generation.current) return
    setPending({ side, phase: 'read' })
    const ctrl = new AbortController()
    controller.current = ctrl
    const timeout = setTimeout(() => ctrl.abort(), 15000)
    try {
      const clip = await readClip(blob)
      if (clip.seconds > 9) throw Error('请只说一句，最长 9 秒。')
      if (id !== generation.current) return
      const url = URL.createObjectURL(clip.wav)
      originalUrls.current[side] = url
      setOriginals(prev => ({ ...prev, [side]: { ...clip, url } }))
      if (side === 'putian' && samples.length) {
        let match
        try { match = nearest(fingerprint(clip.samples), samples) } catch { /* Try local speech. */ }
        if (match) {
          setPersonal(match)
          finish(id, side)
          speakMandarin(match, findPhrase(rows, match), true)
          return
        }
      }
      const res = await fetch('/local/' + side, {
        method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Pusheng': '1' },
        signal: ctrl.signal, body: clip.wav,
      })
      const data = await res.json() as Answer & { text?: string, error?: string }
      if (!res.ok) throw Error(data.error || '请再试一次。')
      if (id !== generation.current) return
      if (side === 'putian') {
        setAnswer(data)
        finish(id, side)
        const row = translation(rows, data)
        if (row) speakMandarin(row.mandarin, row, true)
      } else {
        if (!data.text) throw Error('没听清普通话，请再说一次或输入文字。')
        setDraft(data.text)
        finish(id, side)
        speakPutian(data.text)
      }
    } catch (e) {
      finish(id, side, e instanceof TypeError || ctrl.signal.aborted
        ? '本机服务没有响应，请检查莆声是否在运行。' : (e as Error).message)
    } finally {
      clearTimeout(timeout)
    }
  }

  async function begin(side: Side, file?: File) {
    if (busy.current) return
    busy.current = true
    clear(side)
    const id = ++generation.current
    if (file) return analyze(side, file, id)
    setPending({ side, phase: 'request' })
    setLevels([])
    setSeconds(0)
    try {
      const mic = await openMic(blob => void analyze(side, blob, id), msg => finish(id, side, msg),
        side === 'putian' ? 'dialect' : 'voice')
      if (id !== generation.current) { mic.cancel(); return }
      recorder.current = mic
      setPending({ side, phase: 'record' })
    } catch {
      finish(id, side, '无法打开麦克风，请允许录音，或导入音频。')
    }
  }

  const categories = Array.from(new Set(rows.map(r => r.category)))
  if (rows.some(paired)) categories.unshift(compare)
  const found = findPhrase(rows, draft)
  const takes = rows.flatMap(r => r.variants)
  function choose(row: Phrase) {
    if (playing === urlFor(preferred(row.variants) ?? row.variants[0])) { stop(); return }
    clear('mandarin')
    setDraft(row.mandarin)
    speakPutian(row.mandarin)
    requestAnimationFrame(() => {
      if (input.current && input.current.getBoundingClientRect().top < 0) input.current.scrollIntoView({ block: 'center' })
    })
  }
  function listen(take: Take, label: string) {
    const url = urlFor(take), active = playing === url
    return <button className="take-play" disabled={!!pending} onClick={() => play(url)}
      aria-label={label} aria-pressed={active}>
      {active ? <Pause size={17} /> : <Volume2 size={18} />} {active ? '暂停' : '听原声'}
    </button>
  }
  function variants(row: Phrase) {
    const take = preferred(row.variants)
    const extra = row.variants.filter(v => v !== take)
    const render = (v: Take) => {
      const i = row.variants.indexOf(v)
      return <div key={v.clip} className="take">
        <div><b lang="cpx">{v.dialect || '莆田话原声'}</b>
          <small>{[v.accent, v.spelling, v.note, v.usage === 'listen' && '含配乐'].filter(Boolean).join(' · ')}</small></div>
        {listen(v, '听' + row.mandarin + '的第' + (i+1) + '段原声' + (v.accent || ''))}
      </div>
    }
    return <>
      {take && render(take)}
      {extra.length > 0 && <details className="other-takes" key={row.key + '-extra'}>
        <summary>其他说法 · {extra.length}</summary>{extra.map(render)}
      </details>}
      <LineCollection key={row.key} row={row} clip={originals.putian} busy={!!pending}
        live={pending?.side === 'putian' && pending.phase === 'record'}
        record={() => pending ? recorder.current?.stop() : void begin('putian')}
        stop={stop} play={play} playing={playing}/>
    </>
  }
  function results() {
    if (!answer && !personal) return null
    const row = personal ? findPhrase(rows, personal) : translation(rows, answer)
    const text = personal || row?.mandarin
    if (!text) return <p className="no-match">{answer?.state === 'unknown'
      ? '没有匹配到这句话，请换个说法。' : '这句没听准，请再说一遍。'}</p>
    const active = playing === (row ? '/local/mandarin/' + row.key : 'personal')
    return <div className="take">
      <div><b>{text}</b><small>{personal ? '我的常用句' : '普通话'}</small></div>
      <button className="take-play" disabled={!!pending} onClick={() => speakMandarin(text, row)}
        aria-label="重播普通话" aria-pressed={active}>{active ? <Pause size={17}/> : <Volume2 size={18}/>}
        {active ? '暂停' : '重播'}</button>
    </div>
  }
  return <main className="shell short" id="short-desk">
    <header className="topbar">
      <a className="brand" href="#short-desk"><span className="brand-mark"><AudioLines aria-hidden size={24} /></span>莆声</a>
      <a href="#book" onClick={() => setShowBook(true)}>短句本</a>
      <a className="prior" href="/studio" target="_blank" rel="noreferrer">云端翻译与常用句</a>
    </header>
    <div className="masthead">
      <div className="coast" aria-hidden="true" />
      <div className="mast-copy">
        <h1>莆田话语音互译</h1>
        <p><LockKeyhole size={15} />说完自动翻译并朗读 · 仅在本机处理</p>
      </div>
    </div>
    {failed ? <p role="alert" className="error">没有读到本机短句，请检查服务后刷新。</p>
      : !rows.length ? <p role="status">正在打开短句本…</p> : <>
    <div className="pair">
      {sides.map((side, idx) => {
        const forward = side === 'putian'
        const current = pending?.side === side ? pending.phase : undefined
        const live = current === 'record'
        const clip = originals[side]
        const src = clip?.url
        return <section className="lane" key={side} aria-label={names[side] + '译' + names[sides[1-idx]]}>
          <h2>{names[side]} <ArrowRight size={21} /> {names[sides[1-idx]]}</h2>
          {forward || live ? <div className={'display' + (live ? ' is-live' : '')}>
            <div className="display-top"><span className="rec-status"><i />{live ? '正在录音' : clip ? '我的录音' : '说一句短句'}</span>
              <span>{(live ? seconds : clip?.seconds || 0).toFixed(1)} / 9 秒</span></div>
            <Wave live={live} peaks={live ? levels : clip?.peaks ?? []} />
          </div> : <div className="short-input">
            <textarea ref={input} aria-label="普通话短句" placeholder="说普通话，或输入后按回车朗读"
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); speakPutian(draft) }
              }}
              maxLength={100} value={draft} disabled={!!pending}
              onChange={ev => { clear('mandarin'); setDraft(ev.target.value) }} />
            {draft && <button disabled={!!pending} aria-label="清空普通话" onClick={() => clear(side)}><X size={18}/></button>}
          </div>}
          <div className="record-row">
            <button className={'record-btn' + (live ? ' recording' : '')} disabled={!!pending && !live}
              onClick={() => live ? recorder.current?.stop() : void begin(side)}>
              {live ? <Square size={15} /> : <Mic size={17} />}
              {live ? '停止并翻译' : current === 'read' ? '正在识别…' : current === 'request' ? '打开麦克风…' : '说' + names[side]}
            </button>
            <input type="file" hidden ref={el => { files.current[side] = el }} aria-label={'导入' + names[side]}
              accept="audio/*,.m4a,.wav,.mp3,.webm,.mp4" disabled={!!pending} onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void begin(side, file)
              }} />
            <button className="quiet" disabled={!!pending} onClick={() => files.current[side]?.click()}><Upload size={15}/>导入音频</button>
            {src && <button className="text-btn" disabled={!!pending} onClick={() => play(src)}>
              {playing === src ? <Pause size={15}/> : <Headphones size={15}/>}回听</button>}
          </div>
          <div className="response" aria-live="polite">
            {problem[side] ? <p role="alert" className="error">{problem[side]}</p>
              : forward ? results() : found ? variants(found) : draft.trim() && !recording ?
              <p className="no-match">还没有对应的莆田话录音，请换个说法。</p> : null}
            {forward && clip && !personal && !current && <RememberLine key={clip.id} clip={clip}
              onSave={text => {
                if (originalUrls.current.putian === clip.url) setPersonal(text)
                refresh()
              }} />}
            {!forward && recording && <div className="native-audio">
              <small>我的常用句 · 已保存的莆田话原声</small>
              <audio controls aria-label="我的莆田话原声" ref={ownAudio} onPlay={e => {
                if (busy.current) { e.currentTarget.pause(); return }
                playId.current++
                player.current?.pause()
                setPlaying('')
              }} />
            </div>}
          </div>
        </section>
      })}
    </div>
    <audio ref={player} onEnded={() => setPlaying('')} />
    {playerError && <p className="error" role="alert">{playerError}</p>}
    <section className="short-book" id="book" aria-labelledby="book-title">
      <div className="book-toggle">
        <button aria-expanded={showBook} onClick={() => setShowBook(!showBook)}>
          <span id="book-title">短句本</span> {rows.length} 个词句 · {takes.length} 段 <ChevronDown size={16}/>
        </button>
        <span>{listening}</span>
      </div>
      {showBook && <><div className="short-head">
        <div role="group" aria-label="短句分类">{categories.map(c =>
          <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>)}</div>
      </div>
      <div className="sayings">{rows.filter(row => category === compare ? paired(row) : row.category === category).map(row =>
        <button key={row.key} className="saying" disabled={!!pending} onClick={() => choose(row)}>
          <span>{playing === urlFor(preferred(row.variants) ?? row.variants[0]) ? <AudioLines size={18}/> : <Play size={14}/>}</span>
          <strong>{row.mandarin}</strong>
          <small>{paired(row) ? '莆田 / 仙游' : row.variants[0].dialect} {row.variants.length > 1 && '· ' + row.variants.length + ' 段'}</small>
        </button>)}</div>
      <details><summary>关于这些原声 <ChevronDown size={14}/></summary>
        <p>原声来自多位作者的方言教学，仅供本机核对。口音与标音沿用各片标注。配乐片段只供对照，补录保存在本机，核对前不参与识别。</p>
      </details></>}
    </section>
    </>}
  </main>
}
