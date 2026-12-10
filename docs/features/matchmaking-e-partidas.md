---
title: Matchmaking e partidas
status: IMPLEMENTED
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/matchmaking
  - backend/app/modules/matches
  - backend/app/api/v1/matchmaking.py
  - backend/scripts/run_matchmaking.py
adr_refs: [ADR-0020, ADR-0057]
supersedes: []
---

# Matchmaking e partidas

Fluxo que atravessa `matchmaking`, `matches`, `profile`, `ratings`, `notifications` e
`bookings`. A pergunta “onde a partida é formada” tem resposta exata abaixo.

## Card de resposta

**O que é:** fila persistente que forma lobby e partida.
**Paths:** `backend/app/modules/matchmaking/service.py` · `policy.py` · `backend/scripts/run_matchmaking.py` · `backend/app/modules/matches/service.py`.
**Regras:** (1) a API só enfileira; a formação é script/worker; (2) `FOR UPDATE SKIP LOCKED` evita dupla formação; (3) lobby+participantes+match na mesma transação.
**Estado:** IMPLEMENTED (sem scheduler declarado).
**Ver:** [view de matchmaking](../views/matchmaking-e-partidas.md) · ADR 0020/0057.

## Formação (Q1)

1. App entra/sai da fila em `POST/DELETE /matchmaking/queue`
   (`backend/app/api/v1/matchmaking.py`).
2. `MatchmakingService.enqueue` grava `QueueEntry` `waiting` com TTL
   (`backend/app/modules/matchmaking/service.py`).
3. O **script** `backend/scripts/run_matchmaking.py` chama `run_once` e `_form_all`.
4. A seleção usa `FOR UPDATE SKIP LOCKED`; a política aplica região, quadra,
   disponibilidade e balanceamento (`backend/app/modules/matchmaking/policy.py`).
5. `_create_lobby` grava `Lobby` + `LobbyParticipant` + `MatchmakingRun` e chama
   `create_match_for_lobby` (`backend/app/modules/matches/service.py`).
6. `matches` cria `Match` em `PENDING_CONFIRMATION`, capitães, transição inicial e
   notificação `match_created`.

Não existe endpoint HTTP que forme partida; a API só enfileira/consulta.

## Ciclo da partida

- Estados e transições em `backend/app/modules/matches/models.py` e
  `backend/app/modules/matches/service.py`.
- Confirmação, check-in, substituição, cancelamento e avanço por
  `backend/app/api/v1/matches.py`.
- Transições auditáveis em `match_state_transitions`.
- Consumo do lobby pela reserva em `backend/app/modules/bookings/service.py`.

## Fila multi-entrada

- Múltiplas entradas, substituição atômica e sorteio (ADR 0057).
- Entrada `waiting` única por usuário/formato/modo; TTL.
- Região obrigatória; restrição ranqueada por Trust Factor.
- Paths: `backend/app/modules/matchmaking/`, `backend/app/api/v1/matchmaking.py`.

## Lacunas

- Scheduler de matchmaking não está declarado no repositório (só script).
- UI mobile de alguns estados ainda parcial.
