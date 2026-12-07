const decoder = new TextDecoder()
export const maxWavBytes = 44 + 30 * 32000

/** @param {Uint8Array} bytes Output of the studio's 16 kHz mono PCM encoder. */
export function validVoiceWav(bytes) {
  if (bytes.length < 8044 || bytes.length > maxWavBytes || bytes.length % 2) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return decoder.decode(bytes.subarray(0, 4)) === 'RIFF' &&
    decoder.decode(bytes.subarray(8, 16)) === 'WAVEfmt ' &&
    decoder.decode(bytes.subarray(36, 40)) === 'data' &&
    view.getUint32(4, true) === bytes.length - 8 &&
    view.getUint32(16, true) === 16 && view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 && view.getUint32(24, true) === 16000 &&
    view.getUint32(28, true) === 32000 && view.getUint16(32, true) === 2 &&
    view.getUint16(34, true) === 16 && view.getUint32(40, true) === bytes.length - 44
}
