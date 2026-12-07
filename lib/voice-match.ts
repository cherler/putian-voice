// A speaker-dependent template matcher for short phrases. It never invents a label.
const N = 512,
  MEL = 22,
  D = 13,
  HOP = 240
const bins = Array.from({ length: MEL + 2 }, (_, i) =>
  Math.floor(
    ((N + 1) * 700 * (Math.pow(1 + 7600 / 700, i / (MEL + 1)) - 1)) / 16000,
  ),
)
const windowing = Float64Array.from(
  { length: 400 },
  (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / 399),
)
const cosine = Array.from({ length: D - 1 }, (_, k) =>
  Float64Array.from({ length: MEL }, (_, m) =>
    Math.cos((Math.PI * (k + 1) * (m + 0.5)) / MEL),
  ),
)
export type Voiceprint = { frames: Int8Array; seconds: number }
export type Sample = {
  id: string
  text: string
  print: Voiceprint
  added: number
  audio?: Blob
}

function spectrum(re: Float64Array) {
  const im = new Float64Array(N)
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [re[i], re[j]] = [re[j], re[i]]
  }
  for (let len = 2; len <= N; len *= 2) {
    const angle = (-2 * Math.PI) / len,
      wr = Math.cos(angle),
      wi = Math.sin(angle)
    for (let i = 0; i < N; i += len) {
      let ar = 1,
        ai = 0
      for (let j = 0; j < len / 2; j++) {
        const a = i + j,
          b = a + len / 2,
          br = re[b] * ar - im[b] * ai,
          bi = re[b] * ai + im[b] * ar
        re[b] = re[a] - br
        im[b] = im[a] - bi
        re[a] += br
        im[a] += bi
        const next = ar * wr - ai * wi
        ai = ar * wi + ai * wr
        ar = next
      }
    }
  }
  return re.slice(0, N / 2 + 1).map((v, i) => v * v + im[i] * im[i])
}

export function fingerprint(samples: Float32Array): Voiceprint {
  const energy: number[] = []
  for (let pos = 0; pos + 400 <= samples.length; pos += HOP) {
    let e = 0
    for (let j = 0; j < 400; j++) e += samples[pos + j] ** 2
    energy.push(Math.sqrt(e / 400))
  }
  const peak = Math.max(0, ...energy),
    gate = Math.max(0.001, peak * 0.07)
  const first = energy.findIndex((e) => e >= gate)
  let last = energy.length - 1
  while (last >= first && energy[last] < gate) last--
  if (first < 0 || last - first < 5)
    throw Error('有效声音太短，请靠近麦克风完整说一句。')
  const seconds = ((last - first) * HOP + 400) / 16000
  if (seconds > 9)
    throw Error('本机常用句适合九秒以内的短句。长录音可以使用百炼自由翻译。')
  const n = Math.min(150, last - first + 1),
    frames = new Int8Array(n * D)
  for (let t = 0; t < n; t++) {
    const frame = first + Math.round((t * (last - first)) / (n - 1)),
      pos = frame * HOP
    const input = new Float64Array(N)
    for (let j = 0; j < 400; j++)
      input[j] =
        (samples[pos + j] - 0.95 * (samples[pos + j - 1] ?? 0)) * windowing[j]
    const power = spectrum(input)
    const mel = Array.from({ length: MEL }, (_, m) => {
      let e = 0
      for (let k = bins[m]; k < bins[m + 1]; k++)
        e += (power[k] * (k - bins[m])) / (bins[m + 1] - bins[m])
      for (let k = bins[m + 1]; k < bins[m + 2]; k++)
        e += (power[k] * (bins[m + 2] - k)) / (bins[m + 2] - bins[m + 1])
      return Math.log(Math.max(e, 1e-9))
    })
    const v = cosine.map((row) =>
      mel.reduce((sum, x, i) => sum + x * row[i], 0),
    )
    const norm = Math.hypot(...v) || 1
    for (let j = 0; j < D - 1; j++)
      frames[t * D + j] = Math.round((v[j] / norm) * 120)
    frames[t * D + D - 1] = Math.round(100 * Math.sqrt(energy[frame] / peak))
  }
  return { frames, seconds }
}

export function distance(a: Voiceprint, b: Voiceprint) {
  const ratio = a.seconds / b.seconds
  if (ratio < 0.53 || ratio > 1.9) return Infinity
  const n = a.frames.length / D,
    m = b.frames.length / D
  let prev = new Float64Array(m + 1).fill(Infinity),
    next = new Float64Array(m + 1)
  prev[0] = 0
  for (let i = 1; i <= n; i++) {
    next.fill(Infinity)
    const lo = Math.max(1, Math.floor((i / n - 0.27) * m)),
      hi = Math.min(m, Math.ceil((i / n + 0.27) * m))
    for (let j = lo; j <= hi; j++) {
      const p = (i - 1) * D,
        q = (j - 1) * D
      let square = 0
      for (let k = 0; k < D - 1; k++)
        square += (a.frames[p + k] - b.frames[q + k]) ** 2
      const cost =
        square / (2 * 120 * 120) +
        (0.18 * Math.abs(a.frames[p + D - 1] - b.frames[q + D - 1])) / 100
      next[j] = Math.min(
        prev[j - 1] + 2 * cost,
        prev[j] + cost + 0.025,
        next[j - 1] + cost + 0.025,
      )
    }
    ;[prev, next] = [next, prev]
  }
  return prev[m] / (m + n) + 0.045 * Math.abs(Math.log(ratio))
}

export function nearest(print: Voiceprint, samples: Sample[]) {
  const scores = new Map<string, number>()
  for (const sample of samples) {
    const score = distance(print, sample.print)
    if (score < (scores.get(sample.text) ?? Infinity))
      scores.set(sample.text, score)
  }
  const ranked = [...scores].sort((a, b) => a[1] - b[1])
  const first = ranked[0],
    second = ranked[1]
  if (!first || first[1] > 0.125 || (second && second[1] - first[1] < 0.028))
    return null
  return first[0]
}
