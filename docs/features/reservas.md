---
title: Reservas e temporizadores
status: PARTIAL
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/bookings
  - backend/app/api/v1/bookings.py
  - backend/app/modules/payments
  - backend/app/modules/fiscal
adr_refs: [ADR-0033, ADR-0039, ADR-0040, ADR-0042, ADR-0049]
supersedes: []
---

# Reservas e temporizadores

Fluxo que atravessa `venues`, `bookings`, `payments`, `ledger`, `pricing`, `fiscal` e
`notifications`. Contrato HTTP completo: `docs/CONTRATO_RESERVAS_APP.md`.
Estado real: backend e parte do mobile; pagamentos reais bloqueados.

## Card de resposta

**O que é:** reserva de quadra com hold, T1/T2/T3, pagamento por vaga e repasse.
**Paths:** `backend/app/modules/bookings/service.py` · `backend/app/modules/payments/service.py` · `backend/app/modules/ledger/flow.py` · `backend/app/api/v1/bookings.py`.
**Regras:** (1) `bookings.lobby_id` é único; (2) só confirma com todas as vagas ativas pagas; (3) T1/T2/T3 são independentes e a substituição não reinicia T3.
**Estado:** PARTIAL (protótipo; dinheiro real bloqueado).
**Ver:** [view de reservas](../views/reservas.md) · ADR 0033/0039/0040.

## Máquina de estados (resumo)

```mermaid
stateDiagram-v2
  [*] --> REQUESTED
  REQUESTED --> HOLD_CONFIRMED
  HOLD_CONFIRMED --> PAYMENT_PENDING: aceite da quadra
  PAYMENT_PENDING --> CONFIRMED: todas as vagas pagas
  PAYMENT_PENDING --> EXPIRED: T2/T3
  CONFIRMED --> COMPLETED
  CONFIRMED --> CANCELLED
  CONFIRMED --> CANCELLED_BY_VENUE
  CONFIRMED --> CANCELLED_BY_PLAYER
```

Os nomes exatos e a matriz de transições estão em `backend/app/modules/bookings/models.py`
e nos testes de reserva. T1 = participação, T2 = resposta da quadra, T3 = confirmação/acesso;
cada timer tem prazo próprio controlado pelo backend (`booking_timers`).

## Invariantes

- Dois usuários não bloqueiam o mesmo intervalo: hold + constraint + transação.
- `bookings.lobby_id` é único; criação idempotente por lobby.
- Substituição não reinicia T3 nem duplica vaga/cobrança.
- Fluxo de crédito consome na confirmação; fluxo avulso exige todas as vagas pagas.
- Preço em duas linhas (`venue_price_cents` + `fee_cents`) e `total_cents` congelados.
- Pagamento só muda por evento autenticado ou consulta server-to-server.
- Repasse em `starts_at + 2h` (ADR 0040).

## Caminho no código

| Passo | Path |
|---|---|
| Criar reserva | `backend/app/api/v1/bookings.py`, `backend/app/modules/bookings/service.py` |
| Aceite da quadra / hold | `backend/app/modules/bookings/service.py` (`accept`) |
| Abrir cobrança | `backend/app/modules/payments/service.py` (`open_charges`) |
| Webhook/PSP | `backend/app/modules/payments/service.py` (`handle_webhook`) |
| Confirmar | `backend/app/modules/bookings/service.py` (`_confirm_if_all_paid`) |
| Ledger | `backend/app/modules/ledger/flow.py` (`post_booking_confirmed`) |
| Fiscal | `backend/app/modules/fiscal/service.py` (`record_document_intent`) |
| Repasse | `backend/scripts/release_payments.py`, `payments/financial.py` |

## Escopo real e lacunas

- Implementado: criação, holds, timers, presença, substituição, cancelamento, confirmação,
  repasse simulado e extrato.
- Parcial: pagamento real (14B), comprovante real, NFS-e operacional, painel 15B e
  conciliação externa.
- Bloqueado: dinheiro real até pareceres da ADR 0049 e custódia C.
- Regra de reembolso pós-confirmação: ADR 0039; ver `docs/product/BUSINESS_RULES.md`.

## Referências

- Regras: `docs/product/BUSINESS_RULES.md`.
- Financeiro: `docs/features/financeiro.md`.
- ADRs: 0033, 0039, 0040, 0042, 0049.
