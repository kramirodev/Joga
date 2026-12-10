"""Gera docs/_meta/DISPOSITION.json para o gate de preservação (T2).

Uso: python scripts/knowledge/build_disposition.py
Não move nada. Registra sha256, frase única e destino canônico de cada arquivo
arquivado (ADR superado, doc grande, harness, inteligência).
"""
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "docs" / "_meta" / "DISPOSITION.json"

CANONICAL = {
    "JOGA_DOCUMENTACAO_TECNICA.md": ("docs/architecture/OVERVIEW.md", "monólito modular"),
    "JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md": ("docs/product/PRODUCT_CONTEXT.md", "Três pilares"),
    "DECISOES_BACKEND_ADR_0049.md": ("docs/ADR/0049-modelo-tributario-da-intermediacao.md", "0049"),
    "PENDENCIAS.md": ("docs/product/ROADMAP.md", "14B"),
    "BACKLOG_MERCADO_PAGO_E_CONTRATOS.md": ("docs/product/ROADMAP.md", "MP-01"),
    "ESPECIFICACAO_TEMPORADA_E_CATALOGO.md": ("docs/features/temporada-e-passe.md", "franquia mensal"),
    "CONTRATO_RESERVAS_APP.md": ("docs/features/reservas.md", "T1"),
    "ESPECIFICACAO_DADOS_FINANCEIROS.md": ("docs/features/financeiro.md", "ledger"),
    "CARD_PERFIL_E_TEMAS_ESPECIFICACAO.md": ("docs/features/perfil-e-temas.md", "9:16"),
    "DEPLOY_DEMO.md": ("docs/ops/DEPLOY.md", "render.yaml"),
    "BUILD_ANDROID.md": ("docs/ops/DEPLOY.md", "arm64"),
    "PRIVACIDADE_CPF_E_RETENCAO.md": ("docs/security/PRIVACY.md", "AES-256-GCM"),
    "JURIDICO_PENDENCIAS.md": ("docs/legal/PENDENCIAS.md", "parecer"),
    "TERMO_DE_REFERENCIA_PARECERES.md": ("docs/legal/PARECERES.md", "parecer"),
    "PESQUISA_PSP_CUSTODIA_SPLIT_2026-11-15.md": ("docs/research/pagamentos.md", "custódia"),
    "ESTUDO_EMISSAO_FISCAL_E_REPASSE.md": ("docs/research/fiscal.md", "NFS-e"),
    "PARECER_FINANCEIRO_ASSINATURA_2026-11-28.md": ("docs/research/financeiro.md", "margem"),
    "PEDIDO_FINANCEIRO_ASSINATURA.md": ("docs/research/financeiro.md", "margem"),
    "BRAND_ASSETS.md": ("docs/brand/ASSETS.md", "Wordmark"),
    "ASSETS_SVG_INVENTARIO.md": ("docs/brand/ASSETS.md", "ícones"),
    "TELAS_DESATIVADAS.md": ("docs/features/financeiro.md", "JOGA_TICKET_PURCHASE_ENABLED"),
    "0002-nome-joga-e-repositorio-vinculado.md": ("docs/ADR/0004-nome-do-produto-joga.md", "Nome do produto"),
    "0006-resultados-preliminares-da-prova-mobile.md": ("docs/ADR/0009-estrategia-react-native-expo-vs-cli.md", "Expo"),
    "0038-desistencia-apos-confirmacao-e-ausencias.md": ("docs/ADR/0039-politica-consolidada-cancelamento-substituicao-ausencia.md", "cancelamento"),
}


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def phrase(path: Path) -> str:
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("# "):
            return line[2:].strip()
    return path.stem


def main() -> None:
    entries = []
    for path in sorted((ROOT / "docs" / "archive").rglob("*.md")):
        if path.name == "README.md":
            continue
        rel = path.relative_to(ROOT).as_posix()
        canonical, cphrase = CANONICAL.get(path.name, ("docs/archive/README.md", "Arquivo histórico"))
        entries.append({
            "source": rel,
            "kind": "archive",
            "sha256": sha(path),
            "unique_phrase": phrase(path),
            "canonical": canonical,
            "canonical_phrase": cphrase,
        })
    for path in sorted((ROOT / "docs" / "decisions" / "archive").glob("*.md")):
        if path.name == "README.md":
            continue
        rel = path.relative_to(ROOT).as_posix()
        canonical, cphrase = CANONICAL.get(path.name, ("docs/decisions/INDEX.md", "SUPERSEDED"))
        entries.append({
            "source": rel,
            "kind": "adr",
            "sha256": sha(path),
            "unique_phrase": phrase(path),
            "canonical": canonical,
            "canonical_phrase": cphrase,
        })
    MANIFEST.write_text(json.dumps({"generated_at": "2026-12-05", "entries": entries}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"DISPOSITION.json: {len(entries)} entradas")


if __name__ == "__main__":
    main()
