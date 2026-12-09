---
title: Confiabilidade comercial da quadra
status: PLANNED_CONFIRMED
domain: product
verified_against: a7a31cc
verified_at: 2026-12-08
code_paths: []
adr_refs: [ADR-0090]
supersedes: []
---

# Confiabilidade comercial da quadra

Estado: **PLANNED_CONFIRMED** — aprovado pelo dono em 08/12/2026, **não
implementado**. Não existe score, tabela, tela, uso no matchmaking ou gatilho de
repasse. A decisão completa, os pesos e os critérios de aceite estão na
[ADR 0090](../ADR/0090-indice-de-confiabilidade-comercial-da-quadra.md); o modelo
de dados futuro está em [`../DATA_MODEL.md`](../DATA_MODEL.md) §14.

## O que é

Um **número interno** de 0 a 100 sobre a confiabilidade comercial de cada
quadra, alimentado por fatos de reserva: cancelamento após confirmação, recusa,
falha de disponibilidade/bloqueio sobre reserva, T2 fora do SLA, conclusão sem
incidente e contestação procedente. Começa em 70, tem piso 20 e teto 100;
considera 180 dias com meia-vida de 90.

## Para que serve

1. **Escolha de quadra no matchmaking** — desempate/peso suave, nunca critério
   único.
2. **Visibilidade e descoberta** — quadra abaixo de 30 sai da descoberta padrão,
   mas mantém link direto e alternativa.
3. **Denúncia, reembolso e repasse** — sinal interno para revisão humana.

## Quem vê

- **Só admin.** A quadra não acessa o score nem o histórico do índice.
- Não é selo, estrela, avaliação pública ou argumento de venda.
- A quadra pode contestar **fatos** por suporte, com decisão humana e trilha
  auditável; contestação procedente reverte o evento.

## Garantias

- O score **nunca** nega reembolso ao jogador.
- O score **nunca** retém repasse de forma automática e definitiva; casos graves
  ou reincidentes podem segurar a liberação **até revisão humana**.
- Fato do jogador (no-show ou cancelamento por culpa dele) não conta contra a
  quadra.
- Evento duplicado ou fora da janela não conta.
- Sem PII: só IDs internos de quadra, reserva e evento.

## O que não está decidido

Multiplicador exato de reincidência, força do *shrinkage*, teto mensal de ganho,
peso no desempate, limiar de hold de repasse, prazo de contestação e política de
início/backfill estão **PROPOSED** na ADR 0090 §9. Este documento não os fixa.
