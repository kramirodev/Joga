---
title: Mapa de sistema
status: IMPLEMENTED
domain: architecture
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app
  - backend/workers
  - mobile/src
  - web/src
adr_refs: [ADR-0026, ADR-0035, ADR-0049, ADR-0074]
supersedes: []
---

# Mapa de sistema

Componentes reais e suas fronteiras. Cada caixa aponta para um path existente.

```mermaid
flowchart LR
  subgraph Clients
    MOB[Mobile<br/>mobile/src]
    PAN[Painel interno<br/>web/src]
  end
  subgraph API["FastAPI /api/v1"]
    AUTH[Identidade/sessão]
    QUEUE[Fila/matchmaking]
    MATCH[Partidas/resultados]
    BOOK[Reservas]
    PAY[Pagamentos/ledger]
    FISC[Fiscal]
    SOC[Social/clãs/moderação]
    NOTIF[Notificações]
  end
  subgraph Data
    PG[(PostgreSQL/PostGIS)]
    OB[(outbox_events)]
  end
  WORKER[Worker de push]
  EXPO[Expo Push]
  WS[WebSocket]
  PSP[Mercado Pago]

  MOB --> API
  PAN --> API
  API --> PG
  API --> OB
  PAY --> PSP
  OB --> WORKER
  WORKER --> EXPO
  WORKER --> WS
  WS --> MOB
```

## Fronteiras

| Fronteira | Regra | Evidência |
|---|---|---|
| Cliente → API | Somente HTTP/WebSocket versionado; nunca banco | `backend/app/main.py`, `backend/app/api/v1/router.py` |
| API → domínio | Router fino; regra no serviço | `backend/app/api/v1/`, `backend/app/modules/` |
| Domínio → banco | SQLAlchemy na mesma transação | `backend/app/infrastructure/database/` |
| Domínio → Outbox | Evento nasce na transação do fato | `backend/app/modules/outbox/service.py` |
| Worker → push | Consome Outbox, não o domínio | `backend/workers/notification_dispatch.py` |
| API → PSP | Webhook autenticado + consulta server-to-server | `backend/app/modules/payments/service.py` |
| Painel → API | Mesma API, cookie HttpOnly + CSRF | `backend/app/api/v1/web_auth.py` |

## O que não existe (apesar de citações antigas)

- Redis como dependência de runtime: não há cliente Redis em `backend/requirements.lock`.
- Fan-out de WebSocket entre processos: `backend/app/modules/realtime/manager.py` é local.
- Microserviços, Kafka ou Kubernetes.
- Site público para jogadores.

## Onde cada assunto vive

| Assunto | Doc canônico |
|---|---|
| Fluxos de código (Q1–Q5) | `docs/architecture/DATA_FLOW.md` |
| Módulos e dependências | `docs/architecture/MODULES.md` |
| Modelo de dados | `docs/architecture/DATA_MODEL.md` |
| Features | `docs/features/FEATURES_INDEX.md` |
| Operação | `docs/ops/RUNBOOK.md` |
| Segurança | `docs/security/THREAT_MODEL.md` |
