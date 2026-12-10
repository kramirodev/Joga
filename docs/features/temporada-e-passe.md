---
title: Temporada, passe e tickets
status: PARTIAL
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/season
  - backend/app/modules/passes
  - backend/app/modules/tickets
  - backend/app/modules/visual
adr_refs: [ADR-0043, ADR-0045, ADR-0049, ADR-0094]
supersedes: []
---

# Temporada, passe e tickets

Fluxo que atravessa `season`, `passes`, `tickets`, `pricing`, `visual` e `ledger`.
Estado real: protótipo do modelo de crédito (14D), a ser realinhado pela 14E.

## Card de resposta

**O que é:** temporada, XP, passe e tickets; o preço está em transição.
**Paths:** `backend/app/modules/season/service.py` · `passes/service.py` · `tickets/service.py` · `pricing/service.py`.
**Regras:** (1) ticket é exibição/consumo 1:1, não unidade contábil; (2) franquia do passe é mensal e não acumula; (3) item cosmético não altera competitividade.
**Estado:** PARTIAL (protótipo 14D; catálogo 28/11 não é ADR).
**Ver:** [view de temporada e passe](../views/temporada-e-passe.md) · ADR 0043/0049/0094.

## O que existe

- Temporada trimestral, trilha de 30 níveis, XP append-only e idempotente por `ref_id`.
- Missões semanais, streak de vitórias e nível de temporada.
- Passe com franquia mensal não acumulável; entrega idempotente por
  `(subscription_id, month_index)`.
- Tickets: lotes, compra, concessão, consumo e expiração; ordem passe → nível → comprados.
- Catálogo cosmético em três estados. A regra de revogar item de passe ao fim do ciclo
  está definida, mas a revogação automática não está comprovada em
  `backend/app/modules/visual/` (que só adiciona unlock).
- Estatísticas pessoais e leitura agregada de rede (sem MMR bruto).

## Regras que não podem quebrar

- Ticket é unidade de exibição/consumo **1:1**, não unidade contábil (ADR 0049).
- Crédito comprado não expira; franquia de passe não acumula.
- Nenhum item altera MMR, Trust Factor, matchmaking ou troféu.
- XP sem duplicidade; nível e atribuição reconstruíveis do ledger.
- Célula de rede só acima da amostra mínima (20 partidas/30 dias).

## Caminho no código

| Assunto | Path |
|---|---|
| Temporada/XP/missões | `backend/app/modules/season/` |
| Passe/assinatura | `backend/app/modules/passes/` |
| Tickets/lotes | `backend/app/modules/tickets/` |
| Cosméticos | `backend/app/modules/visual/` |
| Faixas de preço | `backend/app/modules/pricing/` |
| Ledger | `backend/app/modules/ledger/flow.py` |
| Estatísticas | `backend/app/modules/stats/` |

## Transição de catálogo (atenção)

Há **duas fontes futuras** em conflito, registradas em `docs/_meta/OPEN_QUESTIONS.md`:

- ADR 0094: assinatura mensal/trimestral/semestral, 20/40/60.
- Decisão de 28/11: somente mensal 20/40/70, passe de temporada R$ 42,50, free tier.

A decisão de 28/11 está registrada na **ADR 0079** (catálogo 20/40/70 e passe
de temporada separado), com P1 implementado pela **ADR 0080**. A assinatura do
piloto (20/40/60) permanece na **ADR 0094**. Não implementar preço novo sem ADR.

## Lacunas

- Inventário/loadout, retrospectiva, reembolso de pacote/passe e calibração de produto.
- Migração de assinaturas ativas para o catálogo novo (P1, não bloqueia outras fases).
- UI mobile parcial para temporada/passe.

## Referências

- ADRs: 0043, 0045, 0049, 0094.
- Arquivo integral: `docs/ESPECIFICACAO_TEMPORADA_E_CATALOGO.md`.
