import { useEffect, useState } from 'react'
import { Mic, Square, Volume2, Pause } from 'lucide-react'
import type { Phrase } from '../lib/phrase-lookup'
import type { Clip } from '../lib/voice-audio'

type Recording = { id: string, phrase: string, speaker: number, area: string, band: string }
type Collection = { rows: Recording[], areas: string[], bands: string[] }
const root = '/local/collection'
const headers = { 'X-Pusheng': '1' }

type Props = {
  row: Phrase
  clip?: Clip & { url: string }
  busy: boolean
  live: boolean
  record: () => void
  play: (url: string) => void
  stop: () => void
  playing: string
}

export function LineCollection({ row, clip, busy, live, record, play, stop, playing }: Props) {
  const [data, setData] = useState<Collection>()
  const [speaker, setSpeaker] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState('')
  const [saved, setSaved] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(root, { signal: ctrl.signal }).then(async res => {
      if (!res.ok) throw Error()
      setData(await res.json())
    }).catch(() => { if (!ctrl.signal.aborted) setError('无法读取本机补录。') })
    return () => ctrl.abort()
  }, [])
  if (!data) return error ? <p role="alert">{error}</p> : null

  const voices = Array.from(new Set(data.rows.map(r => r.speaker))).sort((a, b) => a-b)
  const previous = data.rows.find(r => String(r.speaker) === speaker)
  const next = Array.from({ length: voices.length + 1 }, (_, i) => i + 1).find(i => !voices.includes(i))
  const takes = data.rows.filter(r => r.phrase === row.key)
  async function change(url: string, init: RequestInit) {
    stop()
    setError('')
    setWorking(true)
    try {
      const res = await fetch(url, init)
      const result = await res.json() as Collection & { error?: string }
      if (!res.ok) { setError(result.error || '未能保存更改，请刷新。'); return }
      setData(result)
      setDeleting('')
      if (init.method === 'POST') setSaved(clip?.id || '')
      else { setSaved(''); setSpeaker('') }
    } catch { setError('请检查本机服务。') }
    finally { setWorking(false) }
  }

  return <details className="remember collect" onToggle={e => {
    if (!e.currentTarget.open && playing.startsWith(root)) stop()
  }}>
    <summary>补录同一句{takes.length > 0 && ' · 本机 ' + takes.length + ' 段'}</summary>
    <p>用自己的口音说「{row.mandarin}」。也可以用“导入莆田话”选录音。仅存此电脑，待核对，不自动用于识别。</p>
    <div className="collect-actions">
      <button className="quiet" disabled={working || (busy && !live)} onClick={record}>
        {live ? <Square size={14}/> : <Mic size={16}/>}{live ? '结束录音' : '录一遍'}
      </button>
      {clip && <button className="quiet" disabled={busy || working} onClick={() => play(clip.url)}>
        {playing === clip.url ? '暂停' : '核对当前录音'} · {clip.seconds.toFixed(1)} 秒
      </button>}
    </div>
    {clip && !busy && (saved === clip.id ? <p role="status">已存入本机补录。</p> :
      <form key={clip.id} onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const query = new URLSearchParams({ phrase: row.key, speaker,
          area: previous?.area ?? String(form.get('area') || ''),
          band: previous?.band ?? String(form.get('band') || ''),
          consent: String(form.get('consent') || '') })
        void change(root + '?' + query, { method: 'POST', headers: { ...headers, 'Content-Type': 'audio/wav' }, body: clip.wav })
      }}>
        <label>说话人 · 同一人沿用编号
          <select value={speaker} required onChange={e => setSpeaker(e.target.value)}>
            <option value="">选择匿名编号</option>
            {voices.map(v => <option key={v} value={v}>第 {v} 号</option>)}
            {next && next <= 999 && <option value={next}>新增第 {next} 号</option>}
          </select>
        </label>
        <div className="collect-fields" key={speaker}>
          <label>口音<select name="area" defaultValue={previous?.area ?? ''} disabled={!!previous}>
            {data.areas.map(a => <option key={a} value={a}>{a || '未标注'}</option>)}
          </select></label>
          <label>年龄段<select name="band" defaultValue={previous?.band ?? ''} disabled={!!previous}>
            {data.bands.map(a => <option key={a} value={a}>{a || '未标注'}</option>)}
          </select></label>
        </div>
        <label><input type="checkbox" name="consent" value="yes" required /> 已获同意在本机保存原声，确认说的是「{row.mandarin}」。未成年人需监护人同意。</label>
        <button className="quiet" disabled={working}>保存这段补录</button>
      </form>)}
    {error && <p role="alert" className="error">{error}</p>}
    {takes.map(t => {
      const url = root + '/' + t.id
      return <div className="own-take" key={t.id}>
        <button disabled={working || busy} onClick={() => play(url)}>
          {playing === url ? <Pause size={16}/> : <Volume2 size={16}/>}
          {['第 ' + t.speaker + ' 号', t.area, t.band].filter(Boolean).join(' · ')}
        </button>
        {deleting === t.id ? <>
          <button disabled={working} onClick={() => setDeleting('')}>取消</button>
          <button disabled={working} onClick={() => void change(url, { method: 'DELETE', headers })}>确认删除</button>
        </> : <button disabled={working} onClick={() => setDeleting(t.id)}>删除</button>}
      </div>
    })}
  </details>
}
