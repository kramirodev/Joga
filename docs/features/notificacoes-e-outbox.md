---
title: Notificações, outbox e tempo real
status: PARTIAL
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/notifications
  - backend/app/modules/outbox
  - backend/app/modules/push
  - backend/app/modules/realtime
  - backend/workers
adr_refs: [ADR-0026, ADR-0027, ADR-0074]
supersedes: []
---

# Notificações, outbox e tempo real

Fluxo que atravessa `notifications`, `outbox`, `push`, `realtime`, `email` e o worker.
Estado real: central persistida e dispatcher implementados; push real e fan-out entre
processos ainda limitados.

## Card de resposta

**O que é:** outbox transacional que entrega push e WebSocket.
**Paths:** `backend/app/modules/notifications/service.py` · `outbox/service.py` · `push/expo.py` · `backend/workers/notification_dispatch.py`.
**Regras:** (1) notificação + evento na mesma transação; (2) retry com backoff; (3) WebSocket é local ao processo.
**Estado:** PARTIAL (push real e fan-out pendentes).
**Ver:** [view de notificações](../views/notificacoes-e-outbox.md) · ADR 0026/0074.

## Caminho de um evento (Q4)

1. O domínio cria a notificação e o evento **na mesma transação**
   (`backend/app/modules/notifications/service.py`).
2. `OutboxService.enqueue` grava `outbox_events` `PENDING`
   (`backend/app/modules/outbox/service.py`).
3. `backend/workers/notification_dispatch.py` drena e chama
   `dispatch_notifications` (`backend/app/modules/notifications/dispatch.py`).
4. Push vai para `backend/app/modules/push/expo.py`; WebSocket para
   `backend/app/modules/realtime/manager.py`.
5. O app reconcilia pelo histórico `GET /me/notifications`
   (`backend/app/api/v1/notifications.py`).

## Garantias

- Notificação + evento nascem juntos; falha de provedor não perde o fato.
- `notifications.idempotency_key` único; replay retorna a existente.
- Retry com backoff; canal `moderation` não gera push.
- Sem `JOGA_EXPO_PUSH_URL`, o sender é `None` e nada é fingido.

## Limites

- WebSocket é memória local do processo; o worker separado normalmente entrega 0.
- Não há Redis/fan-out entre processos.
- O dispatcher de push não tem lock: dois workers podem duplicar envio.
- E-mail usa a mesma Outbox com lock advisory próprio
  (`backend/app/modules/email/drain_lock.py`).

## Chat e amigos

- Chat por lobby persistido antes da entrega
  (`backend/app/modules/chat/`).
- Amizades, bloqueios e convites (`backend/app/modules/social/`).
- Retenção provisória (ADR 0027) a revisar no 19A.

## Referências

- ADRs: 0026, 0027, 0074.
- Arquivo integral: `docs/JOGA_DOCUMENTACAO_TECNICA.md` (seção de tempo real).
