import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AudioLines, ArrowLeft, ArrowUpRight, ChevronRight, Mic, Search, Square, Upload, X } from 'lucide-react'
import { openMic, readClip, type Mic as Recorder, type Clip } from '../lib/voice-audio'
import { recordings, type Entry } from '../lib/book-recordings'
import catalog from './catalog.json'
import '../app/globals.css'
import './book.css'

type Phrase = typeof catalog[number]
const all = '全部'
const paired = '两地对读'
const categories = [all, paired, ...new Set(catalog.map(r => r.category))]
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s，。？！,.?!]/g, '')
const isPair = (r: Phrase) => ['莆田腔', '仙游腔'].every(a => r.variants.some(v => v.accent === a))
const terms = (r: Phrase) => [r.mandarin, ...r.aliases, ...r.variants.flatMap(v => [v.dialect, v.spelling])]
const areas = ['城厢', '荔城', '涵江', '秀屿', '仙游', '湄洲岛', '其他']
const bands = ['未满18岁', '18–39岁', '40–59岁', '60岁及以上']

function Player({ blob }: { blob: Blob }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.src = URL.createObjectURL(blob)
    return () => { el.pause(); URL.revokeObjectURL(el.src) }
  }, [blob])
  return <audio controls ref={ref} preload="metadata" onPlay={e => {
    for (const other of document.querySelectorAll('audio')) if (other !== e.currentTarget) other.pause()
  }}/>
}

function Collect({ row }: { row: Phrase }) {
  const [items, setItems] = useState<Entry[]>([])
  const [draft, setDraft] = useState<Clip>()
  const [mode, setMode] = useState<'ready'|'busy'|'live'>('ready')
  const [error, setError] = useState('')
  const [speaker, setSpeaker] = useState('')
  const [removing, setRemoving] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const mic = useRef<Recorder | null>(null)
  const active = useRef(false)
  const timer = useRef<number>(0)
  useEffect(() => {
    active.current = true
    recordings().then(setItems).catch(() => setError('请允许此浏览器使用本机存储。'))
    const stop = () => {
      clearTimeout(timer.current)
      mic.current?.cancel()
      mic.current = null
      setMode('ready')
    }
    window.addEventListener('pagehide', stop)
    return () => { active.current = false; stop(); window.removeEventListener('pagehide', stop) }
  }, [])
  const saved = items.filter(i => i.phrase === row.key)
  const people = [...new Map(items.map(i => [i.speaker, i])).values()].sort((a,b) => a.speaker-b.speaker)
  const person = people.find(p => p.speaker === Number(speaker))
  const next = (people.at(-1)?.speaker || 0) + 1

  function fail(message: string) { setError(message); setMode('ready') }
  async function prepare(file: Blob) {
    clearTimeout(timer.current)
    mic.current = null
    setMode('busy')
    setError('')
    try {
      const clip = await readClip(file)
      if (clip.seconds > 9) throw Error('请使用 9 秒以内的单句。')
      setDraft(clip)
      setMode('ready')
    } catch (e) { fail((e as Error).message) }
  }
  async function record() {
    if (mode === 'live') { mic.current?.stop(); return }
    document.querySelectorAll('audio').forEach(el => el.pause())
    setMode('busy')
    setError('')
    try {
      const rec = await openMic(prepare, fail)
      if (!active.current) { rec.cancel(); return }
      mic.current = rec
      timer.current = window.setTimeout(() => rec.stop(), 8500)
      setMode('live')
    } catch (e) { fail((e as Error).message) }
  }
  async function change(entry: Entry | string) {
    setMode('busy')
    setError('')
    try {
      setItems(await recordings(entry))
      setRemoving('')
      if (typeof entry !== 'string') setDraft(undefined)
      else setSpeaker('')
      setMode('ready')
    } catch { fail('未能更改录音，请检查浏览器存储。') }
  }
  return <details className="personal" open={saved.length > 0} onToggle={e => {
    if (!e.currentTarget.open) {
      mic.current?.cancel()
      clearTimeout(timer.current)
      if (mode === 'live') setMode('ready')
      e.currentTarget.querySelectorAll('audio').forEach(a => a.pause())
    }
  }}>
    <summary>补录同一句{saved.length ? ' · ' + saved.length + ' 段' : ''}</summary>
    <p>说一句「{row.mandarin}」。仅保存在此浏览器，清除站点数据后会丢失。</p>
    <div className="rec-actions">
      <button className="solid" onClick={record} disabled={mode === 'busy'}>
        {mode === 'live' ? <><Square size={14}/>结束录音</> : <><Mic size={16}/>录一遍</>}
      </button>
      <button className="quiet" onClick={() => input.current?.click()} disabled={mode !== 'ready'}><Upload size={15}/>导入音频</button>
      <input hidden type="file" accept="audio/*,.wav,.m4a" aria-label="导入补录" ref={input} onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void prepare(file)
      }}/>
    </div>
    {error && <p role="alert">{error}</p>}
    {draft && mode !== 'live' && <form key={draft.id} onSubmit={e => {
      e.preventDefault()
      const f = new FormData(e.currentTarget)
      if (mode !== 'ready' || !speaker || !f.has('consent')) return
      void change({ id: draft.id, speaker: Number(speaker), area: person?.area ?? String(f.get('area') || ''),
        age: person?.age ?? String(f.get('age') || ''), phrase: row.key, wav: draft.wav })
    }}>
      <Player blob={draft.wav}/>
      <div className="who">
        <label>说话人<select value={speaker} required onChange={e => setSpeaker(e.target.value)}>
          <option value="">匿名编号</option>
          {people.map(p => <option key={p.speaker} value={p.speaker}>第 {p.speaker} 号</option>)}
          <option value={next}>新增第 {next} 号</option>
        </select></label>
        {(['area','age'] as const).map(k => <label key={k + speaker}>{k === 'area' ? '口音' : '年龄段'}
          <select name={k} defaultValue={person?.[k] || ''} disabled={!!person}>
            <option value="">未标注</option>
            {(k === 'area' ? areas : bands).map(v => <option key={v}>{v}</option>)}
          </select>
        </label>)}
      </div>
      <label><input type="checkbox" required name="consent"/> 已确认意思，并获本人或监护人同意在此浏览器保存。</label>
      <div className="rec-actions"><button disabled={mode !== 'ready'} className="solid">保存补录</button>
        <button type="button" onClick={() => setDraft(undefined)}>放弃</button></div>
    </form>}
    {saved.map(t => <div key={t.id} className="saved">
      <strong>{['第 ' + t.speaker + ' 号',t.area,t.age].filter(Boolean).join(' · ')}</strong>
      {removing === t.id ? <><button onClick={() => setRemoving('')}>取消</button>
        <button onClick={() => change(t.id)}>确认删除</button></> : <button onClick={() => setRemoving(t.id)}>删除</button>}
      {mode !== 'live' && <Player blob={t.wav}/>}
    </div>)}
  </details>
}

function Reading({ row }: { row: Phrase }) {
  return <article className="reading" aria-label="方言读法">
    <div className="reading-title"><small>{row.category}{isPair(row) && '  /  两地对读'}</small>
      <h2>{row.mandarin}</h2>
    </div>
    <div className="sources">
      {row.variants.map((v,i) => <div key={v.video + v.start} className="source">
        <div>
          {v.dialect && <b lang="cpx">{v.dialect}</b>}
          {v.accent && <span>{v.accent}</span>}
          {!v.dialect && !v.accent && <b>示范 {i+1}</b>}
          {v.spelling && <p>{v.spelling}</p>}
          <small>{v.creator}</small>
        </div>
        <a href={'https://www.douyin.com/video/' + v.video} target="_blank" rel="noreferrer"
          aria-label={'查看' + v.creator + '原片，第 ' + v.start + ' 秒'}>
          <span>看原片 <ArrowUpRight size={14}/></span>
          <time>{Math.floor(v.start/60)}′{(v.start%60).toFixed(1).padStart(4,'0')}″</time>
        </a>
      </div>)}
    </div>
    <div className="reading-note">读音和写法沿用教学片标注。打开原片后，按标注时间收听。</div>
    <Collect key={row.key} row={row}/>
  </article>
}

function Book() {
  const [q, setQ] = useState('')
  const [group, setGroup] = useState(all)
  const [selection, setSelection] = useState(location.hash.slice(1))
  const query = normalize(q)
  const results = catalog.filter(row =>
    (group === all || (group === paired ? isPair(row) : row.category === group)) &&
    terms(row).some(t => normalize(t).includes(query)))
  const current = results.find(r => r.key === selection) ||
    results.find(r => terms(r).some(t => normalize(t) === query && query)) || results[0]
  useEffect(() => {
    history.replaceState(null, '', location.pathname + (current ? '#' + current.key : ''))
  }, [current])
  function select(key: string) {
    setSelection(key)
  }
  return <main className="shell lexicon">
    <header className="topbar">
      <a className="brand" href="./"><span className="brand-mark"><AudioLines aria-hidden size={24}/></span>莆声</a>
      <a href="./" className="back"><ArrowLeft size={16}/>回到翻译台</a>
    </header>
    <div className="masthead">
      <div className="coast" aria-hidden="true"/>
      <div className="mast-copy"><h1>莆田话短句本</h1>
        <p>{catalog.length} 个词句 · {catalog.filter(isPair).length} 组莆田腔与仙游腔对读</p></div>
    </div>
    <div className="book-grid">
      <section aria-label="查找词句">
        <div className="word-search">
          <Search size={19}/>
          <input aria-label="查找短句" placeholder="输入普通话、方言字或标音" value={q}
            onChange={e => {setQ(e.target.value);select('')}}/>
          {q && <button aria-label="清空搜索" onClick={() => {setQ('');select('')}}><X size={17}/></button>}
        </div>
        <nav aria-label="词句分类">{categories.map(k =>
          <button key={k} aria-pressed={group === k} onClick={() => {setGroup(k); setQ(''); select('')}}>{k}</button>)}</nav>
        {current ? <>
          <select className="pick-mobile" aria-label="选择词句" value={current.key} onChange={e => select(e.target.value)}>
            {results.map(r => <option key={r.key} value={r.key}>{r.mandarin}</option>)}
          </select>
          <div className="word-list">{results.map(r =>
            <button key={r.key} aria-pressed={current.key === r.key} onClick={() => select(r.key)}>
              {r.mandarin}<small>{r.variants.length} 段</small><ChevronRight size={15}/></button>)}</div>
        </> : <p role="status">这组里没找到。<button onClick={() => {setQ('');setGroup(all)}}>查看全部</button></p>}
      </section>
      {current && <Reading row={current}/>}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<Book/>)
