"""Offline Mandarin speech for allowlisted phrase meanings on this Mac."""
from functools import lru_cache
from pathlib import Path
import subprocess
import tempfile
import wave


@lru_cache(maxsize=256)
def pronounce(meaning):
    # Callers only pass local dictionary labels. No request text or shell commands.
    with tempfile.TemporaryDirectory(prefix='pusheng-') as folder:
        out = Path(folder) / 'meaning.wav'
        subprocess.run(['/usr/bin/say', '-v', 'Tingting', '-o', str(out),
                        '--file-format=WAVE', '--data-format=LEI16@16000'],
                       input=meaning.encode(), check=True, timeout=5, stderr=subprocess.DEVNULL)
        with wave.open(str(out), 'rb') as stream:
            if stream.getnchannels() != 1 or stream.getframerate() != 16000 or stream.getnframes() < 1600:
                raise ValueError('普通话语音不可用')
        return out.read_bytes()
