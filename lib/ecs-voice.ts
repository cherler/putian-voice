import type { Cloud } from './device-credentials'

const base = 'https://api.xiamimate.com/api/voice/'
export type RelayStatus = Record<Cloud, boolean> & {
  dailyLimit: number; remaining: number; unlimited: boolean; passEnabled: boolean
}
type Route = 'status' | 'unlock' | 'transcribe' | 'to-mandarin' | 'to-putian'
export class RelayError extends Error {
  code?: string
}
export async function ecsCall<T>(route: Route, body: string | Blob | undefined, token: string, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = 'Bearer ' + token
  if (body !== undefined) headers['Content-Type'] = typeof body === 'string' ? 'text/plain' : 'audio/wav'
  let response: Response
  try {
    response = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST', headers, body, signal,
      cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', redirect: 'error',
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw Error('暂时连不上北京中转，可稍后重试或使用自己的密钥。')
  }
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) {
    const detail = result as { error?: string; code?: string } | null
    const error = new RelayError(detail?.error || '语音中转暂时不可用，请稍后再试。')
    error.code = detail?.code
    throw error
  }
  return result as T
}
