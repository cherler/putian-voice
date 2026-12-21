"""Local listening bundle. No personal audio. Never publish this file."""
import base64
import json
from library import DATA, load, wav_bytes
from mandarin_voice import pronounce
import io
import wave
import numpy as np


def bundle(phrases, media, bilingual=False):
    samples = {}
    listen_only = []
    for row in phrases:
        if bilingual:
            with wave.open(io.BytesIO(pronounce(row['mandarin'])), 'rb') as wav:
                pcm = np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2') / 32768
            key = 'zh:' + row['key'] + ':' + row['mandarin']
            samples[key] = base64.b64encode(wav_bytes(pcm)).decode('ascii')
        for v in row['variants']:
            key = f"{row['key']}:{v['video']}:{round(v['start'] * 16000)}"
            if key in samples:
                raise ValueError('重复的切片起点')
            samples[key] = base64.b64encode(media[v['clip']]).decode('ascii')
            if v['usage'] == 'listen':
                listen_only.append(key)
    return json.dumps({'version': 'pusheng-1', 'samples': samples, 'listenOnly': listen_only},
                      separators=(',', ':')).encode('ascii')


if __name__ == '__main__':
    phrases, _, media = load()
    path = DATA / '莆声原声.pusheng'
    tmp = path.with_suffix('.pusheng.tmp')
    payload = bundle(phrases, media, bilingual=True)
    if len(payload) > 32 * 1024**2:
        raise ValueError('原声包超过网页上限')
    with tmp.open('wb') as file:
        tmp.chmod(0o600)
        file.write(payload)
    tmp.replace(path)
    print(path, len(media), '段方言，', len(phrases), '段普通话，仅供本机验证')
