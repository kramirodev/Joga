# Elos e insígnias — nomenclatura aprovada

**Status:** IMPLEMENTED no backend (nomenclatura vigente; fases A–D da ADR 0092)
**Aprovação:** produto, 07/12/2026.
**Revisões:** Rev. 1 — 07/12/2026 (elos e seis insígnias). Rev. 2 — 07/12/2026 (inclusão de **O Honrado**, com critério derivado da ADR 0084).
**Escopo:** apenas nomes e descrições. Arte, critérios técnicos, contratos e implementação não fazem parte deste documento.

> **Nota de 09/12/2026, atualizada em 11/12/2026:** os códigos do backend foram renomeados para os nomes aprovados desta lista (Q-45). O modelo de OP — elo, subdivisão, colocação, promoção/queda, Lenda e reset — está na [ADR 0092](../ADR/0092-sistema-de-elos-e-op.md) e foi implementado no backend nas fases A–D. O no-show, o endpoint público de Lenda, a conciliação e a concorrência em PostgreSQL seguem pendentes. Este documento segue como fonte dos nomes e descrições.

---

## 1. Elos

**Divisão** é a leitura competitiva legada do rating, por modalidade; a leitura nova é elo + subdivisão + OP (ADR 0092). O **nível de temporada** (0–30) é outro conceito e não é um elo.

### 1.1 Divisões

| # | Nome | Descrição |
|---|---|---|
| 1 | **Iniciado** | Degrau de entrada da escada competitiva. Reúne quem está começando a competir de forma ranqueada. |
| 2 | **Competidor** | Já tem volume de partidas e passa a ser medido contra o próprio nível. |
| 3 | **Campeão** | Faixa intermediária alta. Vence com consistência dentro do próprio nível. |
| 4 | **Coroado** | Alto nível. Vence adversários fortes com regularidade. |
| 5 | **Lenda** | Topo da escada. É a referência do formato. |

### 1.2 Estado

| Nome | Descrição |
|---|---|
| **Em colocação** | Não é degrau. É o estado de quem ainda não completou as partidas de colocação; a divisão só é atribuída ao fim delas. |

---

## 2. Insígnias

Insígnia é reconhecimento permanente por feito verificável, concedido pelo servidor. Cada uma carrega a temporada em que foi obtida.

| Insígnia | Descrição |
|---|---|
| **Trono** | Reconhece quem terminou a temporada entre os 10 primeiros do ranking de um formato, com o mínimo de partidas ranqueadas exigido. |
| **Estandarte** | Reconhece o jogador que sustentou um clã de alto desempenho: membro do clã que terminou a temporada no top 3, com o mínimo de partidas disputadas pelo clã. |
| **Caçador de Gigantes** | Reconhece quem venceu, na mesma temporada, um número mínimo de partidas contra adversários de divisão superior, já colocados, em partidas ranqueadas válidas. |
| **Coringa** | Reconhece quem competiu — não apenas jogou — em três ou mais modalidades na mesma temporada, com mínimo de partidas e de vitórias em cada uma. |
| **Palavra Dada** | Reconhece quem aparece: sequência de partidas confirmadas sem ausência injustificada e sem cancelamento de última hora, com presença verificada. |
| **Fundador** | Reconhece quem estava no começo. Emitida uma única vez, na primeira temporada, e nunca reemitida. |
| **O Honrado** | Reconhece quem foi honrado pelos outros jogadores: honra recebida em **5 partidas diferentes**, de **pelo menos 8 jogadores diferentes**, com no mínimo **10 partidas válidas** na temporada. |

**Dependência de O Honrado:** a honra pós-partida é a da **ADR 0084** (aprovada como decisão de produto em 07/12/2026; no PR 148, branch `docs/adr-0084-honra-pos-partida`; implementação **PLANNED**). A insígnia só pode ser emitida depois que `match_honors`, `honor_received` e os endpoints existirem.

**Sem contagem pública:** a insígnia mostra o feito, não o número de honras. A contagem pública segue **PROPOSED** na ADR 0084 §2.5/§10.

---

## 3. Aprovação

- Aprovado pelo produto em 07/12/2026.
- Estado: **PLANNED_CONFIRMED** — aprovado, não implementado.
- Alteração de nome ou de descrição exige nova revisão deste documento.
