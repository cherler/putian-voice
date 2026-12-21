"""Import explicitly aligned clips from the checked H3 index. Local use only."""
import csv
import hashlib
import io
import json
import re
import subprocess
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'work/speech'
H3 = ROOT.parent / 'xiamimate-h3-lab'
RATE = 16000


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def decode(path):
    raw = subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-i', str(path),
                                   '-map', '0:a:0', '-af', 'asetpts=N/SR/TB', '-ar', str(RATE), '-ac', '1', '-f', 's16le', '-'])
    return np.frombuffer(raw, dtype='<i2').astype('float32') / 32768


def wav_bytes(audio):
    out = io.BytesIO()
    with wave.open(out, 'wb') as f:
        f.setparams((1, 2, RATE, 0, 'NONE', ''))
        f.writeframes(np.rint(np.clip(audio * 32768, -32768, 32767)).astype('<i2').tobytes())
    return out.getvalue()


def read_wav(data):
    # Only accept the app's own uncompressed 16 kHz WAV envelope.
    if not (8044 <= len(data) <= RATE * 2 * 9 + 44 and data[36:40] == b'data'
            and int.from_bytes(data[4:8], 'little') + 8 == len(data)
            and int.from_bytes(data[40:44], 'little') + 44 == len(data) and len(data) % 2 == 0):
        raise ValueError('请录 0.25 到 9 秒的一句话。')
    with wave.open(io.BytesIO(data), 'rb') as f:
        if (f.getnchannels(), f.getsampwidth(), f.getframerate()) != (1, 2, RATE):
            raise ValueError('音频格式不对。')
        return np.frombuffer(f.readframes(f.getnframes()), dtype='<i2').astype('float32') / 32768


def table(path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        yield from csv.DictReader(f, delimiter='\t')


def sources(data=DATA, h3=H3):
    origins = json.loads((data / 'sources.json').read_text())
    index = json.loads((h3 / 'references/manual/index.json').read_text())['items']
    tracks, groups, seen = {}, {}, set()
    for key, source in origins.items():
        if (not re.fullmatch(r'[A-Za-z0-9_]+', key) or not re.fullmatch(r'[0-9]{15,22}', source['id'])
                or source['id'] in seen):
            raise ValueError('无效或重复的作品号')
        seen.add(source['id'])
        creator = source['creator']
        group = source.get('group', creator)
        if not group or groups.setdefault(creator, group) != group:
            raise ValueError('同一作者不能拆成不同的测试组 ' + creator)
        if source.get('usage', 'index') not in ('index', 'listen'):
            raise ValueError('未知录音用途 ' + key)
        url = 'https://www.douyin.com/video/' + source['id']
        row, = [r for r in index if r.get('url') == url and r.get('creator') == source['creator']]
        path = (h3 / row['local_path']).resolve()
        if not path.is_relative_to((h3 / 'references/manual/douyin').resolve()) or path.suffix != '.mp4':
            raise ValueError('无效的 H3 路径')
        if source['sha256'] != row['sha256'] or digest(path) != row['sha256']:
            raise ValueError('原片变化，请重新核对 ' + url)
        tracks[key] = decode(path)
    return origins, tracks


def annotation(row, origin):
    """Local reader slots describe a turn in a lesson, never a verified identity."""
    voice = row.get('voice') or 'a'
    roles = origin.get('voices', {'a': {}})
    if voice not in roles:
        raise ValueError('未标注的示范轮次 ' + row['source'])
    role = roles[voice]
    if (not (row['dialect'] and row['spelling']) or role) and not origin.get('basis', '').strip():
        raise ValueError('需补充原声或字幕依据 ' + row['source'])
    if role.get('ageBand') and not role.get('ageEvidence', '').strip():
        raise ValueError('年龄段须注明依据')
    return {'voice': voice, 'label': role.get('label', ''), 'accent': role.get('accent', ''),
            'ageBand': role.get('ageBand', ''), 'usage': origin.get('usage', 'index'),
            'group': origin.get('group', origin['creator'])}


def load(data=DATA, h3=H3):
    origins, tracks = sources(data, h3)
    phrases = {}
    for row in table(data / 'phrases.tsv'):
        key = row['key']
        if key in phrases or not re.fullmatch('[a-z0-9-]+', key) or not row['mandarin'].strip():
            raise ValueError('短句标识重复或无效 ' + key)
        phrases[key] = {**row, 'aliases': list(filter(None, row['aliases'].split('|'))), 'variants': []}
    samples, media, intervals, seen = [], {}, {}, set()
    for row in table(data / 'cuts.tsv'):
        src, key = row['source'], row['key']
        start, end = float(row['start']), float(row['end'])
        a, b = round(start * RATE), round(end * RATE)
        if not (0 <= a < b <= len(tracks[src]) and RATE // 4 <= b-a <= RATE*9):
            raise ValueError('检查起止点 ' + key)
        if any(lo < b and hi > a for lo, hi in intervals.setdefault(src, [])):
            raise ValueError('片段重叠 ' + key)
        intervals[src].append((a, b))
        audio = tracks[src][a:b].copy()
        peak = np.max(np.abs(audio))
        if peak < 0.005:
            raise ValueError('缺少录音 ' + key)
        checksum = hashlib.sha256(audio).digest()
        if checksum in seen:
            raise ValueError('重复录音 ' + key)
        seen.add(checksum)
        # Gentle edge fades for replay. No synthesis, no pitch or time changes.
        audio *= 0.86 / peak
        audio[:96] *= np.linspace(0, 1, 96)
        audio[-96:] *= np.linspace(1, 0, 96)
        clip_id = f"{src}-{a}"
        origin = origins[src]
        item = {**row, **annotation(row, origin), 'start': start, 'end': end, 'clip': clip_id, 'video': origin['id'],
                'creator': origin['creator'], 'title': origin['title'], 'mandarin': phrases[key]['mandarin'],
                'category': phrases[key]['category']}
        phrases[key]['variants'].append(item)
        media[clip_id] = wav_bytes(audio)
        samples.append((item, audio))
    if any(not any(i['usage'] == 'index' for i in p['variants']) for p in phrases.values()):
        raise ValueError('存在没有独立检索原声的短句')
    return list(phrases.values()), samples, media
