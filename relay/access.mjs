import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

const dayInBeijing = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10)
const digest = value => createHash('sha256').update(value).digest()
const lifetime = 12 * 3600000

export function createAccess({ code = '', limit = 60, usageFile, now = Date.now }) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw Error('公共日额度应为非负整数')
  let usage = { day: dayInBeijing(now()), used: 0 }
  try {
    const saved = JSON.parse(readFileSync(usageFile, 'utf8'))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(saved.day) || !Number.isSafeInteger(saved.used) || saved.used < 0)
      throw Error('公共额度记录异常')
    usage = saved
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  function today() {
    const day = dayInBeijing(now())
    return usage.day === day ? usage : { day, used: 0 }
  }
  // A single local process owns this ledger. Persist before starting a vendor call.
  function reserve() {
    const current = today()
    if (current.used >= limit) return false
    const next = { day: current.day, used: current.used + 1 }
    writeFileSync(usageFile + '.next', JSON.stringify(next), { mode: 0o600 })
    renameSync(usageFile + '.next', usageFile)
    usage = next
    return true
  }
  const sign = value => createHmac('sha256', code).update('pusheng-access-v1\n' + value).digest('base64url')
  function unlock(attempt) {
    if (!code || !timingSafeEqual(digest(attempt), digest(code))) return null
    const expiresAt = now() + lifetime
    const payload = expiresAt + '.' + randomBytes(18).toString('base64url')
    return { token: payload + '.' + sign(payload), expiresAt }
  }
  function accepts(token) {
    const match = /^(\d{13})\.([A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{43})$/.exec(token)
    if (!code || !match || Number(match[1]) <= now()) return false
    return timingSafeEqual(Buffer.from(match[3]), Buffer.from(sign(match[1] + '.' + match[2])))
  }
  return { reserve, unlock, accepts, status: () => ({
    dailyLimit: limit, remaining: Math.max(0, limit - today().used), passEnabled: !!code,
  }) }
}
