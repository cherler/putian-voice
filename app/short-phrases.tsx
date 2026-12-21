'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { ArrowRight, AudioLines, ChevronDown, Headphones, LockKeyhole, Mic, Pause, Play, Square, Upload, Volume2, X } from 'lucide-react'
import { openMic, readClip, type Clip, type Mic as Recorder } from '../lib/voice-audio'
import { findPhrase, type Take, type Phrase } from '../lib/phrase-lookup'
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

function takeTitle(t: Take) {
  return t.dialect || t.accent || t.label || '原声'
}

function Origin({ take }: { take: Take }) {
  return <a className="origin" href={'https://www.douyin.com/video/' + take.video}
    target="_blank" rel="noreferrer" title={take.title}>
    {take.creator} · {take.start.toFixed(1)} 秒
  </a>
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
  const [category, setCategory] = useState('吃饭')
  const [problem, setProblem] = useState<Partial<Record<Side, string>>>({})
  const [originals, setOriginals] = useState<Partial<Record<Side, Clip & { url: string }>>>({})
  const [playing, setPlaying] = useState('')
  const [playerError, setPlayerError] = useState('')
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
    ownAudio.current?.pause()
    setPlaying('')
    setPlayerError('')
  }, [])

  useEffect(() => {
    const run = new AbortController()
    fetch('/local/phrases', { signal: run.signal }).then(async r => {
      if (!r.ok) throw Error()
      const data: { phrases: Phrase[] } = await r.json()
      if (!data.phrases.length) throw Error()
      setRows(data.phrases)
      setCategory(data.phrases[0].category)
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
      leave()
      for (const url of Object.values(urls)) if (url) URL.revokeObjectURL(url)
    }
  }, [stop])

  useEffect(() => {
    if (pending?.phase !== 'record') return
    const start = performance.now()
    const timer = setInterval(() => {
      const elapsed = (performance.now() - start) / 1000
      setSeconds(elapsed)
      const level = recorder.current?.level() ?? 0
      setLevels(prev => [...prev.slice(-99), level])
      if (elapsed >= 8.65) recorder.current?.stop()
    }, 55)
    return () => clearInterval(timer)
  }, [pending])

  function play(url: string) {
    if (!player.current || busy.current) return
    stop()
    if (url === playing) return
    const id = playId.current
    player.current.src = url
    setPlaying(url)
    void player.current.play().catch(() => {
      if (playId.current === id) {
        setPlaying('')
        setPlayerError('没能播放这段原声，请重试。')
      }
    })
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
      if (side === 'putian') setAnswer(data)
      else if (data.text) setDraft(data.text)
      else throw Error('没听清普通话，请再说一次或输入文字。')
      finish(id, side)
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
      const mic = await openMic(blob => void analyze(side, blob, id), msg => finish(id, side, msg))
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
    if (playing === urlFor(row.variants[0])) { stop(); return }
    clear('mandarin')
    setDraft(row.mandarin)
    play(urlFor(row.variants[0]))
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
    return <>
      <LineCollection key={row.key} row={row} clip={originals.putian} busy={!!pending}
        live={pending?.side === 'putian' && pending.phase === 'record'}
        record={() => pending ? recorder.current?.stop() : void begin('putian')}
        stop={stop} play={play} playing={playing}/>
      {row.variants.map((take, i) => {
        const detail = [take.dialect && take.accent, take.spelling, take.ageBand, take.note,
          take.usage === 'listen' && '含配乐 · 仅供对照'].filter(Boolean).join(' · ')
        return <div key={take.clip} className="take">
          <div><b lang={take.dialect ? 'cpx' : 'zh'}>{takeTitle(take)}</b>
            {detail && <small>{detail}</small>}<Origin take={take} /></div>
          {listen(take, '听' + row.mandarin + '的第' + (i+1) + '段原声' + (take.accent || ''))}
        </div>
      })}
    </>
  }
  function results() {
    if (personal) return <div className="candidates"><small>我的常用句 · 本机匹配</small>
      <div className="take"><b>{personal}</b><a className="origin" target="_blank" rel="noreferrer" href="/studio#phrases">管理常用句</a></div>
    </div>
    if (!answer) return null
    if (!answer.clips.length) return <p className="no-match">没听出对应的短句。可以放慢一点重录，或从下方选一句对照。</p>
    return <div className="candidates">
      <small>{answer.state === 'match' ? '普通话意思 · 短句匹配' : answer.state === 'hint'
        ? answer.clips.length > 1 ? '听不准是哪一餐，请对照两段原声' : '听不准，最接近这句 · 请核对原声'
        : '可能的说法 · 请核对原声'}</small>
      {answer.clips.map(id => {
        const take = takes.find(x => x.clip === id)
        const row = rows.find(r => r.key === take?.key)
        if (!row || !take) return null
        return <div className="take" key={id}>
          <div><b>{row.mandarin}</b><small>{[take.dialect, take.accent, take.spelling].filter(Boolean).join(' · ')}</small><Origin take={take} /></div>
          {listen(take, '对照原声 ' + row.mandarin)}
        </div>
      })}
    </div>
  }
  return <main className="shell short" id="short-desk">
    <header className="topbar">
      <a className="brand" href="#short-desk"><span className="brand-mark"><AudioLines aria-hidden size={24} /></span>莆声</a>
      <a href="#book">短句本</a>
      <a className="prior" href="/studio" target="_blank" rel="noreferrer">云端翻译与常用句</a>
    </header>
    <div className="masthead">
      <div className="coast" aria-hidden="true" />
      <div className="mast-copy">
        <h1>莆田话短句互译</h1>
        <p><LockKeyhole size={15} />只在本机处理{rows.length > 0 && '　' + rows.length + ' 个词句 · ' + takes.length + ' 段原声'}</p>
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
            <textarea ref={input} aria-label="普通话短句" placeholder="输入一句普通话，如「吃晚饭了吗？」"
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
              <p className="no-match">短句本还没有这句。可以改写，或在下方选一句。</p> : null}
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
      <div className="short-head">
        <h2 id="book-title">短句本</h2>
        <div role="group" aria-label="短句分类">{categories.map(c =>
          <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>)}</div>
      </div>
      <div className="sayings">{rows.filter(row => category === compare ? paired(row) : row.category === category).map(row =>
        <button key={row.key} className="saying" disabled={!!pending} onClick={() => choose(row)}>
          <span>{playing === urlFor(row.variants[0]) ? <AudioLines size={18}/> : <Play size={14}/>}</span>
          <strong>{row.mandarin}</strong>
          <small>{paired(row) ? '莆田 / 仙游' : row.variants[0].dialect} {row.variants.length > 1 && '· ' + row.variants.length + ' 段'}</small>
        </button>)}</div>
      <details><summary>关于这些原声 <ChevronDown size={14}/></summary>
        <p>原声来自多位作者的方言教学，仅供本机核对。口音与标音沿用各片标注。点作者名查看原片。配乐片段只供对照，补录保存在本机，核对前不参与识别。</p>
      </details>
    </section>
    </>}
  </main>
}
