"""Valida a documentação do JOGA (Gate 5/6).

Uso: python scripts/knowledge/check_docs.py
Checa: links relativos, front-matter canônico, unicidade de ADR, paths do
FEATURES_INDEX, cobertura da TRACEABILITY e code fences Mermaid.
"""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
errors = []


def rel(p: Path) -> str:
    return p.relative_to(ROOT).as_posix()


# 1. Links relativos (docs canônicos + README/AGENTS; archive é histórico)
link_re = re.compile(r"(?<!!)\[[^\]]*\]\(([^)]+)\)")
link_files = [p for p in DOCS.rglob("*.md") if "archive" not in p.parts]
link_files += [ROOT / "README.md", ROOT / "AGENTS.md"]
broken = []
for f in link_files:
    text = f.read_text(encoding="utf-8", errors="replace")
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    for m in link_re.finditer(text):
        link = m.group(1).strip()
        if link.startswith(("http://", "https://", "mailto:", "#")):
            continue
        target = link.split("#")[0].strip()
        if not target:
            continue
        if not (f.parent / target).resolve().exists():
            broken.append((rel(f), link))
if broken:
    errors.append(f"links quebrados: {len(broken)}")
    for item in broken[:30]:
        errors.append(f"  {item[0]} -> {item[1]}")

# 2. Front-matter em docs canônicos (fora archive).
# Docs no padrão da main (sem front-matter, abertos por H1) são aceitos; só falha
# quem não tem nem front-matter nem título.
fm_files = [p for p in DOCS.rglob("*.md") if "archive" not in p.parts]
no_front_matter = []
for f in fm_files:
    text = f.read_text(encoding="utf-8", errors="replace")
    if not text.startswith("---"):
        if not any(line.startswith("# ") for line in text.splitlines()[:10]):
            errors.append(f"sem front-matter nem H1: {rel(f)}")
        no_front_matter.append(rel(f))
        continue
    end = text.find("\n---", 3)
    if end == -1:
        errors.append(f"front-matter não fechado: {rel(f)}")
        continue
    head = text[3:end]
    for field in ("title:", "status:", "domain:"):
        if field not in head:
            errors.append(f"front-matter sem {field} {rel(f)}")

# 3. ADRs com número único
adr_numbers = {}
for f in (DOCS / "ADR").glob("*.md"):
    num = f.name[:4]
    adr_numbers.setdefault(num, []).append(f.name)
for num, names in adr_numbers.items():
    if len(names) > 1:
        errors.append(f"ADR número duplicado {num}: {names}")

# 4. FEATURES_INDEX: toda linha com path existente
features = (DOCS / "features" / "FEATURES_INDEX.md").read_text(encoding="utf-8")
for line in features.splitlines():
    if not line.startswith("|") or "`" not in line:
        continue
    cols = [c.strip() for c in line.strip("|").split("|")]
    if len(cols) < 6 or cols[0] in ("Feature", "---"):
        continue
    paths = re.findall(r"`([^`]+)`", cols[4])
    for p in paths:
        p = p.rstrip("/")
        target = ROOT / p
        if not target.exists():
            errors.append(f"FEATURES_INDEX path inexistente: {cols[0]} -> {p}")

# 5. TRACEABILITY cobre os originais — artefato de auditoria contra 23a5dcc.
# Não é copiado para o PR docs/ (fica no backup); o gate roda só quando existe.
trace_path = DOCS / "_meta" / "TRACEABILITY.md"
if trace_path.exists():
    trace = trace_path.read_text(encoding="utf-8")
    tracked = subprocess.check_output(
        ["git", "-C", str(ROOT), "ls-tree", "-r", "--name-only", "HEAD", "docs"], text=True
    ).splitlines()
    created = {
        "docs/_meta/BASELINE.md",
        "docs/_meta/OPEN_QUESTIONS.md",
        "docs/development/SETUP.md",
    }
    originals = [p for p in tracked if p.endswith((".md", ".xlsx")) and p not in created]
    untracked = [
        "docs/ADR/0068-nfse-emissao-prazo-verificacao-e-custo.md",
        "docs/ADR/0094-assinatura-com-franquia-mensal-expiravel.md",
        "docs/CARD_PERFIL_E_TEMAS_ESPECIFICACAO.md",
        "docs/DECISAO_CATALOGO_MENSAL_E_PASSE_2026-11-28.md",
        "docs/ESPECIFICACAO_DADOS_FINANCEIROS.md",
        "docs/ESTUDO_EMISSAO_FISCAL_E_REPASSE.md",
        "docs/PARECER_FINANCEIRO_ASSINATURA_2026-11-28.md",
        "docs/PEDIDO_FINANCEIRO_ASSINATURA.md",
        "docs/dados/quadras_publicas_rj.xlsx",
    ]
    for n in [
        "README.md", "05-MONETIZACAO.md", "11-EXPERIMENTACAO.md", "A-DIAGNOSTICO.md",
        "B-MAPA-DE-DADOS.md", "C-SEGMENTACAO.md", "D-AUTOMACOES.md", "E-ARQUITETURA.md",
        "F-INDICADORES-E-DASHBOARDS.md", "G-PRIVACIDADE-LGPD.md", "H-ROADMAP.md",
    ]:
        untracked.append("docs/inteligencia-usuarios/" + n)
    missing = [p for p in sorted(set(originals + untracked)) if p not in trace]
    if missing:
        errors.append(f"TRACEABILITY sem destino para {len(missing)} originais")
        for p in missing[:30]:
            errors.append(f"  {p}")

# 6. Mermaid: cercas fechadas
for f in DOCS.rglob("*.md"):
    if "archive" in f.parts:
        continue
    text = f.read_text(encoding="utf-8", errors="replace")
    if text.count("```mermaid") != text.count("```mermaid") or text.count("```") % 2 != 0:
        errors.append(f"code fence desbalanceado: {rel(f)}")

# 7. Views geradas: existência e frescor
views_dir = DOCS / "views"
expected_views = [
    "reservas", "temporada-e-passe", "financeiro", "perfil-e-temas",
    "matchmaking-e-partidas", "resultados-e-rating", "notificacoes-e-outbox",
]
for name in expected_views:
    if not (views_dir / f"{name}.md").exists():
        errors.append(f"view ausente: docs/views/{name}.md")
for f in views_dir.glob("*.md"):
    if f.name == "README.md":
        continue
    text = f.read_text(encoding="utf-8", errors="replace")
    m = re.search(r"^source_hashes:\s*(\{.*\})$", text, re.M)
    if not m:
        errors.append(f"view sem source_hashes: {rel(f)}")
        continue
    try:
        hashes = json.loads(m.group(1))
    except json.JSONDecodeError:
        errors.append(f"source_hashes inválido: {rel(f)}")
        continue
    for src, expected in hashes.items():
        p = ROOT / src
        if not p.exists() or hashlib.sha256(p.read_bytes()).hexdigest() != expected:
            errors.append(f"view desatualizada: {rel(f)} (fonte {src})")

# 8. Código intacto e fora do lote
diff = subprocess.check_output(
    ["git", "-C", str(ROOT), "diff", "--stat", "--", "backend", "mobile", "web"], text=True
).strip()
if diff:
    errors.append("código alterado:\n" + diff)
code_dirty = subprocess.check_output(
    ["git", "-C", str(ROOT), "status", "--porcelain", "--", "backend", "mobile", "web", "prototypes"],
    text=True,
).strip()
if code_dirty:
    errors.append("código/arte de produto no lote:\n" + code_dirty)

if errors:
    print("FALHAS:")
    for e in errors:
        print(e)
    sys.exit(1)
print(
    "OK: links, front-matter, ADR único, FEATURES_INDEX, TRACEABILITY"
    f"{'' if trace_path.exists() else ' (ausente: pulado)'}, Mermaid e código intacto."
)
if no_front_matter:
    print(f"Info: {len(no_front_matter)} docs no padrão da main (H1, sem front-matter).")
