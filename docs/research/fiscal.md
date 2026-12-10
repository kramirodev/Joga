---
title: Pesquisa fiscal e NFS-e
status: PROPOSED
domain: research
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/fiscal
adr_refs: [ADR-0049, ADR-0068]
supersedes: []
---

# Pesquisa fiscal e NFS-e

Síntese de `docs/archive/ESTUDO_EMISSAO_FISCAL_E_REPASSE.md` (preservado no backup
editorial de 2026-12-10, fora deste PR) e de
`docs/ADR/0068-nfse-emissao-prazo-verificacao-e-custo.md`. Proposta, não decisão.

## O que o estudo cobre

- Arquiteturas de emissão de NFS-e (municipal, provedor, intermediário).
- Prazo, verificação e custo por nota.
- Break-even e relação com o ledger/repasse.
- Quem é o tomador e quem é o prestador na intermediação.

## Estado real do código

- `fiscal` grava intenção e snapshot de CPF; **não emite nota**.
- `fiscal_mode=placeholder` grava `pending_manual`; `provider` é recusado no boot.
- `mark_issued`/`mark_failed` existem sem chamador.
- `JOGA_PAYOUT_REQUIRES_FISCAL_DOCUMENT` existe sem enforcement.
- Paths: `backend/app/modules/fiscal/`.

## Decisão pendente

A ADR 0068 é **PROPOSED** e, se aprovada, substitui partes da ADR 0049. Não implementar
emissão real antes de parecer e aprovação.

## Referências

- Arquivo integral: `docs/archive/ESTUDO_EMISSAO_FISCAL_E_REPASSE.md`.
- Legal: `docs/legal/PENDENCIAS.md`.
