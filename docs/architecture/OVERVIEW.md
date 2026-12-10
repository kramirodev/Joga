---
title: Visão geral da arquitetura
status: IMPLEMENTED
domain: architecture
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app
  - backend/workers
  - mobile/src
  - web/src
adr_refs: [ADR-0007, ADR-0009, ADR-0025, ADR-0026, ADR-0049]
supersedes: []
---

# Visão geral

O JOGA é um produto mobile (Android/iOS) com backend FastAPI em monólito modular,
PostgreSQL/PostGIS como fonte da verdade e um painel web interno. O app nunca acessa o
banco; tudo passa por contratos HTTP/WebSocket versionados em `/api/v1`.

> Estado: **as-built**. O que está descrito aqui foi lido do código em `23a5dcc`.
> O alvo técnico antigo está em `docs/JOGA_DOCUMENTACAO_TECNICA.md`.

## Stack real

| Camada | Tecnologia | Path |
|---|---|---|
| App mobile | React Native + TypeScript (Expo development build) | `mobile/src` |
| Painel interno | React + TypeScript + Vite | `web/src` |
| API | Python + FastAPI | `backend/app` |
| Workers | Processo Python separado | `backend/workers` |
| Banco | PostgreSQL + PostGIS (SQLAlchemy/psycopg) | `backend/app/infrastructure/database` |
| Migrações | Alembic | `backend/migrations` |
| Push | Expo Push Service (adaptador) | `backend/app/modules/push` |
| Tempo real | WebSocket em memória do processo | `backend/app/modules/realtime` |

## Camadas e direção de dependência

```mermaid
flowchart TD
  APP[App mobile] --> API[API /api/v1]
  WEB[Painel web] --> API
  API --> SVC[Serviços de domínio]
  SVC --> MODEL[Modelos SQLAlchemy]
  MODEL --> DB[(PostgreSQL/PostGIS)]
  SVC --> OUTBOX[Outbox]
  OUTBOX --> WORKER[Worker de notificações]
  WORKER --> PUSH[Expo Push]
  WORKER --> WS[WebSocket]
```

- Composição: `backend/app/main.py` (`create_app`, `/api/v1`).
- Router agregado: `backend/app/api/v1/router.py`.
- Sessão por request: `backend/app/infrastructure/database/dependency.py`.
- Base ORM única: `backend/app/infrastructure/database/base.py`.

**Não existe camada de repositórios.** Consultas SQLAlchemy ficam nos serviços e, em
alguns routers, na própria API (ex.: `backend/app/api/v1/matches.py`). Isso é uma
característica real do as-built, não uma abstração futura.

## Entrypoints

| Entrypoint | Path | Como sobe |
|---|---|---|
| API | `backend/app/main.py` | `uvicorn app.main:app` (`deploy/start.sh`) |
| Worker de push/notificação | `backend/workers/notification_dispatch.py` | `python -m workers.notification_dispatch` |
| Migrações | `backend/migrations/env.py` | `alembic upgrade head` |
| Scripts operacionais | `backend/scripts/*.py` | `python -m scripts.<nome>` |
| WebSocket | `backend/app/api/v1/ws.py` | mesmo processo da API |

## Fonte da verdade e limites

- PostgreSQL é a autoridade de partidas, resultados, reservas, rating e ledger.
- Redis **não existe no código** hoje; WebSocket é memória local do processo.
- O worker de push não tem lock: entrega é “at least once” e pode duplicar.
- Matchmaking, rating, avanço de partidas e liberação financeira rodam por scripts; não
  há scheduler declarado no repositório além do cron de e-mail.
- O detalhe de cada fluxo está em `docs/architecture/DATA_FLOW.md`; os módulos em
  `docs/architecture/MODULES.md`.

## Decisões arquiteturais relacionadas

- Monólito modular e contratos versionados: `docs/ADR/0007-hierarquia-documental-e-roadmap.md`.
- Expo development build: `docs/ADR/0009-estrategia-react-native-expo-vs-cli.md`.
- Rating separado de Trust Factor: `docs/ADR/0025-sistema-competitivo-mmr-e-rankings.md`.
- Outbox e tempo real: `docs/ADR/0026-comunicacao-tempo-real-e-amigos.md`.
- Unidade financeira e custódia: `docs/ADR/0049-modelo-tributario-da-intermediacao.md`.
