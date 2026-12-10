---
title: Fluxos de dados
status: IMPLEMENTED
domain: architecture
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules
  - backend/workers
  - backend/migrations
adr_refs: [ADR-0020, ADR-0023, ADR-0025, ADR-0026, ADR-0033, ADR-0035, ADR-0040, ADR-0049]
supersedes: []
---

# Fluxos de dados

Os cinco fluxos abaixo são o ground truth usado na medição (Gate 11). Cada passo tem
path real. Não há endpoint HTTP que forme partida ou aplique rating: esses passos são
scripts.

## Q1 — Matchmaking: onde a partida é formada

```mermaid
sequenceDiagram
  participant App
  participant API as api/v1/matchmaking.py
  participant MM as modules/matchmaking
  participant M as modules/matches
  participant DB
  App->>API: POST /matchmaking/queue
  API->>MM: MatchmakingService.enqueue
  MM->>DB: queue_entries (waiting)
  Note over MM: script run_matchmaking.py
  MM->>DB: FOR UPDATE SKIP LOCKED
  MM->>MM: policy + balance_teams_by_rating
  MM->>DB: lobbies + lobby_participants + matchmaking_runs
  MM->>M: create_match_for_lobby
  M->>DB: matches (PENDING_CONFIRMATION)
  M->>DB: notifications + outbox
```

- API: `backend/app/api/v1/matchmaking.py` (`enqueue`, `replace_queue`, `queue_state`, `leave_queue`).
- Fila: `backend/app/modules/matchmaking/service.py` (`enqueue`, `_lock_waiting`, `_form_group`, `_create_lobby`).
- Política: `backend/app/modules/matchmaking/policy.py`.
- Partida: `backend/app/modules/matches/service.py` (`create_match_for_lobby`).
- Consumo: `backend/app/api/v1/matches.py`, `backend/app/modules/bookings/service.py`.
- Disparo: `backend/scripts/run_matchmaking.py`.

## Q2 — Reserva → pagamento → ledger

```mermaid
sequenceDiagram
  participant App
  participant B as modules/bookings
  participant P as modules/payments
  participant L as modules/ledger
  participant DB
  App->>B: create booking
  B->>DB: bookings + participants + timer T1
  App->>B: accept (quadra)
  B->>DB: booking_holds + booking_payments PENDING
  App->>P: open_charges (Pix)
  P->>DB: payment_events
  PSP-->>P: webhook
  P->>P: record_webhook (idempotente)
  P->>B: register_payment_result
  B->>B: _confirm_if_all_paid
  B->>L: post_booking_confirmed (booking:{id}:confirm)
  L->>DB: ledger_transactions + ledger_entries
  B->>DB: fiscal_documents (intenção)
```

- Reserva: `backend/app/api/v1/bookings.py`, `backend/app/modules/bookings/service.py`.
- Preço/taxa: `backend/app/modules/payments/money.py`, `backend/app/modules/pricing`.
- Cobrança: `backend/app/api/v1/payments.py`, `backend/app/modules/payments/service.py`.
- Confirmação: `backend/app/modules/bookings/service.py` (`_confirm_if_all_paid`).
- Ledger: `backend/app/modules/ledger/flow.py` (`post_booking_confirmed`, `post_release`).
- Repasse: `backend/scripts/release_payments.py`, `backend/app/modules/payments/financial.py`.
- Migração: `backend/migrations/versions/26b70fd0fbc7_add_bookings_holds_and_timers.py`,
  `backend/migrations/versions/j3f4a5b6c7d8_*`.

## Q3 — Rating: cálculo, aplicação e proteção

```mermaid
flowchart LR
  R[results finaliza partida] --> S[matches FINALIZED]
  S --> A[ratings/service.apply_match]
  A --> LOCK[FOR UPDATE na partida]
  LOCK --> CHECK[rating_events existentes]
  CHECK -->|já aplicado| SKIP[already_applied]
  CHECK -->|novo| CALC[engine.rate_match]
  CALC --> DB[(rating_accounts + rating_events)]
```

- Cálculo: `backend/app/modules/ratings/engine.py` (`rate_match`, `ALGORITHM_VERSION`).
- Aplicação: `backend/app/modules/ratings/service.py` (`with_for_update`, checagem de eventos).
- Persistência: `backend/app/modules/ratings/models.py`.
- Proteção dupla: lock + contagem de eventos + unique
  `(match_id, user_id, algorithm_version)` em
  `backend/migrations/versions/a3f7c9e2d641_add_ratings_and_trust_events.py`.
- Disparo: `backend/scripts/apply_ratings.py`.

## Q4 — Outbox → push

```mermaid
flowchart LR
  D[Domínio] --> N[notifications + outbox_events<br/>mesma transação]
  N --> W[workers/notification_dispatch]
  W --> P[push/expo]
  W --> WS[realtime WebSocket]
  P --> EXPO[Expo Push]
  WS --> APP[App]
  APP --> H[GET /me/notifications]
```

- Criação: `backend/app/modules/notifications/service.py`.
- Outbox: `backend/app/modules/outbox/service.py`.
- Dispatcher: `backend/app/modules/notifications/dispatch.py`.
- Worker: `backend/workers/notification_dispatch.py`.
- Push: `backend/app/modules/push/service.py`, `backend/app/modules/push/expo.py`.
- Histórico: `backend/app/api/v1/notifications.py`.
- Garantia: notificação + evento na mesma transação; retry com backoff.
- Limite: WebSocket é local ao processo; push pode duplicar sem lock.

## Q5 — Fiscal: dependências e dependentes

```mermaid
flowchart LR
  BOOK[bookings] -->|record_document_intent| FISC[fiscal]
  PROFILE[profile: CPF cifrado] --> BOOK
  ORG[organizations: CNPJ] --> BOOK
  FISC --> DB[(fiscal_documents + takers)]
  PAYAPI[api/v1/payments] -->|lê FiscalDocument| FISC
```

- O módulo `fiscal` importa apenas `core.config`, `identity.clock` e seus modelos.
- Quem chama: `backend/app/modules/bookings/service.py` (intenção na confirmação);
  `backend/app/api/v1/payments.py` (leitura no extrato).
- Dependência indireta: `payments`, `pricing`, `passes`, `ledger` **não** importam fiscal.
- Limite real: `mark_issued`/`mark_failed` existem sem chamador; o gate
  `JOGA_PAYOUT_REQUIRES_FISCAL_DOCUMENT` não tem enforcement.

## Referências

- Modelo de dados: `docs/architecture/DATA_MODEL.md`.
- Regras de negócio: `docs/product/BUSINESS_RULES.md`.
- Features: `docs/features/FEATURES_INDEX.md`.
