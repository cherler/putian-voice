"""Serve just the local app, the verified short clips and two loopback inference routes."""
import argparse
import json
import mimetypes
import os
import re
import subprocess
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

from collection import Collection
from engine import Encoder, Index, Mandarin, segment
from library import DATA, RATE, load, read_wav
from soundpack import bundle
from mandarin_voice import pronounce
from weights import check


class App:
    def __init__(self):
        self.phrases, samples, self.media = load()
        self.collection = Collection(r['key'] for r in self.phrases)
        self.encoder = Encoder()
        self.index = Index([(item, self.encoder.extract(x)) for item, x in samples if item['usage'] == 'index'])
        self.mandarin = Mandarin()
        self.lock = threading.Lock()

    def recognize(self, direction, data):
        audio = read_wav(data)
        with self.lock:
            if direction == '/local/mandarin':
                segment(audio)
                return {'text': self.mandarin.transcribe(audio)}
            return self.index.search(self.encoder.extract(audio))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def send(self, payload, kind='application/json', status=200):
        if isinstance(payload, dict):
            payload = json.dumps(payload, ensure_ascii=False).encode()
        byte_range = None
        if kind == 'audio/wav' and 'Range' in self.headers:
            total = len(payload)
            try:
                unit, span = self.headers['Range'].split('=', 1)
                left, right = span.split('-', 1)
                start = int(left) if left else max(0, total-int(right))
                end = min(total-1, int(right)) if left and right else total-1
                if unit != 'bytes' or not 0 <= start <= end < total:
                    raise ValueError()
            except ValueError:
                self.send_response(416)
                self.send_header('Content-Range', f'bytes */{total}')
                self.end_headers()
                return
            byte_range = f'bytes {start}-{end}/{total}'
            status = 206
            payload = payload[start:end+1]
        self.send_response(status)
        if kind == 'audio/wav':
            self.send_header('Accept-Ranges', 'bytes')
            if byte_range:
                self.send_header('Content-Range', byte_range)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(payload)

    def invalid(self):
        host = '127.0.0.1:' + str(self.server.server_port)
        origin = self.headers.get('Origin')
        media = self.path.startswith('/local/')
        site = self.headers.get('Sec-Fetch-Site')
        if (self.headers.get('Host') != host or (media and site not in (None, 'none', 'same-origin'))
                or (origin and origin != 'http://' + host)):
            self.send({'error': '仅支持本机访问'}, status=403)
            return True
        return False

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.invalid():
            return
        path = urlsplit(self.path).path
        app = self.server.app
        if path == '/local/phrases':
            return self.send({'phrases': app.phrases})
        if path == '/local/teaching.pusheng':
            return self.send(self.server.soundpack, 'application/octet-stream')
        if path.startswith('/local/mandarin/'):
            meaning = self.server.meanings.get(path.removeprefix('/local/mandarin/'))
            if not meaning:
                return self.send({}, status=404)
            try:
                sound = pronounce(meaning)
            except (OSError, subprocess.SubprocessError, wave.Error, EOFError, ValueError):
                return self.send({'error': '本机普通话声音不可用'}, status=503)
            return self.send(sound, 'audio/wav')
        if path == '/local/collection':
            return self.send(app.collection.listing())
        if path.startswith('/local/collection/'):
            audio = app.collection.get(path.removeprefix('/local/collection/'))
            return self.send(audio, 'audio/wav') if audio else self.send({}, status=404)
        if path.startswith('/local/audio/'):
            clip = app.media.get(path.removeprefix('/local/audio/'))
            if clip is not None:
                return self.send(clip, 'audio/wav')
        file = self.server.assets.get(path)
        # A local rebuild changes Vite's file names while this process is alive.
        if re.fullmatch(r'/assets/[a-zA-Z0-9_-]+\.(js|css|svg|webp|woff2?)', path):
            file = self.server.site / path[1:]
        if file and file.is_file() and not file.is_symlink() and file.resolve().is_relative_to(self.server.site):
            return self.send(file.read_bytes(), mimetypes.guess_type(file)[0] or 'application/octet-stream')
        self.send({}, status=404)

    def do_DELETE(self):
        if self.invalid() or self.headers.get('X-Pusheng') != '1':
            return self.send({}, status=403)
        prefix = '/local/collection/'
        if not self.path.startswith(prefix) or not self.server.app.collection.remove(self.path[len(prefix):]):
            return self.send({}, status=404)
        self.send(self.server.app.collection.listing())

    def do_POST(self):
        if self.invalid():
            return
        target = urlsplit(self.path)
        if target.path not in ('/local/putian', '/local/mandarin', '/local/collection'):
            return self.send({}, status=404)
        if self.headers.get('Content-Type') != 'audio/wav' or self.headers.get('X-Pusheng') != '1':
            return self.send({}, status=415)
        try:
            n = int(self.headers.get('Content-Length', 0))
            if not 8044 <= n <= 44 + 18*RATE:
                return self.send({'error': '请录 0.25 到 9 秒的一句话。'}, status=413)
            payload = self.rfile.read(n)
            if len(payload) != n:
                raise ValueError()
            if target.path == '/local/collection':
                segment(read_wav(payload))
                params = parse_qsl(target.query, keep_blank_values=True, max_num_fields=5)
                collection = self.server.app.collection
                collection.save(dict(params), payload)
                result = collection.listing()
            else:
                result = self.server.app.recognize(target.path, payload)
        except (wave.Error, EOFError, ValueError) as exc:
            return self.send({'error': str(exc) if isinstance(exc, ValueError) and str(exc)
                              else '请录清楚的一句话。'}, status=400)
        except Exception:
            return self.send({'error': '本机识别暂不可用。'}, status=500)
        self.send(result)


def serve(port, app, site):
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.app = app
    server.soundpack = bundle(app.phrases, app.media)
    server.meanings = {row['key']: row['mandarin'] for row in app.phrases}
    server.site = site.resolve()
    server.assets = {'/': site/'local.html', '/studio': site/'index.html'}
    return server


if __name__ == '__main__':
    os.environ['HF_HUB_OFFLINE'] = '1'
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=4386)
    args = parser.parse_args()
    check()
    app = App()
    with serve(args.port, app, DATA/'site') as httpd:
        print(f'莆声 · {len(app.phrases)} 句 / {len(app.media)} 段原声 · http://127.0.0.1:{httpd.server_port}/', flush=True)
        httpd.serve_forever()
