---
title: Pesquisa de pagamentos e custódia
status: PROPOSED
domain: research
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/payments
adr_refs: [ADR-0034, ADR-0048, ADR-0049]
supersedes: []
---

# Pesquisa de pagamentos e custódia

Síntese de `docs/PESQUISA_PSP_CUSTODIA_SPLIT_2026-11-15.md`. Pesquisa, não decisão.

## O que foi comparado

- Stripe, Zoop, Pagar.me, BaaS e arranjos de custódia.
- Split, recebedor de marketplace, conta vinculada e custódia B/C.
- Leitura normativa sobre quem recebe e quem intermedeia.

## Decisão vigente

- Mercado Pago é o PSP do protótipo com jogadores reais (ADR 0048).
- O protótipo usa custódia **B** (centralizada); **C** é decisão comercial futura.
- Não há split nem recebedor de marketplace no modelo atual.
- Inter PJ e Pagar.me ficam para o futuro.
- Dinheiro real bloqueado até 14B e pareceres (ADR 0049).

## Limites

- Tarifas, MED/chargeback e conciliação externa não estão validados com credenciais reais.
- O estudo não substitui contrato nem parecer.

## Referências

- Arquivo integral: `docs/PESQUISA_PSP_CUSTODIA_SPLIT_2026-11-15.md`.
- Feature: `docs/features/financeiro.md`.
