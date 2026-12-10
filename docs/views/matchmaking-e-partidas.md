---
title: View — Matchmaking e partidas
status: GENERATED
domain: views
generated_from: ["docs/features/matchmaking-e-partidas.md", "docs/product/ROADMAP.md", "docs/features/FEATURES_INDEX.md"]
source_hashes: {"docs/features/matchmaking-e-partidas.md": "b181f2c847bf0bf9209579ad99587be81981b7e2efa2ea1cf2425f884aad0833", "docs/product/ROADMAP.md": "4498f338266b22a8d018209317a53357e783a4e0590873be5ffdd2c49452e8c6", "docs/features/FEATURES_INDEX.md": "2291e6016bb928e49e63748be30d779515428d7c85eb00f0f025b0b0eb1710ad"}
generated_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Matchmaking e partidas — estado e plano

<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->

**Status do doc de feature:** `IMPLEMENTED`.

## Estado

**O que é:** fila persistente que forma lobby e partida.
**Paths:** `backend/app/modules/matchmaking/service.py` · `policy.py` · `backend/scripts/run_matchmaking.py` · `backend/app/modules/matches/service.py`.
**Regras:** (1) a API só enfileira; a formação é script/worker; (2) `FOR UPDATE SKIP LOCKED` evita dupla formação; (3) lobby+participantes+match na mesma transação.
**Estado:** IMPLEMENTED (sem scheduler declarado).
**Ver:** [view de matchmaking](../views/matchmaking-e-partidas.md) · ADR 0020/0057.

## Planejado / futuro

| Item | Estado | Fonte |
|---|---|---|
| Kit da partida / equipamento | PLANNED_CONFIRMED | `docs/ADR/0030-kit-da-partida-e-equipamento.md` |

## Índice de features

| Filas e matchmaking | IMPLEMENTED | Fila persistente, política e formação transacional de lobby/partida | `matchmaking` | `backend/app/modules/matchmaking/`, `backend/app/api/v1/matchmaking.py` | `features/matchmaking-e-partidas.md` |
| Ciclo de partidas | IMPLEMENTED | Confirmação, check-in, substituição, cancelamento e avanço | `matches` | `backend/app/modules/matches/`, `backend/app/api/v1/matches.py` | `features/matchmaking-e-partidas.md` |

## Fonte

- `docs/features/matchmaking-e-partidas.md`
- `docs/product/ROADMAP.md`
- `docs/features/FEATURES_INDEX.md`
