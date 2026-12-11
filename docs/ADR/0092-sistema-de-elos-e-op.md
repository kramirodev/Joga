# ADR 0092 — Sistema de elos e OP (pontos de elo)

- **Status:** Aprovada pelo dono em 2026-12-09.
  **IMPLEMENTADA NO BACKEND (fases A–D).** `player_season_op` e `op_events`
  existem desde a fase A; colocação, fórmula, carry, Lenda de 50 vagas e reset
  trimestral foram entregues nas fases B e C; os hooks de finalização e de
  fechamento da temporada e a leitura de ranking por OP entraram na fase D.
  Fases A–C estão
  na `main` (PRs #269, #277 e #282); a fase D está no PR #284
  (`feat/backend-op-hooks`). O campo legado `division` de `/ratings/me` ainda é
  derivado do MMR; a leitura nova é elo + subdivisão + OP. A colocação por MMR
  com teto Coroado III foi implementada em 2026-12-11. Permanecem abertos o
  no-show, a conciliação de partidas sem OP, o endpoint público de Lenda e a
  concorrência testada em PostgreSQL (ver §9.2 e §10).
- **Data:** 2026-12-09
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0092**. Conferência em `docs/ADR/`:
  antes desta lane, o maior número era **0091**; **0092 e 0093 estavam
  livres**. Nenhum arquivo existente é renumerado.
- **Relaciona:** [ADR 0025](0025-sistema-competitivo-mmr-e-rankings.md) (MMR,
  rankings e leitura competitiva), [ADR 0043](0043-temporada-trimestral-passe-e-customizacao.md)
  (temporada trimestral), [ADR 0045](0045-estatisticas-leitura-competitiva-e-inteligencia-de-rede.md)
  (leitura competitiva sem MMR bruto), [ADR 0086](0086-faixas-de-trust-no-matchmaking.md)
  (faixas de trust do matchmaking — indicador separado),
  [ADR 0039](0039-politica-consolidada-cancelamento-substituicao-ausencia.md)
  (presença, ausência e penalidades), [ADR 0093](0093-temporada-e-passe.md)
  (regras da temporada e do passe) e [`../DATA_MODEL.md`](../DATA_MODEL.md).
- **Substitui, no que conflitar:** a leitura de que a **divisão visível** é
  calculada diretamente do MMR e de que o reset da temporada é apenas suave,
  com o rating interno intacto (ADR 0025 item 13, ADR 0045 §1, item 6 e
  `JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md` §16.8). A partir desta decisão, o
  **OP** é a pontuação visível e o **MMR** continua interno; no reset
  trimestral o MMR regride 25% para 1500. Não substitui o Glicko-2, as faixas
  de trust da ADR 0086, as penalidades da ADR 0039 nem o Trust Factor.

Legenda: **[D]** decisão do dono em 09/12/2026, não reabrir. **[C]** decisão de
contrato derivada, necessária para implementar e testar; revisável pelo dono.
**[PROPOSED]** ponto ainda não fechado; não implementar como se estivesse.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** O rating competitivo é Glicko-2 por jogador e por modalidade/formato,
com histórico append-only em `rating_events` e projeção em `rating_accounts`
(`backend/app/modules/ratings/engine.py` e `service.py`). O MMR bruto, o RD e
a volatilidade nunca são exibidos.

**[F]** A divisão visível é derivada diretamente do MMR por faixas fixas:
`INICIADO < 1200`, `COMPETIDOR 1200–1399`, `CAMPEAO 1400–1599`,
`COROADO 1600–1799`, `LENDA 1800+`. `division_for()` devolve `PROVISIONAL`
enquanto o jogador não completa **5 partidas de colocação**. A contagem de
colocação já é por temporada em `season_placements`. Os identificadores
internos já usam os nomes aprovados desde a Q-45; faixas e cálculo não mudaram.

**[F]** O fechamento da temporada (`close_expired_season`) fecha a temporada
vencida, cria a seguinte e semeia a trilha. O rating interno **persiste**; não
há regressão de MMR no fechamento. O ranking (`/rankings`) e a posição usam o
MMR e a contagem de colocação da temporada.

**[F] Atualização de 2026-12-11 (fases A–D).** Passaram a existir
`player_season_op` e `op_events` (migração `7c1e9a2b4d6f`, fase A), a contagem
de colocação e o tipo de evento (migração `8f3a1c9d2e4b`, fase B), o carry, os
apoios de Lenda e o reset idempotente (migração `9d8c7b6a5f4e`, fase C). O
cálculo puro está em `backend/app/modules/op/progression.py` e a aplicação
transacional em `backend/app/modules/op/service.py`. A fase D liga a
finalização ranqueada e o fechamento trimestral aos hooks e expõe a leitura por
OP em `/ratings/me` e `/rankings`. A divisão visível legada continua derivada
do MMR nesses contratos; o OP é uma camada adicional e não substituiu o MMR.

### 1.2 O problema

**[D]** A divisão atual é grossa: são cinco faixas e o jogador não enxerga
progresso dentro delas. A entrada em Lenda é automática por um limiar de MMR,
o que não cria uma disputa escassa e não usa a pontuação visível. Ao mesmo
tempo, o ranking público e a leitura de evolução precisam de uma unidade
compreensível, estável e auditável, sem revelar o MMR.

**[D]** A solução é separar as duas camadas: o MMR continua decidindo
matchmaking e a probabilidade usada no cálculo; o **OP** é a pontuação visível,
com degraus de 100 pontos, promoção e queda com carry, colocação por temporada
e Lenda limitada a 50 vagas por modalidade.

### 1.3 Princípios

**[D]**

- **MMR é autoridade escondida.** Só o backend lê e grava MMR. O cliente nunca
  envia MMR, OP, elo, subdivisão ou resultado.
- **OP é a leitura visível.** O jogador vê elo, subdivisão, OP e progresso; não
  vê o MMR bruto.
- **Uma fonte de verdade.** `op_events` é o ledger append-only; o estado em
  `player_season_op` é projeção reconstruível.
- **Determinismo e idempotência.** A mesma partida finalizada gera o mesmo OP
  uma única vez, mesmo com repetição, concorrência ou reentrega.
- **Sem atalho.** OP só nasce de partida ranqueada finalizada com presença.
  Lobby fechado/casual, treino e partida cancelada não geram OP.
- **Sem escudo, sem série.** A progressão é direta; o excedente carrega e a
  queda também carrega.
- **Auditável.** Promoção, queda, entrada/saída de Lenda e reset têm evento com
  antes/depois. Correção é evento compensatório, não edição silenciosa.

---

## 2. Decisão

### 2.1 Duas camadas

**[D]** O sistema tem duas camadas com papéis distintos:

| Camada | O que é | Quem vê | Para que serve |
|---|---|---|---|
| **MMR** | Glicko-2 por jogador e modalidade | Só backend | Matchmaking, faixas de trust e probabilidade de vitória usada no OP |
| **OP** | Pontuação visível de temporada | Jogador e ranking | Elo, subdivisão, progresso, colocação e disputa de Lenda |

**[D]** O MMR **não** é substituído nem recalculado por esta ADR. O OP é um
ledger separado, por temporada e por modalidade. A partida continua sendo
avaliada pelo Glicko-2 como hoje; o resultado dessa avaliação alimenta o
cálculo do OP. “Modalidade” aqui é a linha de `sport_formats` (formato
competitivo), a mesma chave do MMR e das partidas.

### 2.2 Escada e nomenclatura

**[D]** São cinco elos, com os nomes aprovados em `ELOS_E_INSIGNIAS.md`:

| # | Elo | Subdivisões | Degraus |
|---|---|---|---|
| 1 | **Iniciado** | IV, III, II, I | 4 |
| 2 | **Competidor** | IV, III, II, I | 4 |
| 3 | **Campeão** | IV, III, II, I | 4 |
| 4 | **Coroado** | IV, III, II, I | 4 |
| 5 | **Lenda** | sem subdivisão | 1 |

**[D]** **100 OP por subdivisão.** A ordem de leitura é IV → III → II → I →
próximo elo IV. São 16 subdivisões antes da Lenda e **17 degraus nominais** no
total (16 subdivisões + Lenda). A colocação é um estado à parte, não um degrau.

**[C]** Para cálculo e ordenação, cada degrau tem um ordinal interno:

| Ordinal | Degrau | Ordinal | Degrau |
|---:|---|---:|---|
| 0 | Iniciado IV | 8 | Campeão IV |
| 1 | Iniciado III | 9 | Campeão III |
| 2 | Iniciado II | 10 | Campeão II |
| 3 | Iniciado I | 11 | Campeão I |
| 4 | Competidor IV | 12 | Coroado IV |
| 5 | Competidor III | 13 | Coroado III |
| 6 | Competidor II | 14 | Coroado II |
| 7 | Competidor I | 15 | Coroado I |
|  |  | 16 | Lenda |

**[C]** A Lenda ocupa o ordinal 16 apenas para leitura e convergência; ela não
é atingida automaticamente por acúmulo de 100 OP em Coroado I (ver §2.6).

**[F] Implementado (fase B).** `progression.py` materializa a escada de 17
degraus (`ordinal_for_elo`, `position_for_ordinal`), o carry (`apply_carry`) e a
convergência (`convergence_for`). A escada é a mesma nos testes de mesa e na
projeção do serviço.

### 2.3 Colocação

**[D]** A cada temporada, o jogador faz **5 partidas de colocação** na
modalidade. A derrota em colocação vale **0 OP** (não há perda). Ao fim das 5
partidas:

- o elo e a subdivisão são atribuídos pelo **MMR**;
- o OP começa em **0**;
- o teto da colocação é **Coroado III**;
- **Lenda só por subida**; a colocação nunca atribui Lenda.

**[D]** A colocação não promove nem rebaixa por OP. É um estado separado
(`Em colocação`), não um degrau.

**[C]** A contagem de colocação é por temporada e por modalidade e não pode
ser reutilizada de temporadas anteriores. A partida de colocação não aplica
promoção/queda. O estado final da 5ª partida grava `elo`, `subdivisão`,
`op=0` e `placed_at`.

**[F] Implementado (fase B, PR #277, migração `8f3a1c9d2e4b`; atualizado em
2026-12-11).** Cada partida ranqueada com presença antes de `placed_at` grava um
evento `placement` com `delta=0` e incrementa
`player_season_op.placement_matches` (0..5). A 5ª partida encerra a colocação
gravando `placed_at`, OP 0 e elo/subdivisão derivados de
`rating_event.rating_after` pelo mapping de §2.4, com **teto Coroado III** e
piso Iniciado IV; a colocação nunca grava Lenda. A derrota, a vitória e o
empate em colocação valem 0 OP.

**[PROPOSED / implementação atual]** A decisão fecha a derrota em 0 OP e o
estado final em 0 OP, mas não fecha se a **vitória durante a colocação** credita
OP transitório. A implementação atual grava **0 OP em qualquer resultado de
colocação** e não persiste OP transitório; se o app for exibir `+OP` durante a
colocação, isso continua dependendo de decisão do dono.

**[PROPOSED]** Também não está fechado o que acontece com quem termina a
temporada sem completar as 5 partidas de colocação (estado residual,
recolocação na temporada seguinte ou outro). O estado de colocação não deve
atribuir elo por MMR antes das 5 partidas.

### 2.4 Ganho e perda por partida

**[D]** Para partida ranqueada finalizada com presença:

| Parâmetro | Valor |
|---|---:|
| Ganho base | **40 OP** |
| Faixa pela probabilidade de vitória | **30 a 50 OP** |
| Ajuste de convergência | **+2 OP por subdivisão** de diferença entre MMR e elo visível, **cap ±6** |
| Limite do delta | **±55 OP** |
| Empate | **0 OP** |

**[D]** A probabilidade usada é a de vitória do jogador/equipe na partida,
calculada pelo Glicko-2 a partir do MMR. Quanto menor a probabilidade, maior o
ganho; quanto maior a probabilidade, menor o ganho. A derrota usa a mesma
magnitude (com sinal negativo), e o empate é sempre 0.

**[C]** Mapeamento linear da faixa, para implementação e teste:

```
p = probabilidade de vitória (0..1)
ganho = round(40 + 20 * (0.5 - p))
ganho = clamp(ganho, 30, 50)
delta = (vitoria ? +ganho : -ganho) + convergencia
delta = clamp(delta, -55, +55)
empate: delta = 0
```

- O arredondamento é para o inteiro mais próximo; `p=0,5` resulta em 40.
- `p` é calculado antes da partida, com o MMR e o RD vigentes, e é registrado
  no evento de OP para auditoria.
- A convergência é `clamp(2 * gap, -6, +6)`, em que `gap` é a diferença de
  subdivisões entre o degrau derivado do MMR e o degrau visível. Ela soma no
  ganho e abate na perda.
- **[C]** Em Lenda não há subdivisão; a convergência é 0.
- **[C] Cortes de MMR por subdivisão — decisão de contrato adotada em
  2026-12-11 (nasceu [PROPOSED] no §9.2 item 1).** Cada faixa de elo tem **200
  MMR**, dividida em **quatro subdivisões de 50**, na ordem IV → I, com os
  cortes de elo em **1200, 1400, 1600 e 1800**. A faixa Iniciado é aberta abaixo
  de 1200 e usa **1000 MMR** como piso nominal. MMR ≥ 1800 mapeia para o
  ordinal 16 (Lenda) **apenas para a convergência**; Lenda não tem gap. Essa
  tabela resolve o `gap` de convergência e, desde 2026-12-11, também a
  atribuição de elo na colocação, truncada em **Coroado III** (§2.3): MMR ≥
  1650 nunca vira Lenda na colocação. A divisão usa o piso inteiro
  (`// 50`), então o limite inferior pertence à subdivisão mais alta da faixa
  (1200 → Competidor IV, 1250 → Competidor III) e MMR abaixo de 1000 cai no
  piso Iniciado IV.
- **[F] Implementado (fase B).** `mmr_ordinal()` aplica exatamente esse
  mapeamento e `convergence_for()` usa a diferença para o degrau visível,
  limitada a ±6. A fórmula executa com o `expected_score` e o `rating_before`
  gravados pelo Glicko-2 na mesma transação.

Exemplos de leitura:

| Situação | Cálculo | Delta |
|---|---|---:|
| Vitória com `p=0,50`, sem gap | 40 + 0 | **+40** |
| Vitória com `p=0,20`, sem gap | 40 + 6 | **+46** |
| Vitória com `p=0,80`, sem gap | 40 − 6 | **+34** |
| Derrota com `p=0,50`, sem gap | −40 | **−40** |
| Vitória com `p=0,50` e MMR 3 subdivisões acima | 40 + 6 | **+46** |
| Derrota com `p=0,50` e MMR 3 subdivisões acima | −40 + 6 | **−34** |
| Vitória com `p=0,00` e gap +3 (cap) | 50 + 6 = 56 → 55 | **+55** |

### 2.5 Promoção e queda com carry

**[D]** A promoção é automática ao atingir 100 OP na subdivisão; o excedente
carrega para o próximo degrau. A queda também carrega: ao cair abaixo de 0, o
jogador vai para a subdivisão anterior com o excedente descontado. Não há
escudo, série, melhor de 3/5 nem proteção de queda.

**[D]** O piso é **Iniciado IV com 0 OP**. Não existe OP negativo exibido nem
subdivisão abaixo de Iniciado IV.

Exemplos:

| Antes | Delta | Resultado |
|---|---:|---|
| 90 OP em Competidor III | +40 | 130 → **Competidor II com 30 OP** |
| 10 OP em Competidor II | −40 | −30 → **Competidor III com 70 OP** |
| 0 OP em Iniciado IV | −40 | **Iniciado IV com 0 OP** (piso) |
| 95 OP em Coroado I | +40 | **Coroado I com 135 OP** (ver §2.6) |

**[C]** Como o delta máximo é 55, uma única partida não atravessa mais de uma
subdivisão. Se o cálculo algum dia permitir delta maior, o carry deve
atravessar quantos degraus forem necessários, preservando o excedente.

**[D]** A queda entre elos usa a mesma regra da queda entre subdivisões: sair
de Iniciado I para baixo não existe (piso); sair de Competidor IV para baixo
leva a Iniciado I com o excedente. Coroado I é a exceção de teto descrita em
§2.6.

**[F] Implementado (fase C, PR #282, migração `9d8c7b6a5f4e`).**
`apply_carry()` atravessa quantos degraus forem necessários, preserva o
excedente na subida e na queda, aplica o piso Iniciado IV com 0 OP e impede a
promoção automática de Coroado I para Lenda. Um delta máximo de ±55 não
atravessa mais de uma subdivisão, mas o laço está preparado para deltas
maiores. Em Lenda o delta altera apenas o OP; a vaga é recalculada pela
ordenação de §2.6.

### 2.6 Lenda

**[D]** A Lenda tem **50 vagas por modalidade**, disputadas **por OP**. Não
existe promoção automática de Coroado I para Lenda.

- O jogador entra na Lenda **ocupando uma vaga livre** ou **a vaga de quem
  ultrapassou em OP**.
- Quem é ultrapassado **mantém os mesmos OP** e volta a **Coroado I**. Em
  Coroado I o OP pode passar de 100: é a pontuação da disputa pela vaga.
- A Lenda não tem subdivisões.
- O desempate no corte é: **MMR**, depois **vitórias**, depois **quem chegou
  antes**.

**[C]** A ordem da Lenda é recalculada a cada evento de OP da modalidade, na
mesma transação, com trava sobre a disputa. O conjunto é formado por quem está
em Lenda e por quem está em Coroado I; as 50 primeiras posições por OP ocupam
as vagas, observado o mínimo de OP para vaga livre (ver §9.2). Assim, uma queda
de OP de um membro da Lenda ou uma subida de um Coroado I produz a troca de
vaga sem promoção automática por 100 OP.

**[C]** A vaga em disputa é a **50ª**: ultrapassar em OP um membro que
continua dentro das 50 não tira a vaga dele. A troca acontece quando o
candidato entra na faixa das 50 e empurra o último para fora.

**[C]** Entrar em Lenda grava `legend_enter` e sair grava `legend_exit` com
`delta=0`, referenciando o evento de OP que causou a mudança. O estado
`lenda` (`in_legend` na API) e `legend_joined_at` ficam em
`player_season_op`; a posição é derivada da ordenação, não persistida como
autoridade.

**[C] Regras de vaga e desempate — decisão de contrato adotada em 2026-12-11
(nasceu [PROPOSED] nos itens 4, 5, 10 e 11 do §9.2).**

- **Mínimo para a vaga: `LENDA_MIN_OP = 100`.** Quem está abaixo de 100 OP não
  ocupa vaga livre nem segura a vaga; ao cair abaixo de 100, sai para Coroado I
  mantendo os pontos.
- **Conjunto da disputa:** quem está em Lenda e quem está em Coroado I, com
  OP ≥ 100. As 50 primeiras posições ocupam as vagas; o candidato que entra
  empurra o último para fora. Coroado I pode passar de 100 OP.
- **Ordem completa e determinística:** OP (desc) → MMR (desc) → vitórias da
  temporada (desc) → quem chegou antes (`legend_joined_at` para quem está na
  Lenda; `entered_coroado_i_at` para quem disputa em Coroado I) → `user_id`.
  O `user_id` é o desempate final estável; não é critério de produto.
- **Vitórias da temporada:** contadas de `rating_events` com `result='WIN'`
  dentro de `seasons.starts_at`/`ends_at`, por modalidade.
- **Saída por queda própria:** também volta a Coroado I, mantém o OP e grava
  `legend_exit`. A saída não depende de ter sido ultrapassado nominalmente.

**[F] Implementado (fase C).** `select_legend_members()` ordena por essa chave
e corta em 50. `OpService._rebalance_legend()` roda na mesma transação de
qualquer evento de OP que altere a modalidade, trava as linhas com
`SELECT ... FOR UPDATE`, grava `legend_enter`/`legend_exit` com `delta=0` e
persiste `lenda`, `legend_joined_at` e `entered_coroado_i_at`. Testes de mesa e
de integração cobrem entrada, empurrão do 50º, saída por queda e o mínimo de
100 OP.

### 2.7 Reset trimestral

**[D]** A cada trimestre:

- o **OP zera** para todos;
- o **MMR regride 25% para 1500**;
- a colocação recomeça (5 partidas por temporada);
- as vagas de Lenda são dissolvidas e reocupadas apenas por subida na nova
  temporada.

**[C]** A regressão de MMR é uma aproximação proporcional ao ponto neutro:

```
mmr_novo = 1500 + 0,75 * (mmr_atual - 1500)
```

- O RD e a volatilidade são preservados no reset; apenas o rating regride.
- Quem está abaixo de 1500 sobe em direção a 1500; quem está acima desce.
- O reset não apaga histórico: o histórico de rating e o ledger de OP
  continuam append-only; o novo estado nasce como evento de temporada. O
  reset de MMR precisa de evento próprio (ver §6).
- O reset é idempotente por temporada/modalidade/jogador.

**[C] Leitura adotada em 2026-12-11 (nasceu [PROPOSED] no §9.2 item 6).** Os
25% são sobre a **distância até 1500**, exatamente
`mmr_novo = 1500 + 0,75 * (mmr_atual - 1500)`. Não é 25% do rating. A fórmula
está em `mmr_after_reset()`.

**[F] Implementado (fase C/D).** `OpService.reset_season()` regride o MMR de
cada conta de rating, preserva RD e volatilidade, cria o estado de OP zerado da
nova temporada em colocação e grava um evento `season_reset` com
`mmr_before`/`mmr_after`. `close_expired_season()` (fase D) chama o reset antes
do commit, depois de criar a temporada seguinte e semear a trilha. A reexecução
não aplica os 25% duas vezes: o índice único parcial de `season_reset` por
jogador/temporada/modalidade garante a idempotência. O histórico da temporada
anterior e o ledger continuam intactos; as vagas de Lenda antigas ficam como
histórico e a nova temporada começa sem Lenda. O reset do MMR é auditado no
`season_reset` de `op_events`; não foi criado um evento em `rating_events`
(que continua com `match_id NOT NULL`).

### 2.8 Elegibilidade, presença e no-show

**[D]** Só partida **ranqueada FINALIZED com presença** gera OP. Lobby
fechado/casual não gera OP; partida cancelada, anulada ou em disputa não gera
OP; treino não existe como fonte.

**[D]** **No-show é derrota de OP**, somada às penalidades já existentes
(trust, ausência, sem reembolso, reincidência/banimento). **Não existe dodge**:
não criar bloqueio artificial de fila por sair antes da partida.

**[C]** O no-show é a exceção explícita à exigência de presença: o participante
ausente recebe o evento de derrota de OP mesmo sem `checked_in`, desde que a
partida ranqueada tenha sido encerrada com resultado. Se a partida for
`VOIDED` ou `CANCELLED`, não há OP para ninguém; valem apenas as penalidades
existentes.

**[C]** A presença é individual. Um jogador que não comparece perde OP ainda
que a equipe dele vença; os demais participantes presentes usam o resultado
normal da partida. O evento de no-show é separado e idempotente por
partida/jogador.

**[D]** Empate vale 0 OP para os dois lados. Vitória/derrota usam a fórmula de
§2.4. O resultado é sempre o canônico do backend; o app não envia OP nem
resultado.

**[F] Implementado parcialmente (fases B/D).** `OpService.apply_match()` só
aplica OP quando a partida está `FINALIZED`, o lobby é `ranked`, existe
temporada ativa, há participante `checked_in` e o MMR já foi aplicado na mesma
transação. Partida casual, de lobby fechado, `CANCELLED`, `VOIDED` ou em
disputa não gera OP. **O no-show ainda não gera evento de OP**: a fase D deixou
esse fluxo para a Q-70, e o serviço considera apenas presença `checked_in`.
Portanto a regra [C] de no-show desta seção permanece **não implementada**.

### 2.9 Dados

**[D]** O estado é `player_season_op`; o histórico é `op_events`
append-only. As duas tabelas existem desde a fase A
(`7c1e9a2b4d6f`), com acréscimos aditivos nas fases B
(`8f3a1c9d2e4b`) e C (`9d8c7b6a5f4e`). Não há backfill: a primeira temporada
com OP começou vazia.

**[F]** Estrutura implementada:

`player_season_op` — uma linha por jogador, temporada e modalidade:

| Coluna | Tipo | Regra |
|---|---|---|
| `user_id` | UUID | FK `users`, PK composta |
| `season_id` | UUID | FK `seasons`, PK composta |
| `format_id` | UUID | FK `sport_formats`, PK composta |
| `elo` | texto | `INICIADO`…`LENDA`; `NULL` em colocação |
| `subdivision` | smallint | 4=IV, 3=III, 2=II, 1=I; `NULL` em colocação e em Lenda |
| `op` | inteiro | `>= 0`; 0 em colocação; em Coroado I pode passar de 100 |
| `placement_matches` | smallint | 0..5 |
| `placed_at` | timestamptz | `NULL` em colocação |
| `lenda` | booleano | vaga ativa na Lenda |
| `legend_joined_at` | timestamptz | `NULL` fora da Lenda |
| `entered_coroado_i_at` | timestamptz | apoio ao desempate “quem chegou antes” |
| `updated_at` | timestamptz | atualização da projeção |

`op_events` — ledger append-only:

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | UUID | PK |
| `user_id` | UUID | FK `users` |
| `season_id` | UUID | FK `seasons` |
| `format_id` | UUID | FK `sport_formats` |
| `match_id` | UUID | FK `matches`, nulo em reset/compensação |
| `event_type` | texto | `placement`, `ranked_match`, `legend_enter`, `legend_exit`, `season_reset` (no-show/compensação/admin ainda não implementados) |
| `delta` | inteiro | pode ser negativo; 0 em eventos de vaga, colocação e reset |
| `op_before` / `op_after` | inteiro | antes/depois; `op_after` obrigatório |
| `elo_before` / `elo_after` | texto | antes/depois |
| `subdivision_before` / `subdivision_after` | smallint | `NULL` em colocação e em Lenda |
| `mmr_before` / `mmr_after` | numérico | cópia para auditoria da convergência e do reset |
| `expected` | numérico | `p` usado no cálculo |
| `in_legend_after` | booleano | estado da vaga depois do evento |
| `convergence` | inteiro | ajuste aplicado, −6..+6 |
| `created_at` | timestamptz | relógio do backend |

As colunas `reason`, `actor_user_id` e `idempotency_key` da proposta original
**não existem** no modelo implementado: a idempotência é garantida pela
constraint `(user_id, match_id, event_type)`, e ajuste administrativo ainda não
foi implementado.

**[C]** Regras de integridade:

- `op_events` não sofre `UPDATE` nem `DELETE`; correção é evento
  `compensation` referenciando o evento original.
- O mesmo jogador/partida gera no máximo um evento de resultado
  (`unique(match_id, user_id, event_type)`), salvo eventos de vaga com
  `delta=0`.
- `player_season_op` é reconstruível pelo ledger, mas **não pela soma simples
  dos deltas**: com carry, a reconstrução precisa reaplicar `apply_carry` usando
  `elo`/`subdivision` antes/depois de cada evento. O ledger guarda esses campos
  justamente para isso; não há comando de rebuild implementado.
- A escrita de OP acontece na mesma transação da finalização da partida e da
  aplicação do MMR. Falha em qualquer etapa desfaz tudo.
- O estado é por temporada: a virada não reaproveita `player_season_op` da
  temporada anterior.

**[C]** Sobre a colocação: `season_placements` já guarda a contagem por
temporada. A implementação deve manter **uma única fonte** para a contagem
(ou migrar a responsabilidade para `player_season_op.placement_matches` e
manter `season_placements` como leitura de rating), sem duas contagens
divergentes.

**[F] Estado implementado.** `player_season_op.placement_matches` é a fonte
usada pelo OP; `season_placements.matches_played` continua sendo a fonte usada
pelo rating e pela leitura legada de `/ratings/me`. As duas contagens são
incrementadas pelo mesmo fluxo de resultado, mas **coexistem** e ainda não há
reconciliação explícita entre elas. O ranking da fase D exige
`season_placements.matches_played >= 5` para listar o jogador, enquanto o
estado de OP usa `placed_at`/`placement_matches`; a divergência entre as duas
fontes permanece aberta (§9.2).

### 2.10 Concorrência e idempotência

**[C]**

- A finalização da partida trava a linha da partida e os estados de OP dos
  participantes (`SELECT ... FOR UPDATE`) antes de calcular.
- Reentrega da mesma finalização não duplica OP: a chave de idempotência e a
  constraint são a barreira final.
- A reordenação da Lenda é feita na mesma transação; duas partidas simultâneas
  na mesma modalidade não podem criar 51 vagas nem duplicar a posição.
- Se a transação falhar depois do cálculo, nenhum OP é persistido.
- O backend é a única autoridade: nenhum endpoint aceita `op`, `elo`,
  `subdivision`, `mmr` ou `result` do cliente.

**[F] Implementado (fases B–D).** A finalização ranqueada trava a temporada
ativa antes do MMR (mesma ordem do fechamento trimestral, para evitar ciclo de
espera), aplica o MMR e chama `OpService.apply_match()` na mesma transação; a
chave única `(user_id, match_id, event_type)` é a barreira final contra
duplicidade, e a releitura de uma partida já aplicada retorna
`already_applied=True`. A criação concorrente do estado usa `INSERT` aninhado
com recuperação por `IntegrityError`. A reordenação da Lenda trava as linhas da
modalidade com `SELECT ... FOR UPDATE`. A fase D também pré-valida estado
colocado sem elo antes de escrever qualquer evento, para que uma falha real
desfaça a finalização em vez de persistir OP parcial; `OpNotApplicable` (sem
temporada, sem presença ou sem MMR) não bloqueia o resultado. **A concorrência
real em PostgreSQL ainda não tem teste dedicado** (§9.2/§10); os testes de
integração atuais rodam no banco de teste do projeto.

### 2.11 Leitura e API (quando implementar)

**[C]** A leitura pública passa a ser elo + subdivisão + OP; o MMR bruto
continua fora de qualquer resposta. Os contratos atuais (`/ratings/me`,
`/rankings`) precisam ser ajustados:

- `GET /ratings/me`: elo, subdivisão, OP, estado de colocação, restante de
  partidas, posição e `in_legend`; sem MMR/RD/volatilidade.
- Ranking: ordenado por OP (não por MMR), com a Lenda separada ou marcada.
- Ranking de Lenda: as 50 vagas da modalidade, com posição e OP; o endpoint
  exato e o formato de paginação ficam **[PROPOSED]**.
- Trono (top 10 do formato) passa a usar o ranking por OP depois da
  implementação; a insígnia continua com o critério de
  `ELOS_E_INSIGNIAS.md`.

**[F] Implementado (fases B/D).**

- `GET /ratings/me` devolve, além dos campos legados, `op`, `elo`,
  `subdivision`, `in_placement`, `placement_matches_played`, `in_legend` e
  `placed_at`; nunca devolve MMR, RD ou volatilidade. O campo legado `division`
  e o progresso continuam derivados do MMR.
- `GET /rankings` usa `OpService.leaderboard()` quando há temporada ativa:
  entram jogadores com colocação concluída; a ordem é **degrau (ordinal
  desc) e, dentro do degrau, OP desc**, com `user_id` como desempate estável.
  Cada linha acrescenta `op`, `elo`, `subdivision` e `in_legend`. Jogador sem
  linha de OP (dados anteriores à fase D) aparece com `op=0` e a divisão legada
  derivada do MMR; MMR bruto continua fora da resposta. Sem temporada ativa, o
  ranking cai na leitura legada por MMR.
- A posição de `/ratings/me` usa o ranking por OP quando há estado colocado e
  cai na posição legada caso contrário.
- O endpoint dedicado de Lenda (as 50 vagas com posição e OP) e sua paginação
  **não foram implementados**; a Lenda é apenas sinalizada por `in_legend` no
  ranking geral (§9.2 item 7).

### 2.12 Antiabuso

**[D]** O OP nunca é comprado, transferido ou editado pelo jogador. Ajuste
administrativo exige autorização, justificativa e auditoria (`admin_adjust`).

**[C]** OP exige presença verificada e partida ranqueada finalizada; o backend
deve detectar e registrar anomalias (partidas repetidas entre os mesmos
jogadores, resultados combinados, no-show em série) sem punição automática
por um único sinal. Trust Factor e OP são independentes: uma denúncia ou um
evento de trust não altera OP automaticamente.

### 2.13 Rastreabilidade da implementação

**[F]** Entregas por fase, conferidas no código e no histórico do Git em
2026-12-11:

| Fase | Entrega | PR | Migração | Código e testes principais |
|---|---|---|---|---|
| A | `player_season_op` (projeção) e `op_events` (ledger append-only) | #269 | `7c1e9a2b4d6f` | `op/models.py`; `tests/test_op_models.py` |
| B | Colocação, fórmula, leitura em `/ratings/me` e idempotência por partida | #277 | `8f3a1c9d2e4b` | `op/progression.py`, `op/service.py`, `api/v1/ratings.py`; `tests/test_op_progression.py` |
| C | Carry, Lenda de 50 vagas com mínimo de 100 OP, reset trimestral idempotente | #282 | `9d8c7b6a5f4e` | `op/progression.py`, `op/service.py`, `op/models.py`; `tests/test_op_tiers.py` |
| D | Hook da finalização ranqueada, hook do fechamento trimestral, ranking e posição por OP | #284 (`feat/backend-op-hooks`; merge pendente na `main` em 2026-12-11) | sem migração | `results/service.py`, `season/service.py`, `api/v1/ratings.py`, `op/service.py`; `tests/test_op_hooks.py`, `tests/test_ratings_api.py` |

**[F]** Fora do backend, o perfil mobile já consome `op`, `elo`,
`subdivision`, `in_placement`, `placement_matches_played` e `in_legend` do
`/ratings/me` (PR #278). O ranking mobile e o endpoint de Lenda ainda não foram
ajustados.

---

## 3. Alternativas consideradas

| Alternativa | Por que não |
|---|---|
| Manter a divisão visível derivada do MMR | Não resolve a granularidade, não cria disputa de Lenda e mistura leitura pública com o rating interno. |
| Usar LP com escudo, série ou “melhor de 3” | A decisão do dono é progressão direta, com carry e sem proteção. |
| Lenda por limiar de MMR (1800+) | Não é escassa e não usa OP; a decisão é 50 vagas por modalidade. |
| Reset total do MMR para 1500 | A decisão é regressão de 25%, preservando parte da informação competitiva. |
| OP também em casual/lobby fechado | A decisão restringe OP a ranqueada finalizada com presença. |

---

## 4. Consequências

### 4.1 Produto

- O jogador passa a ver elo, subdivisão e OP, com barra de 0–100 e o restante
  para o próximo degrau.
- A Lenda vira disputa por vaga, não um limiar automático.
- A temporada tem começo, meio e fim claros: colocação, subida, disputa de
  Lenda e reset.
- O perfil pode mostrar OP à direita do bloco “SEU ELO” (Q-49), sem revelar
  MMR.

### 4.2 Backend e dados

- Novas tabelas `player_season_op` e `op_events`.
- A finalização de partida passa a calcular OP depois do MMR, na mesma
  transação.
- O reset de temporada passa a regredir MMR e a zerar OP; o fechamento atual
  não faz isso.
- O ranking e a leitura de divisão deixam de ser derivados diretamente do
  MMR.
- A contagem de colocação já existente por temporada é reaproveitada, com
  fonte única.

### 4.3 Operação e suporte

- Ajuste manual de OP é excepcional, auditado e justificado.
- Disputa de resultado não aplica OP até a resolução canônica.
- No-show segue a política existente; o OP adiciona apenas o efeito
  competitivo.
- Suporte precisa explicar por que um jogador caiu de Lenda mantendo OP.

### 4.4 O que não muda agora

- Glicko-2, RD, volatilidade e `rating_events` continuam como estão.
- Matchmaking continua por MMR; OP não é critério de formação de partida.
- Faixas de trust da ADR 0086 e Trust Factor da ADR 0041 não mudam.
- Penalidades de no-show, reembolso e banimento da ADR 0039 não mudam.
- O no-show ainda não gera OP; a regra competitiva da §2.8 continua pendente.
- A leitura legada de divisão por MMR continua em `/ratings/me`, ao lado dos
  campos de OP; a substituição completa da leitura não foi feita.

---

## 5. Modelo de dados implantado (fases A–D)

**[C]** Ordem original da migração, hoje executada:

1. Criar `player_season_op` e `op_events` com constraints e índices.
2. Criar o serviço de OP com cálculo puro (sem banco) e testes de mesa.
3. Integrar a finalização da partida para gravar MMR e OP na mesma transação.
4. Implementar colocação, teto Coroado III e leitura.
5. Implementar promoção/queda, carry e Lenda.
6. Implementar reset trimestral (OP + MMR) e no-show.
7. Migrar a leitura de `/ratings/me` e `/rankings` para OP.

**[F] Execução:** os passos 1–5 foram entregues; o passo 6 foi entregue para o
reset, mas o **no-show não**; o passo 7 é parcial: `/ratings/me` expõe os
campos de OP, mas mantém a divisão e o progresso legados; `/rankings` ordena por
OP apenas com temporada ativa e cai na leitura legada sem temporada. A tabela
`player_season_op` não tem coluna `version`; a concorrência usa lock de linha e
a unicidade do ledger.

**Backfill:** não há OP histórico. A primeira temporada com OP começa vazia;
temporadas anteriores não são reconstruídas. O MMR existente é a base para a
primeira colocação.

**Índices implementados:**

- `player_season_op (format_id, season_id, op)` para a leitura e a disputa de
  Lenda;
- `op_events (user_id, season_id, created_at)`;
- `op_events (season_id, format_id, created_at)`;
- unicidade `op_events (user_id, match_id, event_type)`, inclusive com
  `match_id` nulo para os eventos sem partida;
- índice único parcial de `op_events (user_id, season_id, format_id)` para
  `event_type = 'season_reset'`, que torna o reset idempotente.

---

## 6. Dados existentes e lacunas

**[F]** Existem: `rating_accounts`, `rating_events`, `season_placements`,
`seasons`, Glicko-2, a leitura de divisão por MMR e, desde as fases A–D,
`player_season_op` e `op_events` com subdivisões, carry, colocação operacional,
Lenda por vagas, reset de MMR no fechamento e leitura de ranking por OP.

**[F]** Continuam inexistentes: evento de OP para no-show, endpoint público de
Lenda, job de conciliação de partidas `FINALIZED` sem OP, evento de ajuste
administrativo/compensação de OP e teste de concorrência de OP em PostgreSQL
real.

**[F]** `rating_events.match_id` continua `NOT NULL`. O reset de MMR não cria
evento em `rating_events`: ele é auditado no evento `season_reset` de
`op_events`, com `mmr_before`/`mmr_after`. Não há alteração silenciosa do MMR;
a conta é atualizada na mesma transação do evento.

---

## 7. Critérios de aceite (para quando implementar)

1. Os 17 degraus nominais existem e a leitura é IV → III → II → I.
2. 100 OP por subdivisão; 90 + 40 = próximo degrau com 30.
3. 10 − 40 = subdivisão anterior com 70; 0 − 40 = Iniciado IV com 0.
4. Colocação: 5 partidas por temporada; derrota 0; ao fim, elo por MMR com
   0 OP; teto Coroado III; Lenda nunca por colocação.
5. Ganho base 40, faixa 30–50 por `p`, convergência ±2 por subdivisão com cap
   ±6, delta limitado a ±55, empate 0.
6. Lenda: 50 vagas por modalidade; entrada por vaga livre ou ultrapassagem;
   quem sai mantém OP e volta a Coroado I; sem promoção automática.
7. Reset: OP zera; MMR regride 25% para 1500; colocação reinicia; Lenda
   esvazia.
8. Só ranqueada FINALIZED com presença gera OP; casual/lobby fechado não;
   no-show gera derrota de OP e mantém as penalidades existentes.
9. Nenhum OP em partida cancelada, anulada ou em disputa.
10. Reaplicar a mesma finalização não duplica OP; duas finalizações
    concorrentes não criam 51 vagas.
11. O ledger reconstrói o estado; correção é evento compensatório.
12. Nenhuma resposta expõe MMR, RD ou volatilidade.
13. Testes de mesa cobrem fórmula, carry, piso, Lenda, reset e no-show; testes
    de integração cobrem constraints, idempotência e concorrência.

**[F] Estado em 2026-12-11:**

- **Atendidos:** 1, 2, 3, 4 (elo por MMR, piso Iniciado IV, teto Coroado III,
  Lenda nunca por colocação), 5, 6 (com `LENDA_MIN_OP=100`), 7, 9, 11 (o ledger
  tem antes/depois e eventos de vaga/reset; não há comando de rebuild) e 12.
- **Parciais:** 8 (só ranqueada `FINALIZED` com presença gera OP; o no-show
  ainda não gera derrota de OP); 10 (idempotência por partida coberta;
  concorrência de 50 vagas coberta no banco de teste, não em PostgreSQL real);
  13 (fórmula, carry, piso, Lenda e reset cobertos; no-show e concorrência real
  não).
- **Não implementado:** endpoint público de Lenda, conciliação de partidas sem
  OP, ajuste/compensação administrativa e teste de concorrência em PostgreSQL.

---

## 8. Relação com as ADRs

- **ADR 0025:** o MMR continua oculto e soberano no matchmaking; esta ADR
  acrescenta a camada visível de OP.
- **ADR 0043/0093:** a temporada é trimestral; o OP reseta junto com a
  temporada e a colocação recomeça.
- **ADR 0045:** a leitura competitiva continua sem MMR bruto; a divisão
  exibida passa a ser elo/OP.
- **ADR 0086:** as faixas de trust do matchmaking não são OP e não mudam.
- **ADR 0039:** presença, ausência e penalidades continuam valendo; o no-show
  ganha o efeito de OP.
- **ADR 0090:** o índice de confiabilidade da quadra é outro indicador; não
  lê nem escreve OP.
- **ADR 0084:** a honra pós-partida é independente do OP; a insígnia O Honrado
  não depende dele.

---

## 9. Conflitos e questões abertas

### 9.1 Conflitos identificados na aprovação e estado atual

| # | Conflito na aprovação | Onde | Estado em 2026-12-11 |
|---|---|---|---|
| 1 | A divisão visível é derivada do MMR, não de OP. | `ratings/engine.py` (`division_for`, `division_progress`) | **PARCIAL** — `/ratings/me` e `/rankings` expõem OP/elo/subdivisão, mas o campo legado `division` e o progresso continuam derivados do MMR. |
| 2 | Lenda é automática em MMR ≥ 1800. | `ratings/engine.py` | **RESOLVIDO** — a Lenda é 50 vagas por OP, sem promoção automática; o MMR ≥ 1800 só mapeia ordinal para convergência. |
| 3 | O fechamento da temporada não regride o MMR. | `season/service.py` (`close_expired_season`) | **RESOLVIDO** — o fechamento chama `reset_season` antes do commit e aplica 25% rumo a 1500. |
| 4 | O fechamento não zera OP (não existe OP). | `season/service.py` | **RESOLVIDO** — a nova temporada nasce em colocação com OP 0 e evento `season_reset`. |
| 5 | `rating_events.match_id` é `NOT NULL`. | `ratings/models.py` | **PARCIAL** — o reset não cria evento em `rating_events`; é auditado em `op_events.season_reset` com `mmr_before`/`mmr_after`. |
| 6 | O ranking é por MMR. | `ratings/service.py` (`leaderboard`, `position_for`) | **PARCIAL** — com temporada ativa, o ranking usa degrau + OP; sem temporada, cai na leitura legada por MMR. |
| 7 | A contagem de colocação é por temporada, mas há caminhos de leitura que usam `matches_played` vitalício como fallback. | `ratings/service.py`, `ratings/engine.py` | **PARCIAL** — `season_placements.matches_played` e `player_season_op.placement_matches` coexistem; a fonte única ainda não foi fixada. |
| 8 | `ELOS_E_INSIGNIAS.md` ainda descreve “Divisão” como leitura competitiva do **rating**. | `docs/product/ELOS_E_INSIGNIAS.md` §1 | **RESOLVIDO** — a nota e a definição foram atualizadas para a leitura legada + OP, sem mudar os nomes aprovados. |

### 9.2 Pontos abertos

| # | Questão | Estado em 2026-12-11 |
|---|---|---|
| 1 | Cortes de MMR que definem cada subdivisão. | **RESOLVIDO** em 2026-12-11 com o mapping 200/50 (1200/1400/1600/1800, piso nominal 1000) adotado em §2.4. O mesmo mapping é usado na convergência e na colocação, que trunca em Coroado III (teto). |
| 2 | Crédito de OP em vitória durante a colocação (transitório ou zero). | **IMPLEMENTADO como zero** — todo evento de colocação grava `delta=0`; exibir `+OP` continua dependendo do dono. |
| 3 | Destino de quem não completa as 5 partidas de colocação até o fim da temporada. | **ABERTO** — o estado permanece em colocação; o reset da temporada seguinte cria um novo estado de colocação. Não há regra explícita para o resíduo. |
| 4 | Ordem de preenchimento de vaga livre de Lenda com empate de OP. | **RESOLVIDO** — `LENDA_MIN_OP=100` e ordenação completa por OP → MMR → vitórias → chegada → `user_id` (§2.6). |
| 5 | Saída da Lenda por queda própria de OP, sem ultrapassagem nominal. | **RESOLVIDO** — sai para Coroado I mantendo o OP, com `legend_exit`. |
| 6 | “Regride 25% para 1500”. | **RESOLVIDO** — adotada a distância até 1500: `1500 + 0,75*(MMR-1500)` (§2.7). |
| 7 | Nome/formato do endpoint de ranking de Lenda e sua paginação. | **ABERTO** — só existe `in_legend` no ranking geral; não há endpoint dedicado. |
| 8 | Tratamento de OP em partida `DISPUTED` que depois é corrigida. | **PARCIAL** — partida em disputa não gera OP; não há evento compensatório se o resultado canônico mudar depois. |
| 9 | Se o reset preserva `matches_played` vitalício e como a colocação da nova temporada se relaciona com ele. | **ABERTO** — o reset não altera `rating_accounts.matches_played`; a nova temporada nasce em colocação no OP. A relação entre o vitalício e a colocação não foi formalizada. |
| 10 | Mínimo de OP para ocupar **vaga livre** de Lenda. | **RESOLVIDO** — `LENDA_MIN_OP=100`. |
| 11 | Contagem de **vitórias da temporada** usada no desempate da Lenda. | **RESOLVIDO** — `rating_events` com `result='WIN'` na janela `starts_at`/`ends_at` da temporada, por modalidade. |
| 12 | Estado final da colocação: elo por MMR com teto Coroado III (decisão [D]) × Iniciado IV com 0 OP (implementação). | **RESOLVIDO** em 2026-12-11 — a 5ª partida usa `rating_event.rating_after` no mapping de §2.4, com piso Iniciado IV, teto Coroado III e OP 0; nunca grava Lenda. |
| 13 | Job de reconciliação de partidas `FINALIZED` que ficaram sem evento de OP. | **ABERTO** — não existe worker/job de reconciliação; falhas de escrita só são cobertas pela transação da finalização. |
| 14 | Concorrência de OP testada em PostgreSQL real (duas finalizações e o 50º lugar). | **ABERTO** — os testes de integração atuais não exercitam PostgreSQL real; a garantia de código é lock + constraints. |
| 15 | Duas contagens de colocação: `season_placements.matches_played` e `player_season_op.placement_matches`. | **ABERTO** — coexistem; o ranking da fase D exige a primeira e o estado de OP usa a segunda. |
| 16 | Ajuste administrativo e compensação de OP. | **ABERTO** — `op_events` não tem fluxo de `admin_adjust`/`compensation` implementado. |

---

## 10. O que está implementado e o que falta

**Implementado no backend (fases A–D):**

- tabelas `player_season_op` e `op_events`, com constraints e índices;
- cálculo de ganho/perda, convergência, delta limitado e empate;
- subdivisões IV–I, promoção/queda com carry e piso Iniciado IV;
- colocação de 5 partidas por temporada/modalidade com elo/subdivisão por MMR
  (piso Iniciado IV, teto Coroado III) e 0 OP;
- Lenda com 50 vagas, mínimo de 100 OP, desempate determinístico e troca de
  vaga na mesma transação;
- reset trimestral de OP e regressão de MMR para 1500 com RD/volatilidade
  preservados;
- hook na finalização ranqueada e no fechamento da temporada;
- leitura de `op`, `elo`, `subdivision`, colocação e `in_legend` em
  `/ratings/me`, ranking por degrau/OP em `/rankings` e posição por OP;
- consumo dos campos de OP pelo perfil mobile (PR #278).

**Ainda não implementado / aberto:**

- evento de OP para **no-show** (deixado para a Q-70);
- **endpoint público de Lenda** com as 50 vagas e paginação;
- **job de reconciliação** de partidas `FINALIZED` sem evento de OP;
- **concorrência testada em PostgreSQL real** para OP e para a 50ª vaga;
- compensação de OP para partida `DISPUTED` corrigida depois;
- ajuste administrativo (`admin_adjust`) e compensação (`compensation`);
- fonte única das duas contagens de colocação;
- leitura de ranking por OP no mobile.

O MMR continua decidindo matchmaking, a divisão legada continua em
`/ratings/me`, e as penalidades da ADR 0039 continuam valendo. A fase D está no
PR #284 e depende de merge para chegar à `main`.

---

## 11. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| O que é visível? | **OP**, elo e subdivisão. |
| O que é escondido? | **MMR** (Glicko-2), RD e volatilidade. |
| Quem decide o matchmaking? | O **MMR**; o OP não forma partida. |
| Quantos elos? | **5**: Iniciado, Competidor, Campeão, Coroado, Lenda. |
| Subdivisões? | **4 (IV–I)** em todos, exceto Lenda. |
| OP por subdivisão? | **100**, com carry na subida e na queda. |
| Colocação? | **5 partidas/temporada**; derrota 0; ao fim, elo/subdivisão por MMR (`rating_after`) com 0 OP; piso **Iniciado IV**, teto **Coroado III**; Lenda nunca por colocação. |
| Ganho por partida? | Base **40** (30–50 por probabilidade), convergência **±2/subdivisão** (cap ±6), limite **±55**, empate **0**. |
| Lenda? | **50 vagas por modalidade**, por OP, com **mínimo de 100 OP**; sem promoção automática; quem sai mantém OP e volta a **Coroado I**. Desempate: OP → MMR → vitórias → chegada → `user_id`. |
| Reset? | OP **zera**; MMR **regride 25% para 1500** por `1500 + 0,75*(MMR-1500)`; RD/volatilidade preservados. |
| Quem gera OP? | Só **ranqueada FINALIZED com presença**; casual/lobby fechado não; no-show é derrota **ainda não implementada**. |
| Onde fica o estado? | `player_season_op` (projeção) + `op_events` (append-only), ambos implementados. |
