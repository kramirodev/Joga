---
title: View — Notificações, outbox e tempo real
status: GENERATED
domain: views
generated_from: ["docs/features/notificacoes-e-outbox.md", "docs/product/ROADMAP.md", "docs/features/FEATURES_INDEX.md"]
source_hashes: {"docs/features/notificacoes-e-outbox.md": "58b127f428a6de500917f815d4199db186097f0a5b61f457275d27eba1ef4898", "docs/product/ROADMAP.md": "4498f338266b22a8d018209317a53357e783a4e0590873be5ffdd2c49452e8c6", "docs/features/FEATURES_INDEX.md": "2291e6016bb928e49e63748be30d779515428d7c85eb00f0f025b0b0eb1710ad"}
generated_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Notificações, outbox e tempo real — estado e plano

<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->

**Status do doc de feature:** `PARTIAL`.

## Estado

**O que é:** outbox transacional que entrega push e WebSocket.
**Paths:** `backend/app/modules/notifications/service.py` · `outbox/service.py` · `push/expo.py` · `backend/workers/notification_dispatch.py`.
**Regras:** (1) notificação + evento na mesma transação; (2) retry com backoff; (3) WebSocket é local ao processo.
**Estado:** PARTIAL (push real e fan-out pendentes).
**Ver:** [view de notificações](../views/notificacoes-e-outbox.md) · ADR 0026/0074.

## Planejado / futuro

| Item | Estado | Fonte |
|---|---|---|
| Push real (Expo/FCM/APNs) | PLANNED_CONFIRMED | `docs/PENDENCIAS.md`, ADR 0074 |

## Índice de features

| Tempo real e notificações | IMPLEMENTED/PARTIAL | Outbox, central persistida, push Expo e WebSocket local | `notifications`, `outbox`, `push`, `realtime` | `backend/app/modules/notifications/`, `backend/workers/notification_dispatch.py` | `features/notificacoes-e-outbox.md` |

## Fonte

- `docs/features/notificacoes-e-outbox.md`
- `docs/product/ROADMAP.md`
- `docs/features/FEATURES_INDEX.md`
