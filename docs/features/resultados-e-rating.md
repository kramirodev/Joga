---
title: Resultados, disputas e rating
status: IMPLEMENTED
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/results
  - backend/app/modules/ratings
  - backend/app/modules/matches
  - backend/scripts/apply_ratings.py
adr_refs: [ADR-0008, ADR-0023, ADR-0025, ADR-0041]
supersedes: []
---

# Resultados, disputas e rating

Fluxo que atravessa `results`, `matches`, `ratings`, `season` e `moderation`. Estado
real: backend implementado; UI mobile cobre o relato principal, mas não todo o fluxo.

## Card de resposta

**O que é:** relato de resultado, disputa e aplicação idempotente de MMR.
**Paths:** `backend/app/modules/results/service.py` · `ratings/service.py` · `ratings/engine.py` · `backend/scripts/apply_ratings.py`.
**Regras:** (1) partida em disputa não altera MMR; (2) evento único por `(match_id,user_id,algorithm_version)`; (3) histórico append-only.
**Estado:** IMPLEMENTED (UI de disputa parcial).
**Ver:** [view de resultados e rating](../views/resultados-e-rating.md) · ADR 0008/0023/0025.

## Resultado

- Três resultados: equipe A, equipe B ou empate esportivo quando o formato permite.
- Janela de 10 min controlada pelo backend; quórum `ceil(elegíveis/2)`.
- Regra de 50%: abaixo finaliza; exatamente 50% abre segunda rodada de 5 min; acima abre
  disputa. Votos ausentes/anulados não entram no denominador; não há terceira rodada.
- Evidência textual privada, até 2.000 caracteres, uma por participante por disputa.
- Decisão humana auditável; partida disputada não altera MMR.
- Paths: `backend/app/modules/results/`, `backend/app/api/v1/results.py`.

## Rating (Q3)

1. `results` finaliza a partida (`FINALIZED`).
2. `backend/scripts/apply_ratings.py` chama `RatingService.apply_match`.
3. O serviço abre a partida com `FOR UPDATE`
   (`backend/app/modules/ratings/service.py`).
4. Se já existe `RatingEvent` da mesma `algorithm_version`, retorna `already_applied`.
5. `backend/app/modules/ratings/engine.py` calcula Glicko-2 por time.
6. Atualiza `rating_accounts` e insere `rating_events` por participante `checked_in`.

Proteção contra aplicação dupla:

- lock pessimista na partida;
- contagem de `rating_events` antes de aplicar;
- unique `(match_id, user_id, algorithm_version)` na migração
  `backend/migrations/versions/a3f7c9e2d641_add_ratings_and_trust_events.py`.

## Trust Factor

- Separado do MMR; score oculto.
- Eventos e pesos em `backend/app/modules/ratings/trust.py` (ADR 0041).
- Denúncia isolada não pune automaticamente.

## Lacunas

- UI de confirmação de resultado, segunda rodada e disputa incompleta no mobile.
- Retenção provisória (ADR 0024) a revisar no 19A.
- Operadores da CLI (`JOGA_REVIEW_OPERATORS`) a configurar.
- Painel administrativo de rating não faz parte do escopo.
