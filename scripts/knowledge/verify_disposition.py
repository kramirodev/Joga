"""Gate de preservação (T2). Bloqueia se um item arquivado perdeu conteúdo.

Uso: python scripts/knowledge/verify_disposition.py
Checa, para cada entrada de docs/_meta/DISPOSITION.json:
1. o arquivo de origem (archive) existe;
2. o sha256 confere;
3. a frase única declarada existe no arquivo arquivado (grep -F);
4. o destino canônico existe;
5. a frase canônica declarada existe no destino.
Exit 0 = ok; exit 1 = bloqueado.
"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "docs" / "_meta" / "DISPOSITION.json"


def main() -> int:
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    errors = []
    for e in data["entries"]:
        src = ROOT / e["source"]
        if not src.exists():
            errors.append(f"FALTA origem: {e['source']}")
            continue
        h = hashlib.sha256(src.read_bytes()).hexdigest()
        if h != e["sha256"]:
            errors.append(f"HASH mudou: {e['source']}")
        text = src.read_text(encoding="utf-8", errors="replace")
        if e["unique_phrase"] and e["unique_phrase"] not in text:
            errors.append(f"FRASE única ausente em {e['source']}: {e['unique_phrase']!r}")
        dst = ROOT / e["canonical"]
        if not dst.exists():
            errors.append(f"FALTA destino: {e['canonical']}")
        elif e["canonical_phrase"] and e["canonical_phrase"] not in dst.read_text(encoding="utf-8", errors="replace"):
            errors.append(f"FRASE canônica ausente em {e['canonical']}: {e['canonical_phrase']!r}")
    if errors:
        print("BLOQUEADO:")
        for err in errors:
            print(" -", err)
        return 1
    print(f"OK: {len(data['entries'])} disposições preservadas (hash + frase + destino).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
