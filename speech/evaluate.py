"""Local regression and cross-video checks. Never upload audio or treat retrieval as ASR."""
import argparse
from collections import Counter
import json
from pathlib import Path

import numpy as np

from engine import Encoder, Index, Mandarin
from weights import check as verify_weights
from library import DATA, RATE, decode, load, sources, table, read_wav

# These are two third-party stories, not examples from the subtitle bank.
STORIES = ('5437480a2bd553180882aae4', '5437482a2bd553180882ab2f')


def evaluate_stories(enc, index):
    counts = {'full': Counter(), 'short': Counter()}
    for doc in STORIES:
        html, mp3 = (DATA/(doc+suffix) for suffix in ('.html', '.mp3'))
        if not html.exists() or not mp3.exists():
            continue
        lanes = json.JSONDecoder().raw_decode(html.read_text().split('lanes = ')[1])[0]
        rows = next(x['annotations'] for x in lanes if x['name'] == 'mandarin')
        track = decode(mp3)
        # Exclude the first 10 intervals (development) per speaker. Equal-size
        # 1.25 s windows test the duration gate separately from complete speech.
        for segment in rows[10:]:
            x = track[round(RATE*segment['begin']):round(RATE*segment['end'])]
            for label, piece in [('full', x), ('short', x[:20000])]:
                try:
                    counts[label][index.search(enc.extract(piece))['state']] += 1
                except ValueError:
                    counts[label]['insufficient'] += 1
    return counts


def held_out(examples, column, predict):
    """Refit centering on references only. Never put alternate cuts of a group in training."""
    known, absent = Counter(), Counter()
    for value in sorted({i[column] for i, _ in examples}):
        train = [(i, x) for i, x in examples if i[column] != value]
        if not train:
            continue
        bank = Index(train)
        available = {i['key'] for i, _ in train}
        for meta, x in examples:
            if meta[column] != value:
                continue
            state, guesses = predict(bank, x)
            if meta['key'] not in available:
                absent[state] += 1
            else:
                known[outcome(meta, state, guesses)] += 1
    return known, absent


def outcome(meta, state, guesses):
    return state + ('Right' if guesses[0] == meta['key'] else 'Wrong') if guesses else 'unknown'


def check(external=None):
    verify_weights()
    phrases, rows, media = load()
    encoder, mandarin = Encoder(), Mandarin()
    examples = [(meta, encoder.extract(w)) for meta, w in rows if meta['usage'] == 'index']
    index = Index(examples)
    mapping = {meta['clip']: meta['key'] for meta, _ in rows}

    def predict(ix, features):
        result = ix.search(features)
        return result['state'], [mapping[c] for c in result['clips']]

    out = {'phrases': len(phrases), 'takes': len(media), 'indexed': len(examples)}
    # Read encoded WAV back. Checks media pairing, NOT generalisation.
    correct = 0
    for meta, _ in examples:
        clip = meta['clip']
        state, keys = predict(index, encoder.extract(read_wav(media[clip])))
        correct += int(state == 'match' and keys == [mapping[clip]])
    out['roundTrip'] = correct
    out['crossVideoKnown'], out['crossVideoAbsent'] = held_out(examples, 'source', predict)
    out['crossGroupKnown'], out['crossGroupAbsent'] = held_out(examples, 'group', predict)
    indexed_groups = {i['group'] for i, _ in examples}
    out['listenOnly'] = Counter(outcome(i, *predict(index, encoder.extract(w))) for i, w in rows
                                if i['usage'] == 'listen' and i['group'] not in indexed_groups)
    out['outOfVocabulary'] = evaluate_stories(encoder, index)
    rng = np.random.default_rng(15)
    controls = Counter()
    for x in [np.zeros(RATE, dtype=np.float32), np.sin(np.arange(RATE)*.15).astype(np.float32),
              rng.normal(0, .08, RATE).astype(np.float32)]:
        try:
            controls[predict(index, encoder.extract(x))[0]] += 1
        except ValueError:
            controls['insufficient'] += 1
    out['controls'] = controls
    if (DATA/'mandarin.tsv').exists():
        _, tracks = sources()
        refs = []
        for r in table(DATA/'mandarin.tsv'):
            wav = tracks[r['source']][round(float(r['start'])*RATE):round(float(r['end'])*RATE)]
            refs.append({'expected': r['key'], 'heard': mandarin.transcribe(wav)})
        out['mandarin'] = refs
    if external:
        out['personalCheck'] = predict(index, encoder.extract(decode(external)))
    print(json.dumps(out, ensure_ascii=False, indent=2))
    assert correct == len(examples) and not controls['match'] and not controls['hint']


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--extra', type=Path, help='run a separate local recording through the frozen index')
    check(parser.parse_args().extra)
