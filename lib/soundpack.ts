type Reading = { video: string; start: number }
export type AudioRow = { key: string; mandarin: string; variants: Reading[] }
export class Soundpack extends Map<string, Blob> {
  listenOnly = new Set<string>()
  mandarin = new Map<string, Blob>()
}

export function soundKey(key: string, v: Reading) {
  return key + ':' + v.video + ':' + Math.round(v.start * 16000)
}

// Only the exact mono PCM format written by library.wav_bytes is accepted.
// Never treat a file field as a URL or a user-supplied label.
function wav(text: unknown) {
  if (typeof text !== 'string' || text.length > 385000) throw Error()
  const bytes = Uint8Array.from(atob(text), ch => ch.charCodeAt(0))
  const v = new DataView(bytes.buffer)
  if (bytes.length < 8044 || bytes.length > 288044 || bytes.length % 2 ||
      v.getUint32(0) !== 0x52494646 || v.getUint32(4, true) !== bytes.length - 8 ||
      v.getUint32(8) !== 0x57415645 || v.getUint32(12) !== 0x666d7420 ||
      v.getUint32(16, true) !== 16 || v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 ||
      v.getUint32(24, true) !== 16000 || v.getUint32(28, true) !== 32000 ||
      v.getUint16(32, true) !== 2 || v.getUint16(34, true) !== 16 ||
      v.getUint32(36) !== 0x64617461 || v.getUint32(40, true) !== bytes.length - 44) throw Error()
  return new Blob([bytes], { type: 'audio/wav' })
}

export async function readSoundpack(file: Blob, rows: AudioRow[]): Promise<Soundpack> {
  if (file.size > 32 * 1024 * 1024) throw Error()
  const data = JSON.parse(await file.text())
  if (data?.version !== 'pusheng-1' || !data.samples || typeof data.samples !== 'object') throw Error()
  const matches = new Soundpack()
  const excluded = new Set(Array.isArray(data.listenOnly) ? data.listenOnly : [])
  for (const row of rows) {
    const zh = 'zh:' + row.key + ':' + row.mandarin
    if (Object.hasOwn(data.samples, zh)) matches.mandarin.set(row.key, wav(data.samples[zh]))
    for (const item of row.variants) {
      const key = soundKey(row.key, item)
      if (Object.hasOwn(data.samples, key)) matches.set(key, wav(data.samples[key]))
      if (excluded.has(key)) matches.listenOnly.add(key)
    }
  }
  if (!matches.size) throw Error()
  return matches
}
