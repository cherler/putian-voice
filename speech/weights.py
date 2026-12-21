"""Verify local weight files. Network access requires an explicit --fetch."""
import argparse
from pathlib import Path
import subprocess

from library import DATA, digest

HUBERT = 'TencentGameMate/chinese-hubert-base/resolve/fce0375452b1dd6c080ac3248d423d4d037bc831'
ASR = 'csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09/resolve/63ddc3cd0f2810b68289a7b3876e62ef5d53d6df'
FILES = {
    'hubert/config.json': (HUBERT, 'f6bd1bdef239518d022edcef31243acf344a2afa33d5428e16f221cac09cbcd0'),
    'hubert/pytorch_model.bin': (HUBERT, '2fefccd26c2794a583b80f6f7210c721873cb7ebae2c1cde3baf9b27855e24d8'),
    'mandarin/tokens.txt': (ASR, '4b2d964e18b9cf139b473003b6698fb2ed9a2a5ec55b93daa677b28f578897aa'),
    'mandarin/model.int8.onnx': (ASR, '3ef6c19369b912f7caf3cef8e545c5ccd1a33d9d7ec792a46668dc41c4b229ec'),
}


def check(fetch=False, host='huggingface.co'):
    for name, (source, sha) in FILES.items():
        file = DATA / name
        if not file.exists() and fetch:
            file.parent.mkdir(exist_ok=True, parents=True)
            temp = Path(str(file)+'.download')
            subprocess.run(['curl', '-fLSs', '--proto', '=https', '--proto-redir', '=https',
                            '--connect-timeout', '20', '-C', '-', '-o', str(temp),
                            f'https://{host}/{source}/{file.name}'], check=True)
            if digest(temp) != sha:
                raise ValueError(f'下载内容与预期摘要不同，请检查 {temp}')
            temp.rename(file)
        if not file.is_file() or digest(file) != sha:
            raise ValueError(f'缺少本机模型或文件摘要不同，请检查 {file}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--host', choices=['huggingface.co', 'hf-mirror.com'], default='huggingface.co')
    opts = parser.parse_args()
    check(opts.fetch, opts.host)
    print('模型文件校验通过。')
