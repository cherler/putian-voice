"""Audit local source coverage and repeated tracks without loading the encoder."""
from collections import Counter

import numpy as np

from collection import Collection
from library import DATA, load


def copies(samples, threshold=.9):
    """Peak absolute waveform correlation after arbitrary time shifts and gain."""
    # Batch inverse transforms to avoid allocating an entire n × n bank.
    size = 1 << (2 * max(len(x) for _, x in samples) - 1).bit_length()
    spectra = np.stack([np.fft.rfft(x / np.linalg.norm(x), n=size) for _, x in samples])
    for i, (meta, _) in enumerate(samples):
        for j in range(0, i, 16):
            scores = np.fft.irfft(spectra[i] * spectra[j:min(j + 16, i)].conj(), n=size)
            for offset, score in enumerate(np.max(np.abs(scores), axis=1)):
                if score >= threshold:
                    yield meta['clip'], samples[j + offset][0]['clip'], float(score)


def coverage(phrases):
    for phrase in phrases:
        takes = phrase['variants']
        indexed = [r for r in takes if r['usage'] == 'index']
        yield dict(meaning=phrase['mandarin'], takes=len(takes), indexed=len(indexed), authors=len({r['creator'] for r in takes}),
                   groups=len({r['group'] for r in takes}), indexed_groups=len({r['group'] for r in indexed}),
                   accents=sorted({r['accent'] for r in takes if r['accent']}),
                   bands=sorted({r['ageBand'] for r in takes if r['ageBand']}))


def private_summary(phrases, pending):
    """Only count volunteered tags. Do not copy profiles or samples into a report."""
    if not pending:
        return []
    lines = ['', '## 本机待核对', '',
             '同一个编号只计一次。只汇总数量，未标注的不计入口音数或年龄段数。补录与上方教学片分开。',
             '', '| 普通话 | 段数 | 不同编号 | 口音数 | 年龄段数 |', '|---|---:|---:|---:|---:|']
    for phrase in phrases:
        takes = [r for r in pending if r['phrase'] == phrase['key']]
        if not takes:
            continue
        counts = [len({r[k] for r in takes if r[k]}) for k in ('speaker', 'area', 'band')]
        lines.append(f'| {phrase["mandarin"]} | {len(takes)} | ' + ' | '.join(map(str, counts)) + ' |')
    return lines


def audit():
    phrases, samples, _ = load()
    found = list(copies(samples))
    if found:
        raise ValueError(f'疑似重复原声，先听原片核对 {found[:10]}')
    rows = list(coverage(phrases))
    lines = [
        '# 莆声同义录音覆盖', '',
        f'{len(rows)} 个意思，{len(samples)} 段原声，{len({r["source"] for r, _ in samples})} 条教学片。'
        f'其中 {sum(r["indexed"] for r in rows)} 段参与检索。',
        f'至少两个来源组 {sum(r["groups"] > 1 for r in rows)} 个，'
        f'至少两组参与检索 {sum(r["indexed_groups"] > 1 for r in rows)} 个，'
        f'同时有莆田腔和仙游腔 {sum({"莆田腔", "仙游腔"} <= set(r["accents"]) for r in rows)} 个。',
        '', '按可参与检索的独立来源组数从少到多排列。同一作者和有素材复用的账号合组。组数不能作为已核实说话人数。未标口音或年龄不做推断。', '',
        '| 普通话 | 段数 | 进索引 | 作者数 | 全部组数 | 检索组数 | 已标口音 | 已标年龄段 |',
        '|---|---:|---:|---:|---:|---:|---|---|',
    ]
    for r in sorted(rows, key=lambda r: (r['indexed_groups'], r['groups'])):
        lines.append('| {meaning} | {takes} | {indexed} | {authors} | {groups} | {indexed_groups} | '.format(**r)
                     + ('、'.join(r['accents']) or '—') + ' | ' + ('、'.join(r['bands']) or '—') + ' |')
    pending = Collection(r['key'] for r in phrases).listing()['rows']
    lines.extend(private_summary(phrases, pending))
    report = DATA/'coverage.md'
    report.write_text('\n'.join(lines) + '\n')
    print(*lines[2:4], sep='\n')
    print('明确口音分布', dict(Counter(i['accent'] or '未标注' for i, _ in samples)))
    print(report)


if __name__ == '__main__':
    audit()
