import type { Sample } from './voice-match'

function phraseKey(text: string) {
  return text.normalize('NFKC').replace(/\s+/gu, '')
    .replace(/[。.]$/u, '').replace(/([吗呢])\?$/u, '$1')
}

export function recordingFor(text: string, samples: Sample[]): Blob | null {
  const key = phraseKey(text)
  if (!key) return null
  let newest: Sample | undefined
  for (const sample of samples) {
    if (sample.audio?.size && phraseKey(sample.text) === key &&
        (!newest || sample.added > newest.added)) newest = sample
  }
  return newest?.audio ?? null
}

export function isPutianVoice(voice: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>) {
  return voice.localService && (/^cpx(?:[-_]|$)/i.test(voice.lang) ||
    /莆(?:仙|田)[语語话話]|(?:pu[- ]?xian|putian)\b/i.test(voice.name))
}
