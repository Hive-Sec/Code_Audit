#!/usr/bin/env python3
"""T-06 / RNF-09: segredo plantado é detectado, com arquivo e linha corretos,
e a máscara não devolve o valor.

O check de verdade vive em scripts/check-gitleaks.ts, para reusar as flags fixas
do scanner (src/scanners/gitleaks.ts) em vez de repeti-las aqui e divergir.

Uso: python3 scan/check_gitleaks.py [--keep]
Saída: 0 ok, 1 falha, 2 sem o binário do gitleaks na versão fixada.
"""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    bun = shutil.which("bun")
    if bun is None:
        print("bun não encontrado no PATH", file=sys.stderr)
        return 2
    cmd = [bun, "scripts/check-gitleaks.ts", *sys.argv[1:]]
    print("+", " ".join(cmd))
    return subprocess.call(cmd, cwd=ROOT)


if __name__ == "__main__":
    sys.exit(main())
