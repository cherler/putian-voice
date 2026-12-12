import os, pathlib, re, shutil, subprocess, sys, tempfile
vhost = pathlib.Path('/etc/nginx/conf.d/chaoshengli-npc.conf')
original = vhost.read_bytes()
anchor = rb'(?m)^(\s*server_name[ \t]+api\.xiamimate\.com;[ \t]*)$'
service = sys.argv[1]
if service not in ('putian-voice', 'xiamimate-llm'):
    raise SystemExit('Unknown service')
include = ('include /etc/nginx/' + service + '.locations;').encode()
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
