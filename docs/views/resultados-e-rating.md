---
title: View — Resultados, disputas e rating
status: GENERATED
domain: views
generated_from: ["docs/features/resultados-e-rating.md", "docs/product/ROADMAP.md", "docs/features/FEATURES_INDEX.md"]
source_hashes: {"docs/features/resultados-e-rating.md": "c441f3eaba02af50f46f551d51d95e66b894f520d463e428011cff23b14c0e02", "docs/product/ROADMAP.md": "4498f338266b22a8d018209317a53357e783a4e0590873be5ffdd2c49452e8c6", "docs/features/FEATURES_INDEX.md": "2291e6016bb928e49e63748be30d779515428d7c85eb00f0f025b0b0eb1710ad"}
generated_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Resultados, disputas e rating — estado e plano

<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->

**Status do doc de feature:** `IMPLEMENTED`.

## Estado

**O que é:** relato de resultado, disputa e aplicação idempotente de MMR.
**Paths:** `backend/app/modules/results/service.py` · `ratings/service.py` · `ratings/engine.py` · `backend/scripts/apply_ratings.py`.
**Regras:** (1) partida em disputa não altera MMR; (2) evento único por `(match_id,user_id,algorithm_version)`; (3) histórico append-only.
**Estado:** IMPLEMENTED (UI de disputa parcial).
**Ver:** [view de resultados e rating](../views/resultados-e-rating.md) · ADR 0008/0023/0025.

## Planejado / futuro

| Item | Estado | Fonte |
|---|---|---|
| Retenção definitiva de resultados/comunicação | PLANNED_CONFIRMED | ADR 0024, ADR 0027 |

## Índice de features

| Resultados e disputas | IMPLEMENTED | Relatos, quórum, segunda rodada, disputa e revisão humana | `results` | `backend/app/modules/results/`, `backend/app/api/v1/results.py` | `features/resultados-e-rating.md` |
| Rating e Trust Factor | IMPLEMENTED | Glicko-2 idempotente, histórico append-only e Trust separado | `ratings` | `backend/app/modules/ratings/`, `backend/scripts/apply_ratings.py` | `features/resultados-e-rating.md` |

## Fonte

- `docs/features/resultados-e-rating.md`
- `docs/product/ROADMAP.md`
- `docs/features/FEATURES_INDEX.md`
