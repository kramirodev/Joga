---
title: Pesquisa financeira da assinatura
status: PROPOSED
domain: research
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: [ADR-0049, ADR-0094]
supersedes: []
---

# Pesquisa financeira da assinatura

Síntese de `docs/archive/PARECER_FINANCEIRO_ASSINATURA_2026-11-28.md` e
`docs/archive/PEDIDO_FINANCEIRO_ASSINATURA.md` — ambos preservados no backup editorial
de 2026-12-10, fora deste PR. Proposta, não decisão.

## O que foi analisado

- Custo do Mercado Pago por SKU e por meio (Pix/cartão).
- Margem por plano e no pior caso (100% de uso).
- Parcelamento, assinatura recorrente e reembolso.
- Conflito entre reembolso integral (CDC art. 49/ADR 0094) e proporcional (decisão 28/11).

## Conclusões que permanecem propostas

- O catálogo de 28/11 (20/40/70 + passe R$ 42,50) é mais recente que a ADR 0094 e virou
  a **ADR 0079** (P1 de checkout e reembolso na **0080**).
- A margem precisa considerar o pior caso e a taxa real do PSP.
- Reembolso proporcional exige parecer; não implementar por conta própria.

## Pendências

- Catálogo formalizado na **ADR 0079** (20/40/70 e passe separado); assinatura do
  piloto na **ADR 0094**.
- Validar tarifas com credenciais reais (14B).
- Decidir reembolso de passe/pacote com parecer (C3).

## Referências

- Arquivos integrais: `docs/archive/PARECER_FINANCEIRO_ASSINATURA_2026-11-28.md`,
  `docs/archive/PEDIDO_FINANCEIRO_ASSINATURA.md`.
- Conflitos: `docs/_meta/OPEN_QUESTIONS.md` C1–C4.
