"""Gera docs/views/<dominio>-estado-e-plano.md a partir de feature + ROADMAP + índice.

Uso: python scripts/knowledge/build_views.py
As views são geradas; não edite à mão. check_docs.py falha se o hash de uma fonte mudar.
"""
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FEATURES = ROOT / "docs" / "features"
ROADMAP = ROOT / "docs" / "product" / "ROADMAP.md"
INDEX = FEATURES / "FEATURES_INDEX.md"
VIEWS = ROOT / "docs" / "views"

VIEWS_MAP = {
    "reservas": ("reservas.md", ["reserva", "14B", "15B", "14E", "hold", "T1"]),
    "temporada-e-passe": ("temporada-e-passe.md", ["temporada", "passe", "14D", "catálogo", "ticket"]),
    "financeiro": ("financeiro.md", ["pagamento", "ledger", "14B", "15B", "NFS-e", "financeiro"]),
    "perfil-e-temas": ("perfil-e-temas.md", ["perfil", "avatar", "tema", "card", "cosmético"]),
    "matchmaking-e-partidas": ("matchmaking-e-partidas.md", ["matchmaking", "fila", "partida"]),
    "resultados-e-rating": ("resultados-e-rating.md", ["resultado", "rating", "MMR", "disputa"]),
    "notificacoes-e-outbox": ("notificacoes-e-outbox.md", ["notifica", "outbox", "push", "tempo real"]),
}


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def parse_front(text: str):
    if not text.startswith("---"):
        return {}
    lines = text.splitlines()
    end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), None)
    if end is None:
        return {}
    meta = {}
    for line in lines[1:end]:
        m = re.match(r"^([A-Za-z_]+):\s*(.*)$", line)
        if m:
            meta[m.group(1)] = m.group(2).strip()
    return meta


def card_of(text: str) -> str:
    m = re.search(r"## Card de resposta\s*\n(.*?)(?=\n## |\Z)", text, flags=re.S)
    return m.group(1).strip() if m else ""


def roadmap_rows(keywords):
    rows = []
    for line in ROADMAP.read_text(encoding="utf-8").splitlines():
        if not line.startswith("|") or line.startswith("|---"):
            continue
        low = line.lower()
        if any(k.lower() in low for k in keywords):
            cells = [c.strip() for c in line.strip("|").split("|")]
            if cells and cells[0] not in ("Item", "Tema", "Consulta"):
                rows.append(line)
    # unique preserve order
    seen = set(); out = []
    for line in rows:
        if line not in seen:
            seen.add(line); out.append(line)
    return out[:10]


def index_rows(feature_name):
    rows = []
    for line in INDEX.read_text(encoding="utf-8").splitlines():
        if line.startswith("|") and feature_name.replace(".md", "") in line.lower():
            rows.append(line)
    return rows[:2]


def main() -> None:
    VIEWS.mkdir(parents=True, exist_ok=True)
    for name, (feature_file, keywords) in VIEWS_MAP.items():
        feature = FEATURES / feature_file
        text = feature.read_text(encoding="utf-8")
        meta = parse_front(text)
        title = meta.get("title", name)
        status = meta.get("status", "UNKNOWN")
        card = card_of(text)
        planned = roadmap_rows(keywords)
        idx = index_rows(feature_file)
        sources = [feature, ROADMAP, INDEX]
        hashes = {p.relative_to(ROOT).as_posix(): sha(p) for p in sources}
        body = [
            "---",
            f"title: View — {title}",
            "status: GENERATED",
            "domain: views",
            f"generated_from: {json.dumps([p.relative_to(ROOT).as_posix() for p in sources], ensure_ascii=False)}",
            f"source_hashes: {json.dumps(hashes, ensure_ascii=False)}",
            "generated_at: 2026-12-05",
            "code_paths: []",
            "adr_refs: []",
            "supersedes: []",
            "---",
            "",
            f"# {title} — estado e plano",
            "",
            "<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->",
            "",
            f"**Status do doc de feature:** `{status}`.",
            "",
            "## Estado",
            "",
            card if card else "Sem card de resposta no doc de feature.",
            "",
            "## Planejado / futuro",
            "",
        ]
        if planned:
            body += ["| Item | Estado | Fonte |", "|---|---|---|"]
            for row in planned:
                cells = [c.strip() for c in row.strip("|").split("|")]
                if len(cells) >= 3:
                    body.append(f"| {cells[0]} | {cells[1]} | {cells[2]} |")
        else:
            body.append("Nenhum item correspondente no ROADMAP.")
        body += ["", "## Índice de features", ""]
        body += idx if idx else ["Sem linha no FEATURES_INDEX."]
        body += ["", "## Fonte", ""]
        for p in sources:
            body.append(f"- `{p.relative_to(ROOT).as_posix()}`")
        (VIEWS / f"{name}.md").write_text("\n".join(body) + "\n", encoding="utf-8")
        print("view:", name)
    # índice das views
    lines = [
        "---",
        "title: Views de estado e plano",
        "status: GENERATED",
        "domain: views",
        "code_paths: []",
        "adr_refs: []",
        "supersedes: []",
        "---",
        "",
        "# Views de estado e plano",
        "",
        "Geradas por `scripts/knowledge/build_views.py`. Respondem “o que existe e o que",
        "está planejado” sem abrir o código.",
        "",
    ]
    for name in VIEWS_MAP:
        lines.append(f"- [`{name}.md`]({name}.md)")
    (VIEWS / "README.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("view: README.md")


if __name__ == "__main__":
    main()
