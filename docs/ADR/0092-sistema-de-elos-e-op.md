# ADR 0092 — Sistema de elos e OP (pontos de elo)

- **Status:** Aprovada pelo dono em 2026-12-09.
  **PLANNED_CONFIRMED:** aprovada, **não implementada**. Não existem hoje
  `player_season_op`, `op_events`, cálculo de OP, colocação por temporada com
  teto, promoção/queda com carry, vagas de Lenda nem reset trimestral de MMR.
  A divisão visível atual continua sendo derivada do MMR.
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

**[F]** Não existe pontuação visível de progressão, promoção, queda, carry,
colocação com teto, Lenda por vagas nem qualquer tabela de OP. Também não
existe reset de MMR no fechamento.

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

**[PROPOSED]** A decisão fecha a derrota em 0 OP e o estado final em 0 OP, mas
não fecha se a **vitória durante a colocação** credita OP transitório. Como o
valor é descartado no fim, a implementação não deve persistir OP de colocação
como estado definitivo; se o app for exibir `+OP` durante a colocação, isso
depende de decisão do dono.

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
- **[PROPOSED]** Os cortes de MMR que definem cada **subdivisão** não estão
  fixados nesta decisão (hoje só existem os cortes de elo em 1200, 1400, 1600
  e 1800). Sem essa tabela, o `gap` de convergência e o teto Coroado III da
  colocação não podem ser calculados. Ver §9.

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
`in_legend` e `legend_joined_at` ficam em `player_season_op`; a posição é
derivada da ordenação, não persistida como autoridade.

**[PROPOSED]** A decisão não fixa a ordem de preenchimento quando há **vaga
livre e mais de um candidato com o mesmo OP** (por exemplo, no começo da
temporada, com todos em 0 OP). O desempate do corte (MMR, vitórias, chegada)
é o candidato natural, mas não está declarado para vaga livre.

**[PROPOSED]** A decisão não fixa se um jogador que sai da Lenda por queda
própria de OP (sem ter sido ultrapassado por um candidato específico) também
volta a Coroado I. A leitura de ranking por OP implica que sim, mas o texto
fala em “quem ultrapassou”.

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

**[PROPOSED]** A decisão diz “regride 25% para 1500”, mas não explicita se os
25% são sobre a distância até 1500 (fórmula acima) ou 25% do rating. A fórmula
acima é a leitura compatível com “para 1500”; confirmar antes de implementar.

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

### 2.9 Dados

**[D]** O estado é `player_season_op`; o histórico é `op_events`
append-only. Nenhuma das duas tabelas existe hoje.

**[C]** Estrutura mínima proposta:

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
| `in_legend` | booleano | vaga ativa na Lenda |
| `legend_joined_at` | timestamptz | `NULL` fora da Lenda |
| `entered_coroado_i_at` | timestamptz | apoio ao desempate “quem chegou antes” |
| `version` | inteiro | concorrência otimista |
| `updated_at` | timestamptz | atualização da projeção |

`op_events` — ledger append-only:

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | UUID | PK |
| `user_id` | UUID | FK `users` |
| `season_id` | UUID | FK `seasons` |
| `format_id` | UUID | FK `sport_formats` |
| `match_id` | UUID | FK `matches`, nulo em reset/compensação |
| `event_type` | texto | `ranked_match`, `no_show`, `legend_enter`, `legend_exit`, `season_reset`, `compensation`, `admin_adjust` |
| `delta` | inteiro | pode ser negativo; 0 em eventos de vaga |
| `op_before` / `op_after` | inteiro | antes/depois |
| `elo_before` / `elo_after` | texto | antes/depois |
| `subdivision_before` / `subdivision_after` | smallint | `NULL` em colocação e em Lenda |
| `mmr_before` / `mmr_after` | numérico | cópia para auditoria da convergência |
| `expected_score` | numérico | `p` usado no cálculo |
| `convergence` | inteiro | ajuste aplicado, −6..+6 |
| `reason` | texto | motivo legível/curto |
| `actor_user_id` | UUID | nulo em evento automático; preenchido em ajuste admin |
| `idempotency_key` | texto | único; ex. `op:{match_id}:{user_id}` |
| `created_at` | timestamptz | relógio do backend |

**[C]** Regras de integridade:

- `op_events` não sofre `UPDATE` nem `DELETE`; correção é evento
  `compensation` referenciando o evento original.
- O mesmo jogador/partida gera no máximo um evento de resultado
  (`unique(match_id, user_id, event_type)`), salvo eventos de vaga com
  `delta=0`.
- `player_season_op.op` é reconstruível pela soma dos deltas do ledger; a
  projeção pode ser rebuiltada.
- A escrita de OP acontece na mesma transação da finalização da partida e da
  aplicação do MMR. Falha em qualquer etapa desfaz tudo.
- O estado é por temporada: a virada não reaproveita `player_season_op` da
  temporada anterior.

**[C]** Sobre a colocação: `season_placements` já guarda a contagem por
temporada. A implementação deve manter **uma única fonte** para a contagem
(ou migrar a responsabilidade para `player_season_op.placement_matches` e
manter `season_placements` como leitura de rating), sem duas contagens
divergentes.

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

### 2.12 Antiabuso

**[D]** O OP nunca é comprado, transferido ou editado pelo jogador. Ajuste
administrativo exige autorização, justificativa e auditoria (`admin_adjust`).

**[C]** OP exige presença verificada e partida ranqueada finalizada; o backend
deve detectar e registrar anomalias (partidas repetidas entre os mesmos
jogadores, resultados combinados, no-show em série) sem punição automática
por um único sinal. Trust Factor e OP são independentes: uma denúncia ou um
evento de trust não altera OP automaticamente.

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
- Nada desta ADR está implementado; o comportamento atual permanece.

---

## 5. Modelo de dados futuro (PLANNED)

**[C]** Migração proposta, em ordem:

1. Criar `player_season_op` e `op_events` com constraints e índices.
2. Criar o serviço de OP com cálculo puro (sem banco) e testes de mesa.
3. Integrar a finalização da partida para gravar MMR e OP na mesma transação.
4. Implementar colocação, teto Coroado III e leitura.
5. Implementar promoção/queda, carry e Lenda.
6. Implementar reset trimestral (OP + MMR) e no-show.
7. Migrar a leitura de `/ratings/me` e `/rankings` para OP.

**Backfill:** não há OP histórico. A primeira temporada com OP começa vazia;
temporadas anteriores não são reconstruídas. O MMR existente é a base para a
primeira colocação.

**Índices mínimos:**

- `player_season_op (season_id, format_id, op DESC)` para a disputa de Lenda;
- `op_events (user_id, season_id, created_at)`;
- `op_events (season_id, format_id, created_at)`;
- unicidade de `op_events (match_id, user_id, event_type)` quando `match_id`
  não for nulo.

---

## 6. Dados existentes e lacunas

**[F]** Existem: `rating_accounts`, `rating_events`, `season_placements`,
`seasons`, Glicko-2 e a leitura de divisão por MMR.

**[F]** Não existem: OP, `player_season_op`, `op_events`, subdivisões, carry,
colocação com teto, Lenda por vagas, reset de MMR no fechamento, evento de
reset de rating e leitura de ranking por OP.

**[F]** `rating_events.match_id` é `NOT NULL`; um reset de MMR não cabe no
modelo atual sem um evento próprio. A trilha append-only do reset precisa ser
resolvida na implementação (novo tipo/tabela ou evento compensatório com
`match_id` nulo), sem alterar MMR silenciosamente.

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

### 9.1 Conflitos com o código atual

| # | Conflito | Onde | Efeito |
|---|---|---|---|
| 1 | A divisão visível é derivada do MMR, não de OP. | `ratings/engine.py` (`division_for`, `division_progress`) | A leitura precisa migrar para OP; o MMR deixa de definir a divisão exibida. |
| 2 | Lenda é automática em MMR ≥ 1800. | `ratings/engine.py` | A Lenda passa a ser 50 vagas por OP, sem promoção automática. |
| 3 | O fechamento da temporada não regride o MMR. | `season/service.py` (`close_expired_season`) | O reset trimestral de −25% precisa ser implementado; hoje o rating persiste. |
| 4 | O fechamento não zera OP (não existe OP). | `season/service.py` | O reset de OP precisa nascer junto com o ledger. |
| 5 | `rating_events.match_id` é `NOT NULL`. | `ratings/models.py` | O reset de MMR não tem onde ser registrado sem um evento/tipo próprio. |
| 6 | O ranking é por MMR. | `ratings/service.py` (`leaderboard`, `position_for`) | O ranking por OP e a Lenda por vaga exigem nova ordenação. |
| 7 | A contagem de colocação é por temporada, mas há caminhos de leitura que usam `matches_played` vitalício como fallback. | `ratings/service.py`, `ratings/engine.py` | A fonte única da colocação precisa ser fixada; não misturar contagem vitalícia com a da temporada. |
| 8 | `ELOS_E_INSIGNIAS.md` ainda descreve “Divisão” como leitura competitiva do **rating**. | `docs/product/ELOS_E_INSIGNIAS.md` §1 | O documento de nomes foi mantido intacto; a definição operacional passa a ser OP (ADR 0092). Atualizar a descrição em revisão própria. |

### 9.2 Pontos abertos

| # | Questão | Estado |
|---|---|---|
| 1 | Cortes de MMR que definem cada subdivisão (hoje só há cortes de elo). | **PROPOSED** — bloqueia convergência e teto Coroado III. |
| 2 | Crédito de OP em vitória durante a colocação (transitório ou zero). | **PROPOSED** — não persistir como estado final. |
| 3 | Destino de quem não completa as 5 partidas de colocação até o fim da temporada. | **PROPOSED** |
| 4 | Ordem de preenchimento de vaga livre de Lenda com empate de OP. | **PROPOSED** |
| 5 | Saída da Lenda por queda própria de OP, sem ultrapassagem nominal. | **PROPOSED** |
| 6 | “Regride 25% para 1500”: distância até 1500 (fórmula desta ADR) ou 25% do rating. | **PROPOSED** — a fórmula acima é a leitura adotada como contrato. |
| 7 | Nome/formato do endpoint de ranking de Lenda e sua paginação. | **PROPOSED** |
| 8 | Tratamento de OP em partida `DISPUTED` que depois é corrigida. | **PROPOSED** — até resolver, não aplicar OP. |
| 9 | Se o reset preserva `matches_played` vitalício e como a colocação da nova temporada se relaciona com ele. | **PROPOSED** |
| 10 | Mínimo de OP para ocupar **vaga livre** de Lenda (0 ou acima do corte). | **PROPOSED** — sem isso, não preencher vaga livre automaticamente. |
| 11 | Contagem de **vitórias da temporada** usada no desempate da Lenda: hoje não há projeção própria; precisa sair de `rating_events`/resultados. | **PROPOSED** — a decisão fixa o critério, não a fonte. |

---

## 10. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe hoje:

- tabela `player_season_op` nem `op_events`;
- cálculo de OP, ganho, perda, carry, promoção ou queda;
- subdivisões IV–I em código ou na API;
- colocação com teto Coroado III e OP zero;
- Lenda por 50 vagas, ranking de Lenda ou troca de vaga;
- reset trimestral de OP e regressão de MMR;
- evento de OP para no-show;
- leitura de elo/OP no app.

A divisão visível, o ranking, o matchmaking e as penalidades continuam
exatamente como hoje até a implementação.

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
| Colocação? | **5 partidas/temporada**; derrota 0; ao fim, elo por MMR com 0 OP; teto **Coroado III**. |
| Ganho por partida? | Base **40** (30–50 por probabilidade), convergência **±2/subdivisão** (cap ±6), limite **±55**, empate **0**. |
| Lenda? | **50 vagas por modalidade**, por OP; sem promoção automática; quem sai mantém OP e volta a **Coroado I**. |
| Reset? | OP **zera**; MMR **regride 25% para 1500**. |
| Quem gera OP? | Só **ranqueada FINALIZED com presença**; casual/lobby fechado não; no-show é derrota. |
| Onde fica o estado? | `player_season_op` (projeção) + `op_events` (append-only). |
