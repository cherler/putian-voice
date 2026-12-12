"""Send only the selected relay's required settings over verified SSH. Values never enter argv."""
import argparse
import json
import os
import re
import stat
import subprocess
from pathlib import Path

directory = Path.home() / '.config/xiamimate'
parser = argparse.ArgumentParser()
parser.add_argument('--file', type=Path, default=directory / 'providers.env')
parser.add_argument('--host', default='root@39.107.122.47')
parser.add_argument('--known-hosts', type=Path)
parser.add_argument('--service', choices=('voice', 'projects'), default='voice')
args = parser.parse_args()
fields = ('DASHSCOPE_API_KEY', 'BAILIAN_REGION', 'BAILIAN_WORKSPACE', 'XFYUN_APP_ID',
          'XFYUN_API_KEY', 'XFYUN_API_SECRET', 'PUSHENG_UNLIMITED_CODE', 'PUSHENG_DAILY_LIMIT')
if args.service == 'projects':
    fields = ('DASHSCOPE_API_KEY', 'BAILIAN_REGION', 'BAILIAN_WORKSPACE', 'PUSHENG_UNLIMITED_CODE')
settings = {}
fd = os.open(args.file, os.O_RDONLY | os.O_NOFOLLOW)
with os.fdopen(fd, encoding='utf-8') as source:
    info = os.fstat(source.fileno())
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise SystemExit('请使用本人所有、权限为 0600 的普通配置文件。')
    for line in source:
        key, equal, value = line.strip().partition('=')
        if not equal or key not in fields:
            continue
        if key in settings:
            raise SystemExit('重复配置项 ' + key)
        settings[key] = value.strip()
for name in ('DASHSCOPE_API_KEY','XFYUN_APP_ID','XFYUN_API_KEY','XFYUN_API_SECRET'):
    if settings.get(name) and not re.fullmatch(r'[!-~]{1,300}', settings[name]):
        raise SystemExit('请检查 ' + name + ' 的格式。')
xf = [bool(settings.get(k)) for k in ('XFYUN_APP_ID','XFYUN_API_KEY','XFYUN_API_SECRET')]
if any(xf) and not all(xf):
    raise SystemExit('请填全讯飞三项凭据，或将三项全部留空。')
if args.service == 'projects' and (not settings.get('DASHSCOPE_API_KEY') or not settings.get('PUSHENG_UNLIMITED_CODE')):
    raise SystemExit('五站中转需要百炼 Key 和莆声免限额口令。')
if not settings.get('DASHSCOPE_API_KEY') and not all(xf):
    raise SystemExit('请至少配置一项语音服务。')
if settings.get('BAILIAN_REGION') not in (None, '', 'cn-beijing', 'ap-southeast-1'):
    raise SystemExit('BAILIAN_REGION 需要使用北京或新加坡地域标识。')
if settings.get('BAILIAN_WORKSPACE') and not re.fullmatch('[a-z0-9][a-z0-9-]{0,62}', settings['BAILIAN_WORKSPACE']):
    raise SystemExit('请检查 BAILIAN_WORKSPACE。')
limit = settings.get('PUSHENG_DAILY_LIMIT', '60')
if not re.fullmatch('[0-9]{1,8}', limit):
    raise SystemExit('日额度应是非负整数。')
code = settings.get('PUSHENG_UNLIMITED_CODE', '')
if len(code) > 128 or not all(c.isprintable() for c in code):
    raise SystemExit('免限额口令最多 128 个可见字符。')
known = args.known_hosts or directory / 'ecs_known_hosts'
ssh = ['ssh','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes']
if args.known_hosts or known.exists():
    ssh += ['-o', 'UserKnownHostsFile=' + str(known)]
# systemd EnvironmentFile accepts double-quoted values. No shell evaluates them.
content = ''.join(key + '=' + json.dumps(value, ensure_ascii=False) + '\n' for key, value in settings.items())
install = """set -eu
umask 077
install -d -m 0700 /etc/putian-voice
temp=$(mktemp /etc/putian-voice/.env.XXXXXXXX)
trap 'rm -f "$temp"' EXIT
cat > "$temp"
mv -f "$temp" /etc/putian-voice/voice.env
if systemctl is-active --quiet putian-voice.service; then systemctl restart putian-voice.service; fi
"""
if args.service == 'projects':
    install = install.replace('/etc/putian-voice', '/etc/xiamimate-llm').replace('/voice.env', '/projects.env').replace('putian-voice.service', 'xiamimate-llm.service')
subprocess.run(ssh + ['--', args.host, install], input=content.encode('utf-8'), check=True)
print('莆声配置已同步。' if args.service == 'voice' else '五站百炼中转配置已同步。')
