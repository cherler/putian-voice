"""Small offline guardrails, no recordings, network or models required."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'speech'))
from collection import Collection
from corpus import copies, coverage, private_summary
from library import annotation, wav_bytes


class EvidenceTests(unittest.TestCase):
    def test_age_and_missing_transcription_need_evidence(self):
        row = dict(source='a', voice='b', dialect='', spelling='')
        origin = dict(creator='lesson', voices={'b': {'ageBand': '60+'}})
        with self.assertRaises(ValueError):
            annotation(row, origin)
        origin['basis'] = '提示后第二个回答'
        with self.assertRaises(ValueError):
            annotation(row, origin)
        origin['voices']['b'] = {}
        self.assertEqual(annotation(row, origin)['ageBand'], '')
        with self.assertRaises(ValueError):
            annotation({**row, 'voice': 'z'}, origin)

    def test_shifted_quieter_duplicate_is_still_one_track(self):
        rng = np.random.default_rng(0)
        clip = rng.standard_normal(4500)
        rows = [({'clip': 'a'}, clip), ({'clip': 'b'}, np.pad(.4*clip, (128, 60))),
                ({'clip': 'c'}, rng.standard_normal(4500))]
        self.assertEqual([(a,b) for a,b,_ in copies(rows)], [('b','a')])

    def test_two_accents_or_channels_do_not_prove_two_people(self):
        row = dict(creator='teacher', group='shared', usage='index', accent='莆田腔', ageBand='')
        variants = [row, {**row, 'creator': 'collaborator', 'accent': '仙游腔'},
                    {**row, 'creator': 'comparison', 'group': 'other', 'usage': 'listen'}]
        result, = coverage([dict(mandarin='太阳', variants=variants)])
        self.assertEqual((result['authors'], result['groups'], result['indexed_groups']), (3,2,1))
        self.assertEqual(len(result['accents']), 2)
        self.assertFalse(result['bands'])

    def test_opt_in_only_deduplicated_speaker_metadata_persists_and_can_be_erased(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)/'db'
            bank = Collection({'meal', 'dinner'}, path)
            row = dict(phrase='dinner', speaker='1', area='仙游', band='40–59岁', consent='yes')
            wav = wav_bytes(np.random.default_rng(4).normal(0,.1,16000))
            for field, wrong in [('consent',''), ('speaker','0'), ('area','?'), ('band','?'), ('phrase','other')]:
                with self.assertRaises(ValueError):
                    bank.save({**row, field: wrong}, wav)
            self.assertFalse(path.exists())
            bank.save(row, wav)
            other = Collection({'meal', 'dinner'}, path)
            with self.assertRaises(ValueError):
                other.save({**row, 'speaker': '2'}, wav)
            with self.assertRaises(ValueError):
                other.save({**row, 'band': ''}, wav_bytes(np.zeros(16000)))
            entry, = other.listing()['rows']
            self.assertEqual(entry['area'], '仙游')
            self.assertEqual(other.get(entry['id']), wav)
            self.assertTrue(other.remove(entry['id']))
            self.assertIsNone(bank.get(entry['id']))
            self.assertEqual(bank.listing()['rows'], [])

    def test_private_count_deduplicates_repeats_and_does_not_export_profiles(self):
        item = dict(phrase='meal', speaker=123, area='仙游', band='40–59岁')
        report = private_summary([dict(key='meal', mandarin='你吃饭了吗？')],
                                 [item, item, {**item, 'speaker': 247, 'area': '', 'band': ''}])
        self.assertEqual(report[-1], '| 你吃饭了吗？ | 3 | 2 | 1 | 1 |')


if __name__ == '__main__':
    unittest.main()
