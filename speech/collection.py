"""Explicitly contributed local WAVs. Never add these to the retrieval bank."""
from contextlib import closing
import hashlib
import sqlite3
from uuid import uuid4

from library import DATA, read_wav

AREAS = ('', '城厢', '荔城', '涵江', '秀屿', '仙游', '湄洲岛', '其他')
BANDS = ('', '未满18岁', '18–39岁', '40–59岁', '60岁及以上')


class Collection:
    def __init__(self, keys, path=DATA/'contributions.sqlite3'):
        self.path = path
        self.keys = set(keys)

    def connect(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA secure_delete=ON')
        db.execute('''CREATE TABLE IF NOT EXISTS recordings (
                       id TEXT PRIMARY KEY, phrase TEXT NOT NULL, speaker INTEGER NOT NULL,
                       area TEXT NOT NULL, band TEXT NOT NULL, digest TEXT UNIQUE NOT NULL,
                       audio BLOB NOT NULL, added TEXT DEFAULT CURRENT_TIMESTAMP)''')
        return db

    def listing(self):
        rows = []
        if self.path.exists():
            with closing(self.connect()) as db:
                rows = [dict(r) for r in db.execute(
                    'SELECT id,phrase,speaker,area,band FROM recordings ORDER BY rowid DESC')]
        return dict(rows=rows, areas=AREAS, bands=BANDS)

    def save(self, query, audio):
        if set(query) != {'phrase', 'speaker', 'area', 'band', 'consent'} or query['consent'] != 'yes':
            raise ValueError('请先确认录音授权。')
        k = query['phrase']
        speaker = int(query['speaker'])
        area, band = query['area'], query['band']
        if k not in self.keys or not 1 <= speaker <= 999 or area not in AREAS or band not in BANDS:
            raise ValueError('请核对短句、编号、口音和年龄段。')
        digest = hashlib.sha256(read_wav(audio)).hexdigest()
        with closing(self.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM recordings WHERE digest=?', (digest,)).fetchone():
                raise ValueError('这段录音已保存。')
            if db.execute('SELECT 1 FROM recordings WHERE speaker=? AND (area<>? OR band<>?)',
                          (speaker, area, band)).fetchone():
                raise ValueError('这个编号已有其他口音或年龄段，请选用原资料或换编号。')
            db.execute('INSERT INTO recordings(id,phrase,speaker,area,band,digest,audio) VALUES(?,?,?,?,?,?,?)',
                       (uuid4().hex, k, speaker, area, band, digest, audio))

    def get(self, key):
        if self.path.exists():
            with closing(self.connect()) as db:
                row = db.execute('SELECT audio FROM recordings WHERE id=?', (key,)).fetchone()
                if row:
                    return row[0]

    def remove(self, key):
        if not self.path.exists():
            return False
        with closing(self.connect()) as db, db:
            return db.execute('DELETE FROM recordings WHERE id=?', (key,)).rowcount == 1
