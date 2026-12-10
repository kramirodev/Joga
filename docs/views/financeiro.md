---
title: View — Financeiro
status: GENERATED
domain: views
generated_from: ["docs/features/financeiro.md", "docs/product/ROADMAP.md", "docs/features/FEATURES_INDEX.md"]
source_hashes: {"docs/features/financeiro.md": "df20a68e5fe6e44fe25bb72d6b89bd8e72c463d359389b3e111bc2f7cc161766", "docs/product/ROADMAP.md": "4498f338266b22a8d018209317a53357e783a4e0590873be5ffdd2c49452e8c6", "docs/features/FEATURES_INDEX.md": "2291e6016bb928e49e63748be30d779515428d7c85eb00f0f025b0b0eb1710ad"}
generated_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Financeiro — estado e plano

<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->

**Status do doc de feature:** `PARTIAL`.

## Estado

**O que é:** pagamento Pix/PSP, ledger em reais, fiscal e repasse.
**Paths:** `backend/app/modules/payments/service.py` · `ledger/flow.py` · `fiscal/service.py` · `backend/scripts/release_payments.py`.
**Regras:** (1) ledger em reais é a fonte da verdade; (2) preço em duas linhas (espaço + taxa); (3) repasse em `starts_at + 2h`.
**Estado:** PARTIAL; dinheiro real bloqueado até pareceres/14B.
**Ver:** [view financeira](../views/financeiro.md) · ADR 0040/0049.

## Planejado / futuro

| Item | Estado | Fonte |
|---|---|---|
| Fase 14B — hardening Mercado Pago (credenciais reais, reembolso, MED/chargeback, conciliação, métricas) | PLANNED_CONFIRMED | `PLANS.md` |
| Fase 15B — painel financeiro consumindo os campos novos | PLANNED_CONFIRMED | `PLANS.md` |
| Fase 19B — hardening final e lançamento comercial | PLANNED_CONFIRMED | `PLANS.md` |
| NFS-e: emissão, prazo, verificação e custo | PROPOSED (condicional) | `docs/ADR/0068-nfse-emissao-prazo-verificacao-e-custo.md` |
| Cadeia de NFS-e via provedor | PROPOSED | ADR 0068 |
| Retenção de mensagens, evidências e dados financeiros | LGPD/19A | ADR 0024, 0027, `PRIVACY` |
| Conciliação externa e comprovante real | PLANNED_CONFIRMED | 14B/15B |

## Índice de features

| Pagamentos e ledger | PARTIAL | Pix/PSP, webhook idempotente, ledger em reais e repasse | `payments`, `ledger` | `backend/app/modules/payments/`, `backend/app/modules/ledger/` | `features/financeiro.md` |
| Fiscal / NFS-e | PARTIAL | Intenção de NFS-e e snapshot de CPF; emissão não implementada | `fiscal` | `backend/app/modules/fiscal/`, `backend/app/api/v1/payments.py` | `features/financeiro.md` |

## Fonte

- `docs/features/financeiro.md`
- `docs/product/ROADMAP.md`
- `docs/features/FEATURES_INDEX.md`
