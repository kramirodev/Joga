"""Gera docs/index.json a partir do front-matter dos documentos canônicos.

Uso: python scripts/knowledge/build_index.py
Ignora docs/archive/ e docs/dados/. Não exige PyYAML.
Documentos sem front-matter (padrão da main) entram pelo H1, com
`status: UNKNOWN` e `domain` derivado do diretório — nada é reescrito.
"""
import json
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"

DOMAIN_BY_DIR = {
    "ADR": "decisions",
    "decisions": "decisions",
    "features": "features",
    "views": "views",
    "product": "product",
    "architecture": "architecture",
    "ops": "ops",
    "security": "security",
    "legal": "legal",
    "research": "research",
    "development": "development",
    "brand": "brand",
    "ai": "ai",
    "_meta": "meta",
}


def title_from_h1(text: str, fallback: str) -> str:
    for line in text.splitlines():
        if line.startswith("# "):
            t = re.sub(r"^#\s*ADR\s+\d+\s*[—\-–]\s*", "", line).strip()
            return t or fallback
    return fallback


def parse_front_matter(text: str) -> dict:
    if not text.startswith("---"):
        return {}
    lines = text.splitlines()
    end = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end = i
            break
    if end is None:
        return {}
    meta = {}
    current_list = None
    for raw in lines[1:end]:
        line = raw.rstrip()
        if not line.strip():
            continue
        m = re.match(r"^([A-Za-z_]+):\s*(.*)$", line)
        if m:
            key, value = m.group(1), m.group(2).strip()
            if value == "":
                meta[key] = []
                current_list = key
            elif value == "[]":
                meta[key] = []
                current_list = None
            elif value.startswith("[") and value.endswith("]"):
                meta[key] = [x.strip() for x in value[1:-1].split(",") if x.strip()]
                current_list = None
            else:
                meta[key] = value
                current_list = None
            continue
        m = re.match(r"^\s*-\s+(.*)$", line)
        if m and current_list:
            meta[current_list].append(m.group(1).strip())
    return meta


def main() -> None:
    documents = []
    for path in sorted(DOCS.rglob("*.md")):
        rel = path.relative_to(ROOT).as_posix()
        if rel.startswith("docs/archive/") or rel.startswith("docs/dados/"):
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        meta = parse_front_matter(text)
        parts = rel.split("/")
        sub = parts[1] if len(parts) > 2 else ""
        domain = meta.get("domain") or DOMAIN_BY_DIR.get(sub) or sub or "root"
        title = meta.get("title") or title_from_h1(text, path.stem)
        if not title:
            continue
        documents.append(
            {
                "path": rel,
                "title": title,
                "status": meta.get("status", "UNKNOWN"),
                "domain": domain,
                "code_paths": meta.get("code_paths", []),
            }
        )
    out = {
        "generated_at": date.today().isoformat(),
        "verified_against": "23a5dcc",
        "note": "Conteúdo dos docs verificado contra 23a5dcc; índice gerado na árvore a381135. Docs no padrão da main entram com status UNKNOWN.",
        "count": len(documents),
        "documents": documents,
    }
    target = DOCS / "index.json"
    target.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"docs/index.json: {len(documents)} documentos")


if __name__ == "__main__":
    main()
