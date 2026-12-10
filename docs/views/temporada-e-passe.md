---
title: View — Temporada, passe e tickets
status: GENERATED
domain: views
generated_from: ["docs/features/temporada-e-passe.md", "docs/product/ROADMAP.md", "docs/features/FEATURES_INDEX.md"]
source_hashes: {"docs/features/temporada-e-passe.md": "72be7f95d99d84e904f5e1dd4898be10b2697f832616eaa2c73059cc1b8b3c7d", "docs/product/ROADMAP.md": "4498f338266b22a8d018209317a53357e783a4e0590873be5ffdd2c49452e8c6", "docs/features/FEATURES_INDEX.md": "2291e6016bb928e49e63748be30d779515428d7c85eb00f0f025b0b0eb1710ad"}
generated_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Temporada, passe e tickets — estado e plano

<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->

**Status do doc de feature:** `PARTIAL`.

## Estado

**O que é:** temporada, XP, passe e tickets; o preço está em transição.
**Paths:** `backend/app/modules/season/service.py` · `passes/service.py` · `tickets/service.py` · `pricing/service.py`.
**Regras:** (1) ticket é exibição/consumo 1:1, não unidade contábil; (2) franquia do passe é mensal e não acumula; (3) item cosmético não altera competitividade.
**Estado:** PARTIAL (protótipo 14D; catálogo 28/11 não é ADR).
**Ver:** [view de temporada e passe](../views/temporada-e-passe.md) · ADR 0043/0049/0094.

## Planejado / futuro

| Item | Estado | Fonte |
|---|---|---|
| Catálogo mensal 20/40/70 + passe de R$ 42,50 | PLANNED_CONFIRMED | `docs/ADR/0079-catalogo-mensal-e-passe-de-temporada.md` |
| Assinatura com franquia mensal expirável | PLANNED_CONFIRMED | `docs/ADR/0094-assinatura-com-franquia-mensal-expiravel.md` |
| Quadra pública gratuita (sem valor/taxa/ticket/repasse) | PLANNED_CONFIRMED | `docs/ADR/0055-quadra-publica-gratuita.md` |
| Reembolso de pacote/passe e inventário/loadout | PLANNED_CONFIRMED | `PLANS.md` 14D |
| Percentual final da taxa e política de reembolso de passe | parecer | ADR 0049 |
| Migração de assinaturas ativas para o catálogo novo | dependência de 14E | ADR 0094, decisão 28/11 (ADR 0079) |

## Índice de features

| Temporada, passe e tickets | PARTIAL | XP, trilha, passe, franquia, tickets e cosméticos | `season`, `passes`, `tickets` | `backend/app/modules/season/`, `backend/app/modules/passes/` | `features/temporada-e-passe.md` |

## Fonte

- `docs/features/temporada-e-passe.md`
- `docs/product/ROADMAP.md`
- `docs/features/FEATURES_INDEX.md`
