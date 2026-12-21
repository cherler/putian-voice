"""Require both the whole question and its spoken meal to agree before narrowing a greeting."""
import numpy as np

PAIRS = {'breakfast': 'eat-am', 'lunch': 'eat-noon', 'dinner': 'eat-pm'}


def agrees(key, views, distance, units):
    # Only after both whole-utterance ranks independently recognize a meal
    # question. Never synthesize a question from an isolated verb phrase.
    if key not in PAIRS or len(views) != 2:
        return False
    for bank, features in views:
        query = units(features, bank.center)
        if len(query) < 30:
            return False
        # Allow an optional pronoun and leave out the question particle.
        windows = [query[int(len(query)*lo):int(len(query)*hi)]
                   for lo in (0, .12, .23) for hi in (.56, .66, .75)]
        scores = {k: np.inf for k in PAIRS.values()}
        for item, ref in bank.rows:
            name = item['key']
            if name in scores:
                scores[name] = min(scores[name], *(distance(part, ref) for part in windows))
        best, second, last = sorted(scores.values())
        if not np.isfinite(last) or best > .63 or second - best < .045 or best != scores[PAIRS[key]]:
            return False
    return True
