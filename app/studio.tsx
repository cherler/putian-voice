'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, BookOpen, Plus, Settings2, Trash2, X } from 'lucide-react'
import { Connections, type ServerStatus } from './connections'
import { useRelay } from './relay-connection'
import { TranslationPanel, type PanelActions } from './translation-panel'
import { forgetCredential, readRemembered, rememberCredential, type Cloud, type Credentials } from '../lib/device-credentials'
import { erasePhrase, readSamples } from '../lib/phrase-store'
import type { Sample } from '../lib/voice-match'
import type { TargetLanguage, translateDirect } from '../lib/voice-service'

const providers: Cloud[] = ['xfyun', 'bailian']
const emptyFlags = { bailian: false, xfyun: false }

function replaceService(keys: Credentials, provider: Cloud, source: Credentials): Credentials {
  const next = { ...keys }
  if (provider === 'xfyun' && source.xfyun) next.xfyun = source.xfyun
  else if (provider === 'bailian' && source.bailian) next.bailian = source.bailian
  else delete next[provider]
  return next
}

export default function Studio({ directBailian }: { directBailian?: typeof translateDirect } = {}) {
  const pages = !!directBailian
  const [settings, setSettings] = useState<Cloud | null>(null)
  const relay = useRelay(pages, settings !== null)
  const [accounts, setAccounts] = useState({
    keys: {} as Credentials, remembered: emptyFlags, ready: false,
  })
  const [server, setServer] = useState<ServerStatus>(emptyFlags)
  const [notice, setNotice] = useState('')
  const [samples, setSamples] = useState<Sample[]>([])
  const [storeError, setStoreError] = useState('')
  const [remove, setRemove] = useState('')
  const forward = useRef<PanelActions>(null), backward = useRef<PanelActions>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const revisions = useRef({ xfyun: 0, bailian: 0 })
  const [recordingSide, setRecordingSide] = useState<TargetLanguage | null>(null)
  const micOwner = useRef<TargetLanguage | null>(null)

  const takeMic = useCallback((side: TargetLanguage) => {
    if (micOwner.current) return false
    micOwner.current = side
    setRecordingSide(side)
    return true
  }, [])
  const releaseMic = useCallback((side: TargetLanguage) => {
    if (micOwner.current !== side) return
    micOwner.current = null
    setRecordingSide(null)
  }, [])

  useEffect(() => {
    let active = true
    if (!pages) {
      fetch('/api/voice/status', { cache: 'no-store' }).then(r => r.json() as Promise<ServerStatus>)
        .then(s => { if (active) setServer({ bailian: s.bailian === true, xfyun: s.xfyun === true }) })
        .catch(() => {})
    }
    readSamples().then(value => { if (active) setSamples(value) })
      .catch(() => { if (active) setStoreError('当前浏览器无法读取常用句，请允许本站使用本机存储。') })
    async function load(provider?: Cloud) {
      const ids = provider ? [provider] : providers
      for (const id of ids) revisions.current[id]++
      const requested = { ...revisions.current }
      const stillCurrent = (id: Cloud) => requested[id] === revisions.current[id]
      try {
        const { saved, unreadable } = await readRemembered()
        const current = ids.filter(stillCurrent)
        if (!active || !current.length) return
        setAccounts(previous => {
          let keys = previous.keys
          const remembered = { ...previous.remembered }
          for (const id of current) {
            if (previous.keys[id] && !previous.remembered[id]) continue
            keys = replaceService(keys, id, saved)
            remembered[id] = !!saved[id] || unreadable.includes(id)
          }
          return { keys, remembered, ready: true }
        })
        const damaged = unreadable.filter(id => current.includes(id))
        if (damaged.length) {
          const names = damaged.map(id => id === 'xfyun' ? '讯飞' : '百炼').join('、')
          setNotice('未能读取已保存的' + names + '凭据。可在接入设置中重新填写或移除。')
        }
        if (provider) {
          forward.current?.credentialsChanged(provider)
          backward.current?.credentialsChanged(provider)
        }
      } catch {
        if (active && ids.some(stillCurrent)) {
          setAccounts(prev => ({ ...prev, ready: true }))
          setNotice('未能读取设备上保存的凭据，仍可在本次使用中填写。')
        }
      }
    }
    // Only the service name is signalled. Each tab reads the committed local record.
    let updates: BroadcastChannel | null = null
    try {
      if (typeof BroadcastChannel === 'function') updates = new BroadcastChannel('pusheng-credentials-v1')
    } catch { /* Storage restrictions can disable cross-tab updates. */ }
    channel.current = updates
    if (updates) updates.onmessage = event => {
      if (providers.includes(event.data)) void load(event.data)
    }
    void load()
    const hide = () => {
      for (const id of providers) revisions.current[id]++
      setSettings(null)
      setAccounts({ keys: {}, remembered: emptyFlags, ready: false })
    }
    const show = (event: PageTransitionEvent) => { if (event.persisted) void load() }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    return () => {
      active = false
      channel.current = null
      updates?.close()
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
    }
  }, [pages])

  async function saveAccount(next: Credentials, provider: Cloud, remember: boolean) {
    const wasSaved = accounts.remembered[provider]
    if (remember) await rememberCredential(provider, next)
    else if (wasSaved) await forgetCredential(provider)
    revisions.current[provider]++
    if (pages) relay.choose(provider, next[provider] ? 'direct' : undefined)
    if (JSON.stringify(accounts.keys[provider]) !== JSON.stringify(next[provider]) ||
        (pages && next[provider] && relay.mode(provider, accounts.keys) === 'relay')) {
      forward.current?.credentialsChanged(provider)
      backward.current?.credentialsChanged(provider)
    }
    setAccounts(prev => ({
      keys: replaceService(prev.keys, provider, next), ready: true,
      remembered: { ...prev.remembered, [provider]: remember },
    }))
    if (remember || wasSaved) channel.current?.postMessage(provider)
    setSettings(null)
    const name = provider === 'xfyun' ? '讯飞' : '百炼'
    setNotice(!next[provider] ? '已移除' + name + '凭据。'
      : remember ? '此浏览器已记住' + name + '凭据。' : name + '凭据已在本页启用。')
  }

  async function deletePhrase(text: string) {
    try {
      await erasePhrase(text)
      setSamples(await readSamples())
      setRemove('')
    } catch { setStoreError('删除失败，请重试。') }
  }

  const terms = [...new Set([...samples].sort((a, b) => b.added - a.added).map(s => s.text))]
  const activeKeys = { ...accounts.keys }, activeServer = { ...server }
  if (pages) for (const id of providers) {
    if (relay.mode(id, accounts.keys) === 'relay') {
      delete activeKeys[id]
      activeServer[id] = !!relay.status?.[id]
    }
  }
  function selectRelay(provider: Cloud) {
    forward.current?.credentialsChanged(provider)
    backward.current?.credentialsChanged(provider)
    relay.choose(provider, 'relay')
    setSettings(null)
    setNotice((provider === 'xfyun' ? '讯飞' : '百炼') + '已切换到北京中转。')
  }
  const shared = {
    directBailian, keys: activeKeys, server: activeServer, relayToken: relay.token,
    checkingRelay: pages && relay.state === 'checking', settingsReady: accounts.ready,
    openSettings: setSettings, samples, setSamples, storeError, setStoreError, takeMic, releaseMic,
  }
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="#desk" aria-label="莆声翻译台">
          <span className="brand-mark"><AudioLines aria-hidden size={24} /></span>莆声
        </a>
        <nav aria-label="主导航">
          <a href="#desk" aria-current="page">翻译台</a>
          {pages && <a className="book-link" href={location.pathname.endsWith('/studio') ? '/#book' : './book.html'}
            target="_blank" rel="noreferrer">短句互译</a>}
          <a href="#phrases">常用句</a>
        </nav>
        <button className="quiet settings" disabled={!accounts.ready} onClick={() => setSettings('xfyun')}>
          <Settings2 size={16} />接入设置
        </button>
      </header>
      <section className="masthead" aria-labelledby="page-title">
        <div className="coast" aria-hidden="true" />
        <div className="mast-copy">
          <h1 id="page-title">莆田话互译实验</h1>
          <p>莆田话可能听错。请核对原声和听写，译文仅供参考。</p>
          <nav className="direction-links" aria-label="跳到翻译方向">
            <a href="#to-mandarin">说莆田话</a><a href="#to-putian">说普通话</a>
          </nav>
        </div>
      </section>
      {notice && <p className="notice" role="status">{notice}</p>}
      <div className="duplex" id="desk">
        <TranslationPanel {...shared} ref={forward} direction="mandarin" otherMicBusy={recordingSide === 'putian'}
          quietOther={() => backward.current?.silence()} />
        <TranslationPanel {...shared} ref={backward} direction="putian" otherMicBusy={recordingSide === 'mandarin'}
          quietOther={() => forward.current?.silence()} />
      </div>
      <section
        className="phrasebook"
        id="phrases"
        aria-labelledby="phrase-title"
      >
        <div className="book-head">
          <span className="book-mark">
            <BookOpen size={21} />
          </span>
          <div>
            <h2 id="phrase-title">我的常用句</h2>
            <p>
              {terms.length
                ? terms.length + ' 句 · 存在此浏览器'
                : '保存你确认过的意思，可选择留下原声。'}
            </p>
          </div>
          <button className="quiet" onClick={() => forward.current?.teach()}>
            <Plus size={16} />
            教一句
          </button>
        </div>
        {storeError && (
          <p className="error" role="alert">
            {storeError}
          </p>
        )}
        {terms.length > 0 && (
          <ul>
            {terms.map((text) => (
              <li key={text}>
                <div>
                  <strong>{text}</strong>
                  <small>
                    {samples.filter((s) => s.text === text).length} 条录音特征
                  </small>
                </div>
                {remove === text ? (
                  <>
                    <button
                      className="text-btn danger"
                      onClick={() => deletePhrase(text)}
                    >
                      确认删除
                    </button>
                    <button
                      className="icon-btn"
                      aria-label="取消删除"
                      onClick={() => setRemove('')}
                    >
                      <X size={15} />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="text-btn"
                      onClick={() => {
                        forward.current?.teach(text, true)
                      }}
                    >
                      补录
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={'删除' + text}
                      onClick={() => setRemove(text)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {settings && <Connections start={settings} current={accounts.keys} remembered={accounts.remembered}
        server={server} direct={pages} relay={pages ? relay : undefined} onRelay={selectRelay}
        onClose={() => setSettings(null)} onSave={saveAccount} />}
    </main>
  )
}
