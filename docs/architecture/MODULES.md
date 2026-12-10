---
title: Módulos do backend
status: IMPLEMENTED
domain: architecture
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules
  - backend/workers
adr_refs: [ADR-0025, ADR-0026, ADR-0033, ADR-0049, ADR-0074]
supersedes: []
---

# Módulos do backend

`backend/app/modules/` tem **34 entradas**: 33 pacotes de domínio + `__init__.py`.
A tabela abaixo é a responsabilidade real de cada pacote, com dependências de módulo
observadas por imports. Não é documentação função a função.

| Módulo | Responsabilidade | Arquivos-chave | Depende de |
|---|---|---|---|
| `avatar` | Avatar do jogador e importação temporária do Instagram | `service.py`, `models.py`, `storage.py` | identity, ratelimit, venues |
| `bookings` | Reserva, participantes, holds, T1/T2/T3, presença, substituição, cancelamento | `service.py`, `models.py`, `presence.py` | fiscal, identity, ledger, matchmaking, notifications, organizations, payments, pricing, profile, ratings, season, tickets, venues |
| `catalog` | Catálogo de esportes/formatos e publicação de quadras | `sports.py`, `platform_venues.py` | bookings, clans, matches, matchmaking, organizations, pricing, profile, ratings, venues, visual |
| `chat` | Chat textual por lobby, persistido antes da entrega | `service.py`, `models.py` | identity, matchmaking, outbox |
| `clans` | Clãs, papéis, convites, chat e troféus | `service.py`, `models.py` | identity, notifications, social |
| `email` | E-mail transacional e drenagem da Outbox | `deliveries.py`, `dispatcher.py`, `inline_drain.py` | identity, outbox |
| `fiscal` | Intenção/resultado de NFS-e (não emite nota) | `service.py`, `models.py` | identity |
| `geo` | CEP → coordenada com cache persistente | `service.py`, `models.py` | identity, profile |
| `idempotency` | Replay/conflito de POST por hash do corpo | `service.py`, `models.py` | identity |
| `identity` | Contas, OTP, passkeys, senhas, sessões, dispositivos, auditoria | `accounts.py`, `sessions.py`, `models.py` | email, profile |
| `ledger` | Ledger de dupla entrada e conciliação | `service.py`, `flow.py`, `models.py` | bookings, identity, passes, payments, pricing, tickets |
| `legal` | Termos de uso, versões e aceite | `service.py`, `models.py` | identity |
| `matches` | Ciclo de vida da partida e capitães | `service.py`, `models.py` | identity, matchmaking, notifications, profile, season |
| `matchmaking` | Fila persistente, política e formação de lobbies | `service.py`, `policy.py`, `models.py` | identity, matches, profile, ratings |
| `moderation` | Denúncias, revisão humana, medidas e apelações | `service.py`, `models.py`, `classifier.py` | chat, identity, matchmaking, notifications, ratings |
| `notifications` | Central persistida e dispatcher Outbox → push/WS | `service.py`, `dispatch.py`, `models.py` | identity, outbox, push, realtime |
| `organizations` | Organizações, membros, CNPJ e permissões | `service.py`, `permissions.py`, `models.py` | identity, profile |
| `outbox` | Fila transacional genérica | `service.py`, `models.py` | identity |
| `passes` | Assinatura do passe e franquia mensal | `service.py`, `models.py`, `plans.py` | identity, ledger, tickets |
| `payments` | Pix/PSP, webhooks, reembolso, compras e repasse | `service.py`, `purchase.py`, `financial.py`, `adapter.py` | bookings, identity, ledger, matchmaking, passes, tickets |
| `pricing` | Faixas de preço e ingressos por faixa/time | `service.py`, `models.py`, `suggest.py` | identity |
| `profile` | Perfil, disponibilidade, região, CEP/CPF e descoberta | `service.py`, `models.py`, `cep.py`, `cpf.py` | identity |
| `push` | Tokens de dispositivo e envio Expo | `service.py`, `expo.py` | identity, social |
| `ratelimit` | Contadores de janela fixa | `service.py`, `models.py` | identity |
| `ratings` | MMR Glicko-2, Trust Factor e colocação | `engine.py`, `service.py`, `trust.py` | identity, matches, matchmaking, profile, season |
| `realtime` | Registry de WebSocket e publicação | `manager.py`, `notifications.py` | — |
| `results` | Relatos, rodadas, disputas e decisão | `service.py`, `policy.py`, `cleanup.py` | clans, identity, matches, matchmaking, profile, ratelimit, season |
| `season` | Temporadas, XP, níveis, streak, missões e badges | `service.py`, `models.py` | identity, tickets |
| `social` | Amizades, bloqueios, convites e tokens de push | `service.py`, `models.py` | chat, identity, matchmaking, notifications, outbox, profile, ratelimit |
| `stats` | Estatísticas e rede agregada | `service.py` | bookings, matches, matchmaking, venues |
| `tickets` | Carteira de ingressos, lotes e consumo | `service.py`, `models.py` | bookings, identity, ledger, pricing |
| `venues` | Quadras, agenda, disponibilidade, bloqueios e fotos | `service.py`, `models.py`, `discovery.py` | bookings, organizations, pricing, profile |
| `visual` | Catálogo cosmético e desbloqueios | `service.py`, `models.py`, `seed.py` | identity |

## Invariantes transversais

- Escritas críticas usam transação e `SELECT ... FOR UPDATE` (reserva, partida, rating,
  ledger, pagamento).
- Idempotência por chave única: `ledger_transactions.idempotency_key`,
  `notifications.idempotency_key`, `rating_events (match_id, user_id, algorithm_version)`,
  `bookings.lobby_id`, `purchase_payments (kind, reference_id)`.
- Partida disputada não altera MMR: `matches` + `results` + `ratings`.
- Ticket é unidade de exibição/consumo, não unidade contábil (ADR 0049).
- CPF é cifrado e nunca exposto; um CPF = uma conta (ADR 0065).

## Dívidas arquiteturais observadas

- `bookings/service.py` e `payments/service.py` são grandes e têm acoplamento circular
  potencial, mitigado por imports locais.
- WebSocket não escala entre processos.
- Dispatcher de push sem lock (pode duplicar em concorrência).
- `payout_requires_fiscal_document` existe na configuração, mas não tem consumidor.
