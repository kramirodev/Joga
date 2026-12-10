---
title: View — Reservas e temporizadores
status: GENERATED
domain: views
generated_from: ["docs/features/reservas.md", "docs/product/ROADMAP.md", "docs/features/FEATURES_INDEX.md"]
source_hashes: {"docs/features/reservas.md": "1abf208e1528a253951dabeba95ea4f5a65ef87fb120edb224c4352c54542c5c", "docs/product/ROADMAP.md": "4498f338266b22a8d018209317a53357e783a4e0590873be5ffdd2c49452e8c6", "docs/features/FEATURES_INDEX.md": "2291e6016bb928e49e63748be30d779515428d7c85eb00f0f025b0b0eb1710ad"}
generated_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Reservas e temporizadores — estado e plano

<!-- gerado por scripts/knowledge/build_views.py; não edite à mão -->

**Status do doc de feature:** `PARTIAL`.

## Estado

**O que é:** reserva de quadra com hold, T1/T2/T3, pagamento por vaga e repasse.
**Paths:** `backend/app/modules/bookings/service.py` · `backend/app/modules/payments/service.py` · `backend/app/modules/ledger/flow.py` · `backend/app/api/v1/bookings.py`.
**Regras:** (1) `bookings.lobby_id` é único; (2) só confirma com todas as vagas ativas pagas; (3) T1/T2/T3 são independentes e a substituição não reinicia T3.
**Estado:** PARTIAL (protótipo; dinheiro real bloqueado).
**Ver:** [view de reservas](../views/reservas.md) · ADR 0033/0039/0040.

## Planejado / futuro

| Item | Estado | Fonte |
|---|---|---|
| Fase 14B — hardening Mercado Pago (credenciais reais, reembolso, MED/chargeback, conciliação, métricas) | PLANNED_CONFIRMED | `PLANS.md` |
| Fase 15B — painel financeiro consumindo os campos novos | PLANNED_CONFIRMED | `PLANS.md` |
| Fase 19A — jurídico, fiscal e LGPD | PLANNED_CONFIRMED | `PLANS.md` |
| Fase 19B — hardening final e lançamento comercial | PLANNED_CONFIRMED | `PLANS.md` |
| Revisão/commit da Fase 14E | PLANNED_CONFIRMED | `PLANS.md` |
| Reembolso de pacote/passe e inventário/loadout | PLANNED_CONFIRMED | `PLANS.md` 14D |
| Migração de assinaturas ativas para o catálogo novo | dependência de 14E | ADR 0094, decisão 28/11 (ADR 0079) |
| Conciliação externa e comprovante real | PLANNED_CONFIRMED | 14B/15B |

## Índice de features

| Reservas e temporizadores | PARTIAL | T1/T2/T3, hold, substituição, presença e cancelamento | `bookings` | `backend/app/modules/bookings/`, `backend/app/api/v1/bookings.py` | `features/reservas.md` |

## Fonte

- `docs/features/reservas.md`
- `docs/product/ROADMAP.md`
- `docs/features/FEATURES_INDEX.md`
