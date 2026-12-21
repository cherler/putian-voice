import { useState } from 'react'
import { storeSample } from '../lib/phrase-store'
import { fingerprint } from '../lib/voice-match'
import type { Clip } from '../lib/voice-audio'

export function RememberLine({ clip, onSave }: {clip: Clip, onSave: (text: string) => void}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <details className="remember">
    <summary>教莆声记住这句</summary>
    <form onSubmit={async event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const text = String(form.get('meaning') || '').trim()
      if (!text || busy) return
      setBusy(true)
      setError('')
      try {
        await storeSample({ id: clip.id, text, print: fingerprint(clip.samples),
          ...(form.has('saveAudio') ? { audio: clip.wav } : {}) })
        onSave(text)
      } catch {
        setError('未能保存在这个浏览器，请检查声音和本机存储设置。')
      } finally { setBusy(false) }
    }}>
      <label>这段录音的普通话意思
        <input type="text" name="meaning" required maxLength={100} placeholder="填入你确认过的意思"/>
      </label>
      <label><input type="checkbox" name="saveAudio" /> 也保留原声，用于反向播放</label>
      <button className="quiet" disabled={busy}>存在此浏览器</button>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  </details>
}
