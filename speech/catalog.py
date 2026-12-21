"""Export a reviewable text index of publicly attributed teaching examples."""
import json
from library import ROOT, load


def export():
    phrases, _, _ = load()
    # Do not serialize library records wholesale. No speaker profiles, clip IDs,
    # free-form notes, storage paths, media, user submissions or model features.
    rows = []
    for phrase in phrases:
        row = {k: phrase[k] for k in ('key', 'category', 'mandarin', 'aliases')}
        row['variants'] = [
            {k: ref[k] for k in ('creator', 'video', 'start', 'accent', 'dialect', 'spelling')}
            for ref in phrase['variants']
        ]
        rows.append(json.dumps(row, ensure_ascii=False))
    (ROOT/'static-site'/'catalog.json').write_text('[\n' + ',\n'.join(rows) + '\n]\n', encoding='utf-8')
    print(len(rows), '词句')


if __name__ == '__main__':
    export()
