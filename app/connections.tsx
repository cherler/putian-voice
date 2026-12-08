'use client'
import { useEffect, useRef, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'

export type Engine = 'bailian' | 'local' | 'xfyun'
export type Cloud = 'bailian' | 'xfyun'
export type Credentials = {
  bailian?: { key: string; region: string; workspace: string }
  xfyun?: { app: string; key: string; secret: string }
}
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
  server: ServerStatus
  direct?: boolean
  onSave: (value: Credentials, provider: Cloud) => void
  onClose: () => void
}
export function Connections({
  start,
  current,
  server,
  direct = false,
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
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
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
    onSave(
      {
        ...current,
        [tab]:
          tab === 'bailian'
            ? { key: key.trim(), region: keyRegion, workspace }
            : { app: app.trim(), key: xfKey.trim(), secret: secret.trim() },
      },
      tab,
    )
  }
  return (
    <dialog
      className="connect-dialog"
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="connect-title"
    >
      <div className="dialog-head">
        <h2 id="connect-title">语音服务设置</h2>
        <button aria-label="关闭设置" className="icon-btn" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className="provider-tabs" role="group" aria-label="选择服务商">
        {(['bailian', 'xfyun'] as const).map((id) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id)
              setError('')
            }}
          >
            {id === 'bailian' ? '阿里云百炼' : '讯飞开放平台'}
          </button>
        ))}
      </div>
      <form onSubmit={save}>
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
        <p className="settings-note">
          {direct
            ? (tab === 'xfyun' ? '浏览器在本机用 APISecret 签名，提交时直连讯飞。' : '提交时，浏览器把原句和 Key 直接发给阿里云。') + '密钥只在当前标签页内存中使用，刷新即清除。'
            : '密钥只在当前标签页内存中使用，刷新即清除。提交时经本站服务端调用所选平台，计入对应账号。'}
        </p>
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <div className="dialog-actions">
          {current[tab] && (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                const next = { ...current }
                delete next[tab]
                onSave(next, tab)
              }}
            >
              移除本页密钥
            </button>
          )}
          <button className="solid" type="submit">
            本次使用
          </button>
        </div>
      </form>
    </dialog>
  )
}
