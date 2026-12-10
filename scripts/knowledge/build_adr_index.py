"""Gera docs/decisions/INDEX.md e normaliza decision_status/superseded_by dos ADRs.

Uso: python scripts/knowledge/build_adr_index.py
Fonte da classificação: triagem semântica de 2026-12-05 (T1).
Não move arquivos; apenas lê docs/ADR e docs/decisions/archive.
ADRs sem front-matter (padrão da main) entram pelo H1 do arquivo e não são
reescritos; só quem já tem front-matter recebe decision_status/superseded_by.
"""
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ADR_DIR = ROOT / "docs" / "ADR"
ARCHIVE = ROOT / "docs" / "decisions" / "archive"
INDEX = ROOT / "docs" / "decisions" / "INDEX.md"

SUPERSEDED = {
    "0002": ["ADR-0004", "ADR-0005"],
    "0006": ["ADR-0009"],
    "0038": ["ADR-0039"],
}
COMMITMENT = {
    "0030": "kit da partida aprovado; entidades/UI não implementadas",
    "0055": "quadra pública gratuita aprovada; design não implementado",
    "0056": "enquete de quadra aprovada; nada implementado",
    "0094": "assinatura com franquia aprovada; implementação pendente",
}
PARTIAL = {
    "0001": "governança/PLANS vigente; branding/repo iniciais→0004/0005",
    "0003": "independência vigente; branding/repo→0004/0005",
    "0004": "nome JOGA vigente; repositório→0005",
    "0007": "hierarquia vigente; fases 11–19→0022/PLANS",
    "0013": "sessões vigentes; prazos→0058/0059",
    "0021": "fórmula/elegibilidade vigentes; crédito→0042/0049",
    "0026": "Outbox/chat vigentes; item 11→0069",
    "0029": "proibição vigente; 0073 é exceção temporária",
    "0034": "MP/protótipo vigente; sandbox/PSP produção→0048",
    "0035": "14A/avulsa vigente; e-mail→0048; ingresso→0042",
    "0037": "reembolsos beta vigentes; pós-confirmação→0039",
    "0040": "repasse privado vigente; pública sem repasse→0052/0055",
    "0042": "2D/intermediação vigentes; conta/preço→0049; catálogo→0094",
    "0043": "temporada/trilha vigentes; §2→0094; preço→0049",
    "0048": "MP real vigente; §5→0049",
    "0052": "recusa de repasse/payout_ready vigente; decisão A→0055",
    "0057": "fila vigente; nível do par→0064",
    "0068": "proposta em 2026-11-22; não aprovada (pareceres fiscal/jurídico pendentes)",
    "0079": "aprovada como direção; jurídico/fiscal pendentes; implementação faseada",
    "0080": "P1 backend implementado atrás de flag; app/painel pendentes",
}


def parse_front(text: str):
    if not text.startswith("---"):
        return {}, text
    lines = text.splitlines()
    end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), None)
    if end is None:
        return {}, text
    meta = {}
    for line in lines[1:end]:
        m = re.match(r"^([A-Za-z_]+):\s*(.*)$", line)
        if m:
            meta[m.group(1)] = m.group(2).strip()
    return meta, "\n".join(lines[end + 1 :])


def title_of(path: Path, text: str) -> str:
    for line in text.splitlines():
        if line.startswith("# "):
            t = re.sub(r"^#\s*ADR\s+\d+\s*[—\-–]\s*", "", line).strip()
            return t or path.stem
    return path.stem


def upsert(meta_lines, key, value):
    out = []
    replaced = False
    for line in meta_lines:
        if line.startswith(key + ":"):
            out.append(f"{key}: {value}")
            replaced = True
        else:
            out.append(line)
    if not replaced:
        out.append(f"{key}: {value}")
    return out


def main() -> None:
    rows = []
    for path in sorted(list(ADR_DIR.glob("*.md")) + list(ARCHIVE.glob("*.md"))):
        num = path.name[:4]
        if not num.isdigit():
            continue
        text = path.read_text(encoding="utf-8")
        meta, body = parse_front(text)
        title = meta.get("title") or title_of(path, body)
        if num in SUPERSEDED:
            decision = "SUPERSEDED"
            superseded_by = SUPERSEDED[num]
        elif num in COMMITMENT:
            decision = "COMMITMENT"
            superseded_by = []
        else:
            decision = "ACTIVE"
            superseded_by = []
        if text.startswith("---"):
            # normaliza front-matter (só em quem já tem)
            lines = text.splitlines()
            end = next(i for i in range(1, len(lines)) if lines[i].strip() == "---")
            head = lines[1:end]
            head = upsert(head, "decision_status", decision)
            if superseded_by:
                head = upsert(head, "superseded_by", "[" + ", ".join(superseded_by) + "]")
                head = upsert(head, "status", "SUPERSEDED")
            else:
                head = [ln for ln in head if not ln.startswith("superseded_by:")]
            if num in ("0021", "0052"):
                head = upsert(head, "status", "PARTIAL")
            new_text = "---\n" + "\n".join(head) + "\n---\n" + body
            if new_text != text:
                path.write_text(new_text, encoding="utf-8")
        loc = path.relative_to(ROOT).as_posix()
        nota = COMMITMENT.get(num) or PARTIAL.get(num) or ("substituído por " + ", ".join(superseded_by) if superseded_by else "decisão vigente")
        rows.append((num, title, decision, ", ".join(superseded_by) or "—", loc, nota))

    rows.sort()
    lines = [
        "---",
        "title: Índice de decisões (ADRs)",
        "status: IMPLEMENTED",
        "domain: decisions",
        "verified_against: 23a5dcc",
        f"verified_at: {date.today().isoformat()}",
        "code_paths: []",
        "adr_refs: []",
        "supersedes: []",
        "---",
        "",
        "# Índice de decisões (ADRs)",
        "",
        f"Gerado por `scripts/knowledge/build_adr_index.py`. {len(rows)} ADRs, um por linha.",
        "ADRs sem front-matter (padrão da main) entram pelo H1 e recebem o",
        "`decision_status` da triagem semântica do script, sem reescrever o arquivo.",
        "`decision_status`: ACTIVE · SUPERSEDED · COMMITMENT. `superseded_by` só existe",
        "quando a substituição é total e comprovada.",
        "",
        "| ADR | Título | decision_status | superseded_by | Local | Nota |",
        "|---|---|---|---|---|---|",
    ]
    for num, title, decision, sup, loc, nota in rows:
        lines.append(f"| {num} | {title} | **{decision}** | {sup} | `{loc}` | {nota} |")
    counts = {k: sum(1 for r in rows if r[2] == k) for k in ("ACTIVE", "SUPERSEDED", "COMMITMENT")}
    lines += [
        "",
        f"Resumo: **{counts['ACTIVE']} ACTIVE**, **{counts['SUPERSEDED']} SUPERSEDED**, "
        f"**{counts['COMMITMENT']} COMMITMENT** (total {len(rows)}).",
        "",
        "Regra: ADR, jurídico e financeiro nunca são deletados. Superados ganham",
        "`superseded_by` e vão para `docs/decisions/archive/` quando o arquivo é",
        "movido; nesta árvore os três superados ainda estão em `docs/ADR/`.",
    ]
    INDEX.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"INDEX: {len(rows)} ADRs ({counts})")


if __name__ == "__main__":
    main()
