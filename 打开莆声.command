#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
url=http://127.0.0.1:4386/
ready() {
  curl -fsS --max-time 2 "${url}local/phrases" 2>/dev/null | grep -q '"variants"'
}
if ready; then
  open "$url"
  exit 0
fi
if [[ ! -x work/speech/venv/bin/python || ! -f work/speech/cuts.tsv ]]; then
  echo "没有找到本机短句库，请参阅 docs/phrase-pilot.md。"
  exit 1
fi
npm run build:speech
echo "正在载入本机模型和短句库。使用期间请保留这个窗口，按 Control+C 停止。"
(
  for attempt in {1..60}; do
    if ready; then
      open "$url"
      exit 0
    fi
    sleep 1
  done
) &
exec work/speech/venv/bin/python speech/server.py
