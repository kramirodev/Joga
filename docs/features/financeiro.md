---
title: Financeiro
status: PARTIAL
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/payments
  - backend/app/modules/ledger
  - backend/app/modules/fiscal
  - backend/app/modules/bookings
adr_refs: [ADR-0035, ADR-0040, ADR-0049, ADR-0068]
supersedes: []
---

# Financeiro

Fluxo que atravessa `payments`, `ledger`, `bookings`, `fiscal`, `pricing` e `passes`.
Estado real: protótipo funcional com PSP simulado/Mercado Pago de teste; dinheiro real
**bloqueado** até pareceres e 14B.

## Card de resposta

**O que é:** pagamento Pix/PSP, ledger em reais, fiscal e repasse.
**Paths:** `backend/app/modules/payments/service.py` · `ledger/flow.py` · `fiscal/service.py` · `backend/scripts/release_payments.py`.
**Regras:** (1) ledger em reais é a fonte da verdade; (2) preço em duas linhas (espaço + taxa); (3) repasse em `starts_at + 2h`.
**Estado:** PARTIAL; dinheiro real bloqueado até pareceres/14B.
**Ver:** [view financeira](../views/financeiro.md) · ADR 0040/0049.

## Modelo em uma frase

O ledger em reais é a fonte da verdade (dupla entrada); o ticket é exibição/consumo 1:1;
o preço tem duas linhas (espaço + taxa); o repasse sai em `starts_at + 2h`.

## Fluxo resumido

```mermaid
flowchart LR
  B[Reserva confirmada] --> L[ledger: booking:{id}:confirm]
  L --> C[credita venue_payable + fee_revenue]
  C --> R[release: release:{id}]
  R --> BANK[banco/PSP]
  B --> F[fiscal_documents: intenção]
```

## Invariantes

- Partida contábil balanceada; `ledger_transactions.idempotency_key` único.
- Webhook idempotente por `(provider, provider_event_id)`; replay não duplica.
- Reembolso devolve principal e taxa; não deduz tarifa do jogador.
- Nenhum valor liberado antes da confirmação; repasse só depois de `starts_at + 2h`.
- NFS-e é registrada por reserva; emissão real não implementada.
- Ticket não é saldo jurídico nem carteira em reais.

## O que está implementado

- Mercado Pago Orders API (protótipo), Pix, webhook e ledger (14A).
- Reembolso, extrato e conciliação com PSP simulado (14C).
- Ledger de dupla entrada em reais e preço em duas linhas (14E, pendente de revisão).
- Extrato, recebíveis, contestação de 72 h e comissão separada (15A).
- Marcação de intenção fiscal com CPF cifrado (placeholder).

## Lacunas e bloqueios

- 14B: credenciais reais, reembolso real, MED/chargeback, conciliação externa e métricas.
- 15B: painel financeiro consumindo os campos novos.
- NFS-e operacional (ADR 0068 é proposta) e comprovante real.
- `mark_issued`/`mark_failed` sem chamador; gate fiscal sem enforcement.
- Custódia C e contrato de intermediação não definidos.

## Telas desativadas

A compra de ingressos tem flag `JOGA_TICKET_PURCHASE_ENABLED`; rotas bloqueadas e condições
de reativação preservadas em `docs/TELAS_DESATIVADAS.md`.

## Referências

- Regras: `docs/product/BUSINESS_RULES.md`.
- Pesquisa: `docs/research/pagamentos.md`, `docs/research/fiscal.md`, `docs/research/financeiro.md`.
- Arquivos integrais: `docs/CONTRATO_RESERVAS_APP.md`, `docs/ESPECIFICACAO_DADOS_FINANCEIROS.md`.
