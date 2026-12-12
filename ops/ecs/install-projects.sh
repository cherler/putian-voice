#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=/opt/xiamimate-llm
install -d -m 0755 "$root/relay/projects" "$root/lib"
runtime=${NODE_BINARY:-/opt/putian-voice/node}
"$runtime" -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22 || major===22 && minor<18) process.exit(1)'
test -s /etc/xiamimate-llm/projects.env
install -m 0755 "$runtime" "$root/node.new"
mv "$root/node.new" "$root/node"
install -m 0644 lib/pcm-wav.mjs lib/voice-service.ts "$root/lib/"
install -m 0644 relay/access.mjs "$root/relay/"
install -m 0644 relay/projects/* "$root/relay/projects/"
install -m 0644 ops/ecs/xiamimate-llm.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable xiamimate-llm.service
systemctl restart xiamimate-llm.service
curl --noproxy '*' -fsS --retry 6 --retry-connrefused --retry-delay 1 http://127.0.0.1:7862/api/llm/cs/status >/dev/null
install -m 0644 ops/ecs/xiamimate-llm.locations /etc/nginx/xiamimate-llm.locations
python3 ops/ecs/install-route.py xiamimate-llm
