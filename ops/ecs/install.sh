#!/bin/sh
# Run as root from the source tree on the Beijing ECS.
set -eu
cd "$(dirname "$0")/../.."
root=/opt/putian-voice
runtime=${NODE_BINARY:-$(command -v node || true)}
if [ -z "$runtime" ]; then runtime=/opt/chaoshengli-npc/node; fi
"$runtime" -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22 || major===22 && minor<18) process.exit(1)'
install -d -m 0755 "$root/lib" "$root/relay"
install -d -m 0700 /etc/putian-voice
install -m 0755 "$runtime" "$root/node.new"
mv "$root/node.new" "$root/node"
install -m 0644 lib/pcm-wav.mjs lib/voice-service.ts lib/xfyun-stream.ts "$root/lib/"
install -m 0644 relay/access.mjs relay/server.mjs "$root/relay/"
install -m 0644 ops/ecs/putian-voice.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable putian-voice.service
systemctl restart putian-voice.service
curl --noproxy '*' -fsS --retry 6 --retry-connrefused --retry-delay 1 http://127.0.0.1:7861/api/voice/status >/dev/null
install -m 0644 ops/ecs/putian-voice.locations /etc/nginx/putian-voice.locations
# Add the route only to the named HTTPS vhost. Keep the default IP vhost and
# the existing application routes intact; restore the file if validation fails.
python3 - <<'PY'
import os, pathlib, re, shutil, subprocess, tempfile
vhost = pathlib.Path('/etc/nginx/conf.d/chaoshengli-npc.conf')
original = vhost.read_bytes()
anchor = rb'(?m)^(\s*server_name[ \t]+api\.xiamimate\.com;[ \t]*)$'
include = b'include /etc/nginx/putian-voice.locations;'
edited = original
if include not in original:
    edited, count = re.subn(anchor, rb'\1\n    ' + include, original)
    if count != 1:
        raise SystemExit('Expected one named API vhost; configuration untouched')
def install_config(data):
    fd, temp = tempfile.mkstemp(dir=str(vhost.parent))
    with os.fdopen(fd, 'wb') as out:
        out.write(data)
    shutil.copymode(str(vhost), temp)
    os.replace(temp, str(vhost))
if edited != original:
    install_config(edited)
try:
    subprocess.run(['nginx','-t'], check=True)
    subprocess.run(['systemctl','reload','nginx'], check=True)
except Exception:
    if edited != original:
        install_config(original)
    raise
PY
