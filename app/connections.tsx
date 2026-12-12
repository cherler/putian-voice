'use client'
import { useEffect, useRef, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import type { Cloud, Credentials } from '../lib/device-credentials'
import type { RelayConnection, RouteChoice } from './relay-connection'

export type Engine = 'bailian' | 'local' | 'xfyun'
export type { Cloud, Credentials }
export type ServerStatus = { bailian: boolean; xfyun: boolean }
export function engineHeaders(
  engine: Cloud,
  keys: Credentials,
): Record<string, string> {
  if (engine === 'bailian' && keys.bailian)
    return {
      'x-voice-bailian': keys.bailian.key,
      'x-voice-region': keys.bailian.region,
      'x-voice-workspace': keys.bailian.workspace,
    }
  if (engine === 'xfyun' && keys.xfyun)
    return {
      'x-voice-xf-app': keys.xfyun.app,
      'x-voice-xf-key': keys.xfyun.key,
      'x-voice-xf-secret': keys.xfyun.secret,
    }
  return {}
}

type Props = {
  start: Cloud
  current: Credentials
  remembered: Record<Cloud, boolean>
  server: ServerStatus
  direct?: boolean
  relay?: RelayConnection
  onRelay: (provider: Cloud) => void
  onSave: (value: Credentials, provider: Cloud, remember: boolean) => Promise<void>
  onClose: () => void
}
export function Connections({
  start,
  current,
  remembered,
  server,
  direct = false,
  relay, onRelay,
  onSave,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tab, setTab] = useState<Cloud>(start)
  const [key, setKey] = useState(current.bailian?.key ?? ''),
    [region, setRegion] = useState(current.bailian?.region || 'cn-beijing')
  const [ws, setWs] = useState(current.bailian?.workspace || ''),
    [app, setApp] = useState(current.xfyun?.app ?? ''),
    [xfKey, setXfKey] = useState(current.xfyun?.key ?? ''),
    [secret, setSecret] = useState(current.xfyun?.secret ?? '')
  const [error, setError] = useState('')
  const [remember, setRemember] = useState(remembered)
  const [saving, setSaving] = useState(false)
  const [view, setView] = useState<RouteChoice | null>(null)
  const [code, setCode] = useState('')
  const showingRelay = !!relay && (view ?? relay.mode(tab, current)) === 'relay'
  const writing = useRef(false)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  function pasteXfyun(event: React.ClipboardEvent) {
    if (tab !== 'xfyun') return
    const text = event.clipboardData.getData('text/plain')
    const fields: Record<string, string> = {}
    const labels = /(?:^|\s)(app[ _]?id|api[ _]?(?:key|secret))(?:\s*[:：=]\s*|\s+)([a-z0-9_+./=-]{1,300})(?=\s|$)/gi
    for (const [, name, value] of text.matchAll(labels)) {
      fields[name.toLowerCase().replace(/[ _]/g, '')] = value
    }
    if (!fields.appid || !fields.apikey || !fields.apisecret) return
    event.preventDefault()
    setApp(fields.appid)
    setXfKey(fields.apikey)
    setSecret(fields.apisecret)
    setError('')
  }
  async function commit(next: Credentials, persist: boolean) {
    if (writing.current) return
    writing.current = true
    setSaving(true)
    setError('')
    try {
      await onSave(next, tab, persist)
    } catch {
      setError(persist
        ? '当前浏览器未能保存凭据。可以取消「在这台设备记住」，仅在本次使用。'
        : '设备上的凭据尚未更新。请检查浏览器是否允许本站使用本机存储，然后重试。')
    } finally {
      writing.current = false
      setSaving(false)
    }
  }
  function save(e: React.FormEvent) {
    e.preventDefault()
    const fields = tab === 'bailian' ? [key] : [app, xfKey, secret]
    if (
      fields.some((s) => !s.trim() || !/^[\x21-\x7e]{1,300}$/.test(s.trim()))
    ) {
      setError('请输入完整的密钥，检查是否包含空格或中文字符。')
      return
    }
    let workspace = ws.trim(),
      keyRegion = region
    if (
      tab === 'bailian' &&
      workspace &&
      !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspace)
    ) {
      try {
        const host = new URL(
          workspace.includes('://') ? workspace : 'https://' + workspace,
        )
        const match = host.hostname.match(
          /^([a-z0-9][a-z0-9-]{0,62})\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/,
        )
        if (
          !match ||
          host.protocol !== 'https:' ||
          host.username ||
          host.password ||
          host.port
        )
          throw Error()
        workspace = match[1]
        keyRegion = match[2]
      } catch {
        setError(
          '请填写业务空间 ID，或粘贴百炼控制台提供的北京／新加坡专属 API Host。',
        )
        return
      }
    }
    void commit(
      {
        ...current,
        [tab]:
          tab === 'bailian'
            ? { key: key.trim(), region: keyRegion, workspace }
            : { app: app.trim(), key: xfKey.trim(), secret: secret.trim() },
      },
      remember[tab],
    )
  }
  async function unlock(e: React.FormEvent) {
    e.preventDefault()
    if (!relay || writing.current) return
    writing.current = true; setSaving(true); setError('')
    try { await relay.unlock(code); setCode('') }
    catch (err) { setError(err instanceof Error ? err.message : '暂时无法验证口令。') }
    finally { writing.current = false; setSaving(false) }
  }
  return (
    <dialog
      className="connect-dialog"
      ref={dialog}
      onCancel={e => { if (saving) e.preventDefault(); else onClose() }}
      aria-labelledby="connect-title"
    >
      <div className="dialog-head">
        <h2 id="connect-title">语音服务设置</h2>
        <button aria-label="关闭设置" className="icon-btn" onClick={onClose} disabled={saving}>
          <X size={20} />
        </button>
      </div>
      <div className="provider-tabs" role="group" aria-label="选择服务商">
        {(['bailian', 'xfyun'] as const).map((id) => (
          <button
            key={id}
            disabled={saving}
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id)
              setView(null)
              setError('')
            }}
          >
            {id === 'bailian' ? '阿里云百炼' : '讯飞开放平台'}
          </button>
        ))}
      </div>
      {relay && <div className="route-choice" role="group" aria-label="凭据来源">
        {(['relay', 'direct'] as const).map(choice => <button type="button" key={choice} disabled={saving}
          aria-pressed={(showingRelay ? 'relay' : 'direct') === choice}
          onClick={() => { setView(choice); setError(''); setCode('') }}>
          {choice === 'relay' ? '服务器中转' : '个人密钥'}
        </button>)}
      </div>}
      {showingRelay && relay ? <div className="relay-config">
        <p>{relay.state === 'offline' ? '暂时连不上北京中转。' : !relay.status ? '正在检查北京中转…'
          : relay.status[tab] ? (tab === 'xfyun' ? '录音经北京 ECS 送往讯飞实时听写。' : '原句或录音经北京 ECS 送往百炼翻译。')
          : '服务器尚未配置' + (tab === 'xfyun' ? '讯飞' : '百炼') + '。'}</p>
        {relay.status && <p role="status">{relay.status.unlimited ? '已凭口令免限额 · 本标签页有效，最长 12 小时'
          : '今日公共额度剩余 ' + relay.status.remaining + ' / ' + relay.status.dailyLimit + ' 次，北京时间零点重置。'}</p>}
        {relay.status?.unlimited ? <button type="button" className="text-btn" onClick={relay.lock}>退出免限额</button>
          : relay.status?.passEnabled && <form onSubmit={unlock}>
            <label>免限额口令（可选）
              <input type="password" autoComplete="off" maxLength={128} value={code} onChange={e => setCode(e.target.value)} />
            </label>
            <button className="quiet" disabled={saving || !code.trim()} type="submit">验证口令</button>
          </form>}
        {error && <div className="error" role="alert">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="text-btn" disabled={saving} onClick={() => void relay.refresh()}>刷新状态</button>
          <button type="button" className="solid" disabled={saving || !relay.status?.[tab]} onClick={() => onRelay(tab)}>使用服务器中转</button>
        </div>
      </div> :
      <form onSubmit={save}>
        <fieldset disabled={saving} onPaste={pasteXfyun}>
        {tab === 'bailian' ? (
          <>
            <p>
              文字使用千问 Plus 翻译，录音直译使用千问 Omni。填写对应地域的百炼 Key，调用计入该账号。
            </p>
            <a
              href="https://help.aliyun.com/zh/model-studio/get-api-key"
              target="_blank"
              rel="noreferrer"
            >
              获取百炼 API Key <ExternalLink size={14} />
            </a>
            <label>
              API Key
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                required
                placeholder="sk-…"
              />
            </label>
            <label>
              密钥所属地域
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
              >
                <option value="cn-beijing">华北 2 · 北京</option>
                <option value="ap-southeast-1">新加坡</option>
              </select>
            </label>
            <details>
              <summary>使用业务空间专属域名</summary>
              <label>
                业务空间 ID 或 API Host
                <input
                  value={ws}
                  onChange={(e) => setWs(e.target.value)}
                  placeholder="llm-xxxx 或控制台的专属域名"
                  autoComplete="off"
                />
              </label>
              <small>
                可直接粘贴专属 API Host，地域会自动匹配。留空时使用所选地域的
                DashScope 域名。
              </small>
            </details>
          </>
        ) : (
          <>
            <p>
              在讯飞服务页选中你的应用，开通「{direct ? '实时语音转写大模型' : '录音文件转写大模型'}」并确认有可用时长。填入该应用的三项凭据即可听写莆田话。翻译成普通话还需接入百炼。
            </p>
            <a
              href={direct ? 'https://console.xfyun.cn/services/new_rta' : 'https://console.xfyun.cn/services/new_lfasr'}
              target="_blank"
              rel="noreferrer"
            >
              打开讯飞服务页 <ExternalLink size={14} />
            </a>
            <label>
              APPID
              <input
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="可将带名称的三项凭据一起粘贴"
                value={app}
                onChange={(e) => setApp(e.target.value)}
                required
              />
            </label>
            <label>
              APIKey
              <input
                type="password"
                autoComplete="off"
                value={xfKey}
                onChange={(e) => setXfKey(e.target.value)}
                required
              />
            </label>
            <label>
              APISecret
              <input
                type="password"
                autoComplete="off"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                required
              />
            </label>
          </>
        )}
        {server[tab] && (
          <p className="good-msg">服务端已配置此服务，可直接使用。</p>
        )}
        <label className="remember-option">
          <input type="checkbox" checked={remember[tab]}
            onChange={e => setRemember({ ...remember, [tab]: e.target.checked })} />
          在这台设备记住{tab === 'xfyun' ? '讯飞' : '百炼'}凭据
        </label>
        <p className="settings-note">
          {remember[tab]
            ? '此浏览器下次会自动载入，请只在自己的设备上启用。同源网页也可能访问本机保存的凭据。'
            : '仅在当前标签页使用，刷新后需重新填写。'}
          {direct ? '提交时直连所选服务商。' : '提交时经本站服务端调用所选平台。'}
        </p>
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <div className="dialog-actions">
          {(current[tab] || remembered[tab]) && (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                const next = { ...current }
                delete next[tab]
                void commit(next, false)
              }}
            >
              移除{tab === 'xfyun' ? '讯飞' : '百炼'}凭据
            </button>
          )}
          <button className="solid" type="submit">
            {saving ? '正在保存' : remember[tab] ? '保存到此设备' : '本次使用'}
          </button>
        </div>
        </fieldset>
      </form>}
    </dialog>
  )
}
