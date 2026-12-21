"""Closed-vocabulary speech retrieval. Neither direction requires an external API."""
import numpy as np
import torch
from transformers import HubertModel
from library import DATA, RATE
import meal_check


def segment(samples):
    # Keep an onset margin for unvoiced syllables. Trim outer quiet only.
    n = len(samples) // 160
    if n < 25:
        raise ValueError('录音太短。')
    x = samples.copy()
    x -= x.mean()
    rms = np.sqrt((x[:160*n].reshape(n, 160)**2).mean(1))
    top = np.percentile(rms, 98)
    active = np.flatnonzero(rms > max(0.003, top * .12))
    if len(active) < 10 or top < .004:
        raise ValueError('没听清，请靠近麦克风再说一遍。')
    # Stationary noise can be loud and still have no speech envelope.
    if np.percentile(rms, 15) > top * .55:
        raise ValueError('声音太平稳，请避开噪声再说一遍。')
    first, last = int(active[0]), int(active[-1])
    return x[max(0, first-8)*160:(last+8)*160]


class Encoder:
    def __init__(self, data=DATA):
        torch.set_num_threads(min(4, torch.get_num_threads()))
        self.model = HubertModel.from_pretrained(data/'hubert', local_files_only=True,
                                                weights_only=True).eval()

    @torch.inference_mode()
    def extract(self, x):
        x = segment(x)
        x = (x - x.mean()) / max(x.std(), 1e-5)
        features = self.model(torch.from_numpy(x)[None, :], output_hidden_states=True).hidden_states
        return torch.stack(features[7:11]).mean(0)[0].numpy(), features[-1][0].numpy()


def units(feat, center):
    x = feat - center
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-6)


def distance(x, y):
    n, m = len(x), len(y)
    ratio = n/m
    if not .46 <= ratio <= 2.18:
        return float('inf')
    # Monotone alignment with a penalty for stretching syllables. Symmetric steps.
    cost = 1 - x @ y.T
    prev = [float('inf')] * (m+1)
    prev[0] = 0.
    for i, row in enumerate(cost, 1):
        curr = [float('inf')] * (m+1)
        for j in range(max(1, int((i/n-.30)*m)), min(m+1, int((i/n+.30)*m)+2)):
            c = float(row[j-1])
            curr[j] = min(prev[j-1]+2*c, min(prev[j], curr[j-1])+c+.05)
        prev = curr
    return prev[-1]/(n+m) + .045*abs(np.log(ratio))


class Bank:
    def __init__(self, examples):
        self.center = np.vstack([x for _, x in examples]).mean(0)
        self.rows = [(meta, units(x, self.center)) for meta, x in examples]

    def rank(self, feature):
        query = units(feature, self.center)
        best = {}
        for meta, example in self.rows:
            d = distance(query, example)
            key = meta['key']
            if np.isfinite(d) and (key not in best or d < best[key][0]):
                best[key] = (d, meta)
        return sorted(best.values(), key=lambda item: item[0])


class Mandarin:
    def __init__(self, data=DATA):
        import sherpa_onnx
        self.model = sherpa_onnx.OfflineRecognizer.from_paraformer(
            paraformer=str(data/'mandarin/model.int8.onnx'), tokens=str(data/'mandarin/tokens.txt'),
            num_threads=2)

    def transcribe(self, x):
        stream = self.model.create_stream()
        stream.accept_waveform(RATE, x)
        self.model.decode_stream(stream)
        return stream.result.text.strip()

# Thresholds are for these layer features and this short-utterance set. Distances
# are not probabilities. Return candidates for listening, never a forced label.
def decide(ranked):
    if not ranked or ranked[0][0] > .53:
        return {'state': 'unknown', 'clips': []}
    d, first = ranked[0]
    gap = ranked[1][0]-d if len(ranked) > 1 else 1
    if d <= .42 and gap >= .045:
        return {'state': 'match', 'clips': [first['clip']]}
    return {'state': 'compare', 'clips': [
        meta['clip'] for score, meta in ranked[:3] if score <= min(.56, d+.085)
    ]}


def review(primary, last):
    """An additional acoustic view may suggest a replay, never upgrade to a match."""
    decision = decide(primary)
    if decision['state'] != 'unknown' or min(len(primary), len(last)) < 3:
        return decision
    # Compare both ranks against the rest of the lexicon. Ambiguous neighbours
    # and general background noise should not get a speculative translation.
    for ranked in (primary, last):
        d, meta = ranked[0]
        if (meta['key'] != primary[0][1]['key'] or d > .68
                or ranked[1][0] - d < .025
                or np.median([s for s, _ in ranked]) - d < .11):
            return decision
    clips = [primary[0][1]['clip']]
    # Some teachers gloss time-specific greetings simply as "吃饭了吗".
    # Only offer a contrast if both layers independently select the same meal.
    if primary[0][1]['key'] == 'meal':
        contrasts = []
        for ranked in (primary, last):
            meals = [(d, m) for d, m in ranked if m['key'] in {'breakfast', 'lunch', 'dinner'}]
            if len(meals) == 3 and meals[0][0] <= .68 and meals[1][0] - meals[0][0] >= .025:
                contrasts.append(meals[0][1])
        if len(contrasts) == 2 and contrasts[0]['key'] == contrasts[1]['key']:
            clips.append(contrasts[0]['clip'])
    return {'state': 'hint', 'clips': clips}


class Index:
    def __init__(self, examples):
        self.primary = Bank([(meta, a) for meta, (a, b) in examples])
        self.last = Bank([(meta, b) for meta, (a, b) in examples])

    def search(self, features):
        first, second = features
        ranked = self.primary.rank(first)
        result = decide(ranked)
        if result['state'] == 'unknown':
            other = self.last.rank(second)
            hint = review(ranked, other)
            # A generic meal greeting sometimes carries an audible time of day.
            # Check against the three actions as well as the three questions.
            if len(hint['clips']) == 2:
                target = next(m for _, m in ranked if m['clip'] == hint['clips'][1])
                if meal_check.agrees(target['key'], [(self.primary, first), (self.last, second)], distance, units):
                    return {'state': 'match', 'clips': [target['clip']], 'evidence': 'question-and-meal'}
            return hint
        d, winner = ranked[0]
        if d <= .075:
            return result
        # Closely related short nouns can share a reading or only differ by
        # one consonant. Abstain if a second meaning also looks like a match.
        word = winner.get('category') in ('称呼', '人称', '交通', '日常')
        if word:
            uncertain = {'state': 'compare', 'clips': result['clips']}
            if len(ranked) < 2 or ranked[1][0] < .40:
                return uncertain
            other = self.last.rank(second)
            if len(other) < 2 or other[0][1]['key'] != winner['key']:
                return uncertain
            # Near repetitions still need a clear runner-up in both views.
            if d < .24 and other[0][0] < .24 and other[1][0] >= .40:
                return {'state': 'match', 'clips': [winner['clip']]}
            if ranked[1][0] < .44:
                return uncertain
            # For objects, allow two agreeing, well separated acoustic views
            # even when boundary checks on a single short word would fail.
            gap = ranked[1][0] - d
            if (winner['category'] in ('交通', '日常') and len(ranked) >= 6
                    and d <= .43 and gap >= .045 and ranked[5][0] >= .54
                    and np.median([s for s, _ in ranked]) - d >= .30
                    and other[0][0] <= .45 and other[1][0] - other[0][0] >= .035):
                return {'state': 'match', 'clips': [winner['clip']]}
            if gap < .15:
                return uncertain
        if result['state'] == 'match':
            # Very short utterances may share nearly all of their syllables
            # across unrelated words. Require a closer neighbour for one answer.
            if len(first) < 50 and ranked[0][0] > .35:
                return {'state': 'compare', 'clips': result['clips']}
            # A shared root can swamp a changed question word or an extra
            # syllable. Check both 140 ms ends in both directions.
            ref = next(x for item, x in self.primary.rows if item['clip'] == result['clips'][0])
            costs = 1 - units(first, self.primary.center) @ ref.T
            for axis in (0, 1):
                closest = costs.min(axis)
                if max(closest[:7].mean(), closest[-7:].mean()) > .55:
                    # segment() leaves up to 80 ms of microphone pre-roll.
                    # Only discount the outside 80 ms of a longer query when
                    # both views strongly agree. Never skip a reference edge.
                    if (axis == 1 and len(first) >= 50 and len(ref) < len(first) <= 1.25*len(ref)
                            and d <= .30 and len(ranked) >= 2 and ranked[1][0]-d >= .15
                            and max(closest[4:11].mean(), closest[-11:-4].mean()) <= .55):
                        other = self.last.rank(second)
                        if (len(other) >= 2 and other[0][1]['key'] == winner['key']
                                and other[0][0] <= .30 and other[1][0]-other[0][0] >= .15):
                            continue
                    return {'state': 'compare', 'clips': result['clips']}
        return result
