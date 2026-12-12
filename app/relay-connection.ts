'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Cloud, Credentials } from '../lib/device-credentials'
import { ecsCall, RelayError, type RelayStatus } from '../lib/ecs-voice'

export type RouteChoice = 'direct' | 'relay'
type Preferences = Partial<Record<Cloud, RouteChoice>>
const sessionKey = 'pusheng-relay-session-v1', preferenceKey = 'pusheng-voice-routes-v1'

export function useRelay(enabled: boolean, settingsOpen: boolean) {
  const [status, setStatus] = useState<RelayStatus | null>(null)
  const [state, setState] = useState<'checking' | 'online' | 'offline'>('checking')
  const [preferences, setPreferences] = useState<Preferences>({})
  const [token, setToken] = useState('')
  const current = useRef(''), revision = useRef(0)
  const useToken = useCallback((value: string) => {
    current.current = value; setToken(value)
    try {
      if (value) sessionStorage.setItem(sessionKey, value)
      else sessionStorage.removeItem(sessionKey)
    } catch { /* Still usable in this tab. */ }
  }, [])
  const refresh = useCallback(async () => {
    const id = ++revision.current
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000)
    try {
      const read = () => ecsCall<RelayStatus>('status', undefined, current.current, controller.signal)
      let health
      try { health = await read() }
      catch (error) {
        if (id !== revision.current || !(error instanceof RelayError) || error.code !== 'invalid_session') throw error
        useToken(''); health = await read()
      }
      if (!Number.isInteger(health.dailyLimit) || typeof health.bailian !== 'boolean' || typeof health.xfyun !== 'boolean')
        throw Error('中转状态无效')
      if (id === revision.current) { setStatus(health); setState('online') }
    } catch { if (id === revision.current) { setState('offline'); setStatus(null) } }
    finally { clearTimeout(timer) }
  }, [useToken])
  useEffect(() => {
    if (!enabled) return
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}')
      const selected: Preferences = {}
      for (const id of ['xfyun', 'bailian'] as const) {
        if (saved?.[id] === 'relay' || saved?.[id] === 'direct') selected[id] = saved[id]
      }
      setPreferences(selected)
      useToken(sessionStorage.getItem(sessionKey) || '')
    } catch { /* Optional storage. */ }
    void refresh()
    return () => { revision.current++ }
  }, [enabled, refresh, useToken])
  useEffect(() => { if (enabled && settingsOpen) void refresh() }, [enabled, settingsOpen, refresh])

  function choose(provider: Cloud, mode?: RouteChoice) {
    const next = { ...preferences, [provider]: mode }
    setPreferences(next)
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)) } catch { /* In-memory choice. */ }
  }
  function mode(provider: Cloud, keys: Credentials): RouteChoice {
    return preferences[provider] ?? (keys[provider] || !status?.[provider] ? 'direct' : 'relay')
  }
  async function unlock(code: string) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12000)
    try {
      const session = await ecsCall<{ token: string }>('unlock', code.trim(), '', controller.signal)
      useToken(session.token); await refresh()
    } finally { clearTimeout(timer) }
  }
  function lock() { useToken(''); void refresh() }
  return { status, state, token, refresh, choose, mode, unlock, lock }
}
export type RelayConnection = ReturnType<typeof useRelay>
