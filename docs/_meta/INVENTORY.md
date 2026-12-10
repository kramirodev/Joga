---
title: Inventário documental
status: IMPLEMENTED
domain: meta
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Inventário documental

Auditoria somente leitura (Gate 3), consolidada. O detalhe por arquivo está em
`docs/_meta/TRACEABILITY.md` — artefato de auditoria contra `23a5dcc` que **não foi
copiado** para este PR (fica no backup de 2026-12-10, junto de BASELINE/MEASUREMENT/
REPORT/DISPOSITION). Os números abaixo descrevem aquela árvore, não o estado atual. A
numeração de ADR foi reconciliada em 2026-12-10: a assinatura passou de `0070` para `0094`.

## Números medidos

| Grupo | Quantidade |
|---|---:|
| `docs/` | 113 (112 `.md` + 1 `.xlsx`) |
| ADRs | 75 |
| `harness/build/` | 45 |
| `founder/` | 4 |
| `docs/proposals/` | 1 |
| `docs/inteligencia-usuarios/` | 11 |
| `harness/build-log.md` | 1 |
| `GOALS.md` + `PLANS.md` | 2 |

## Classificação

| Classe | Uso |
|---|---|
| KEEP | canônico permanece (ADRs, GOALS, PLANS, docs já no destino) |
| MERGE | conteúdo consolidado em um canônico + arquivo integral em `docs/archive/` |
| ARCHIVE | histórico (harness/build) |
| REVIEW | não cabe em bucket explícito; decisão registrada em OPEN_QUESTIONS |

Não há `REMOVE`: nenhum par de arquivos tem SHA-256 idêntico. As duas versões do então
ADR 0070 (assinatura — hoje **0094** — e pedido de entrada em clã) têm hashes distintos.

## Duplicações e sobreposições principais

- Técnica × DATA_MODEL × CONTRATO_RESERVAS × ESPECIFICACAO_TEMPORADA.
- ADR 0049 × DECISOES_BACKEND_ADR_0049 × PENDENCIAS.
- PENDENCIAS × BACKLOG × PLANS.
- RUNBOOK × DEPLOY_DEMO × BUILD_ANDROID × SETUP.
- BRAND_ASSETS × ASSETS_SVG × CARD_PERFIL.
- Catálogo: decisão 28/11 × ADR 0094 × parecer × founder.

## Contradições

Registradas em `docs/_meta/OPEN_QUESTIONS.md` (C1–C14). As materiais são catálogo,
tamanhos, reembolso e passe; as demais são superações explícitas.

## Futuros preservados

- Fases 14B, 15B, 16 UI, 17, 18, 19A, 19B.
- ADRs 0030, 0031, 0055, 0056, 0068, 0094.
- Migração de assinaturas, NFS-e operacional, pareceres, custódia C, KYC/CNPJ.
- Itens de `PENDENCIAS`/`BACKLOG` (MP-01…MP-10, C-01…C-09).

## Itens REVIEW (sem bucket na missão)

- `founder/facts.md`, `founder/catalogo-revisado.md`, `founder/pricing-strategy.md`
  (preços/catálogo) → `docs/decisions/_meta/` + ADR 0079 (catálogo) e 0094 (assinatura).
- `founder/competitor-matrix.md` → `docs/research/competitors.md`.
- `docs/dados/quadras_publicas_rj.xlsx` → `docs/research/dados/`.
