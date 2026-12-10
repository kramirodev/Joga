# ADR 0093 — Temporada, trilha de recompensas e teto de XP

- **Status:** Aprovada pelo dono em 2026-12-09.
  **PLANNED_CONFIRMED:** aprovada, **não implementada**. A temporada corrente
  (2026-Q4) continua com a trilha de 30 níveis e o teto de 1.000 XP/dia. A
  trilha de 8 recompensas e o teto de 500 XP/dia valem a partir de 2027-Q1.
  Não existe hoje a tabela `season_rules`.
- **Data:** 2026-12-09
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0093**. Conferência em `docs/ADR/`:
  antes desta lane, o maior número era **0091**; **0092 e 0093 estavam
  livres**. Nenhum arquivo existente é renumerado.
- **Relaciona:** [ADR 0043](0043-temporada-trimestral-passe-e-customizacao.md)
  (temporada trimestral e progressão), [ADR 0045](0045-estatisticas-leitura-competitiva-e-inteligencia-de-rede.md)
  (leitura competitiva), [ADR 0049](0049-modelo-tributario-da-intermediacao.md)
  (modelo tributário do ingresso; passe fora do escrow), [ADR 0079](0079-catalogo-mensal-e-passe-de-temporada.md)
  (catálogo, passe e entregas), [ADR 0092](0092-sistema-de-elos-e-op.md)
  (elos e OP) e [`../ESPECIFICACAO_TEMPORADA_E_CATALOGO.md`](../ESPECIFICACAO_TEMPORADA_E_CATALOGO.md).
- **Substitui, no que conflitar:** a trilha de 30 níveis e o teto de 1.000
  XP/dia como regra geral da temporada, a partir de 2027-Q1. Não substitui a
  assinatura do passe, as entregas mensais de tickets (ADR 0079/0049), o
  catálogo, as insígnias nem a política de reembolso. Para 2026-Q4, nada muda.

Legenda: **[D]** decisão do dono em 09/12/2026, não reabrir. **[C]** decisão de
contrato derivada, necessária para implementar e testar; revisável pelo dono.
**[PROPOSED]** ponto ainda não fechado; não implementar como se estivesse.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** A temporada é trimestral e usa o trimestre de calendário
(`quarter_bounds`): começa no primeiro dia do trimestre e termina no primeiro
dia do trimestre seguinte. O código é `AAAA-Qn` (por exemplo, `2026-Q4`).

**[F]** A trilha tem **30 níveis**, com `XP_PER_LEVEL = 150` e
`MAX_LEVEL = 30`, total de **4.500 XP**. O teto diário é `DAILY_XP_CAP =
1.000`, aplicado no dia de `America/Sao_Paulo`; o excesso não é creditado.
`admin` fica fora do teto.

**[F]** As fontes de XP existentes são:

| Fonte | XP | Onde nasce |
|---|---:|---|
| Partida concluída | **100** | Conclusão da reserva (`bookings/service.py`) |
| Vitória | **40** | Finalização do resultado (`results/service.py`) |
| Quadra nova | **50** | Primeira partida na quadra |
| Missão semanal | **40 cada** | `MISSION_DEFINITIONS`: jogar, quadra nova, check-in no horário |
| Admin | livre | Ajuste operacional auditado |

**[F]** Missões são semanais, três por semana, e hoje valem 40 XP cada, o que
já coincide com a decisão. O XP é append-only em `xp_events`, idempotente por
`ref_id`/chave e projetado em `season_progress`.

**[F]** A trilha é semeada por `seed_season_track`, que percorre
`range(1, MAX_LEVEL + 1)`, grava `xp_required = nível * 150` e distribui itens
de `TRACK_ITEMS` (sete itens), tickets gratuitos e chaves de lobby. A tabela
`season_rules` não existe; os números são constantes de código.

**[F]** O fechamento da temporada (`close_expired_season`) fecha a temporada
vencida, cria a seguinte e semeia novamente a trilha. Não há regra por
temporada persistida.

### 1.2 O problema

**[D]** A trilha de 30 níveis é longa demais para o tamanho real da temporada
e o teto de 1.000 XP/dia não conversa com a trilha de 8 recompensas. Sem uma
tabela de regras por temporada, o número de níveis, o XP por nível e o teto
ficam presos no código e não podem variar sem deploy. A temporada corrente já
está em andamento e não pode ser reescrita.

**[D]** A decisão fixa uma trilha curta e legível — **8 recompensas de 300 XP**
—, um teto diário de **500 XP** e regras por temporada em `season_rules`. A
temporada de 2026-Q4 é preservada como está; a nova trilha começa em 2027-Q1.

### 1.3 Princípios

**[D]**

- **XP não é comprado.** Nenhuma fonte de XP é paga; o passe não vende XP.
- **Igual para todos.** As fontes valem para qualquer jogador, sem multiplicador
  comercial.
- **Regra por temporada.** Níveis, XP por recompensa, missões e teto ficam em
  `season_rules`, não em constante de código.
- **Sem retroatividade.** Temporada iniciada mantém a regra com que começou.
- **Idempotência.** O mesmo fato não credita XP duas vezes; o ledger é
  append-only.
- **Teto diário claro.** O dia é o do produto (`America/Sao_Paulo`); o excesso
  não vira saldo.

---

## 2. Decisão

### 2.1 Temporada

**[D]** A temporada é **trimestral (13 semanas)**, como hoje. O trimestre é o
de calendário e os números de cada temporada ficam em `season_rules`.

**[C]** A temporada continua usando o trimestre de calendário (`AAAA-Qn`), com
início e fim nos limites do trimestre. “13 semanas” é a leitura de calendário;
um trimestre pode ter 90–92 dias. A fronteira de temporada continua em UTC,
como hoje; o dia do teto de XP continua em `America/Sao_Paulo`. Não há mudança
de fuso nesta decisão.

### 2.2 Trilha de 8 recompensas

**[D]** A temporada tem **8 recompensas**, **300 XP cada**, total de
**2.400 XP**. Cada recompensa é um nível da trilha; o nível 8 fecha a trilha.

| Nível | XP necessário | XP acumulado |
|---:|---:|---:|
| 1 | 300 | 300 |
| 2 | 300 | 600 |
| 3 | 300 | 900 |
| 4 | 300 | 1.200 |
| 5 | 300 | 1.500 |
| 6 | 300 | 1.800 |
| 7 | 300 | 2.100 |
| 8 | 300 | 2.400 |

**[C]** O resgate continua como hoje: o nível fica disponível quando o XP total
da temporada alcança `xp_required`; o resgate é idempotente por
`(usuário, temporada, nível)` e não exige resgatar os níveis anteriores em
ordem. O nível 8 só abre com 2.400 XP.

**[PROPOSED]** A decisão fixa o número de recompensas e o custo em XP, mas
**não fixa a lista de itens** de cada uma das 8 recompensas nem a distribuição
entre trilha livre, XP e passe. O catálogo atual tem sete itens em 30 níveis e
não serve como lista pronta. Q-47 deve usar o catálogo aprovado e o dono
confirma a lista; não inventar item, raridade ou arte.

**[PROPOSED]** Também não está fixado se a trilha de 8 mantém tickets
gratuitos, chaves de lobby e insígnia de temporada nos mesmos níveis da trilha
antiga (5/10/15/20/25/30 e 12/20/28). A decisão fala apenas em 8 recompensas;
esses brindes precisam de decisão própria.

### 2.3 Fontes de XP

**[D]**

| Fonte | XP | Regra |
|---|---:|---|
| Partida | **100** | Uma vez por partida e jogador |
| Missão semanal | **40 cada** | **3 missões por semana** (120 XP/semana) |
| Teto diário | **500** | Limite de XP creditado no dia |

**[D]** As missões são três por semana, 40 XP cada. A decisão fecha as fontes
de progressão em partida e missão; não cria XP por sequência, indicação ou
compra. O XP de vitória e o de quadra nova que já existem não foram revogados
e seguem para decisão em §6.

**[C]** O teto de 500 XP/dia vale para todas as fontes de progressão, somadas
no dia de `America/Sao_Paulo`. `admin` continua isento. Quando o teto é
atingido, o crédito é limitado ao restante do dia e o excedente não é
guardado para o dia seguinte; o evento `xp.capped` registra bruto e creditado.
O comportamento atual de descarte do excesso é preservado.

**[C]** O XP é por temporada e por jogador. A virada de temporada começa em
zero; não há transporte de XP. O ledger `xp_events` continua append-only e
idempotente.

**[PROPOSED]** A decisão fixa “partida 100 XP”, mas não revoga explicitamente
o XP de **vitória (40)** nem o de **quadra nova (50)** que existem hoje. Esses
bônus alteram o ritmo de fechamento da trilha. Q-47 deve confirmar com o dono
se eles continuam; não removê-los por conta própria.

### 2.4 Teto diário

**[D]** O teto é **500 XP por dia**.

**[C]**

- O dia é `America/Sao_Paulo`, com virada à meia-noite local.
- O teto soma partida, vitória, quadra nova e missões.
- `admin` fica fora do teto.
- O excesso não é creditado e não vira saldo, ticket ou XP futuro.
- O primeiro evento que bate o teto emite `xp.capped` com `xp_gross`,
  `xp_credited` e `cap`, uma vez por temporada/jogador/dia.
- O teto não bloqueia a partida nem o resgate; apenas limita o XP creditado.

### 2.5 Ritmo de fechamento

**[D]** Com **2 partidas por semana**, a trilha de 2.400 XP fecha na
**semana ~12** sem missões e na **semana ~10** com missões.

**[C]** A tabela abaixo mostra a aritmética da decisão:

| Cenário por semana | XP/semana | Semanas até 2.400 |
|---|---:|---:|
| 2 partidas, sem missão | 200 | **12,0** |
| 2 partidas + 1 missão (40) | 240 | **10,0** |
| 2 partidas + 3 missões (120) | 320 | **7,5** |
| 2 partidas + 3 missões + vitórias a 50% (40 cada) | 360 | **6,7** |

**[C]** O número “~10 semanas com missões” corresponde a **uma missão por
semana** (40 XP), não às três missões de 40 XP. Com as três missões, a trilha
fecha por volta da semana 8. Ver §6.1, item 4.

**[C]** O teto de 500 XP/dia não limita o cenário de 2 partidas/semana: mesmo
com três missões no mesmo dia, o total é 320 XP. O teto só morde com 5
partidas no mesmo dia (500 XP) ou combinação equivalente.

### 2.6 Temporada 2026-Q4

**[D]** A temporada **2026-Q4 mantém a trilha de 30 níveis e o teto de
1.000 XP/dia**. Nada é migrado, recalculado ou reemitido.

- Os níveis, o XP acumulado, os resgates, os tickets gratuitos e as chaves de
  lobby já concedidos permanecem.
- A trilha de 8 e o teto de 500 valem a partir de **2027-Q1**.
- **[C]** `season_rules` deve ser semeada com uma linha legada para 2026-Q4
  (30 × 150, teto 1.000) e uma linha nova para 2027-Q1 (8 × 300, teto 500).
- O fechamento de 2026-Q4 não reescreve a trilha antiga; a temporada seguinte
  nasce com a regra nova.

### 2.7 `season_rules`

**[C]** Estrutura mínima por temporada:

| Coluna | Tipo | Regra |
|---|---|---|
| `season_id` | UUID | FK `seasons`, PK |
| `track_version` | smallint | versão da trilha |
| `reward_count` | smallint | 8 (2027-Q1+) ou 30 (legado) |
| `xp_per_reward` | inteiro | 300 (2027-Q1+) ou 150 (legado) |
| `total_xp` | inteiro | `reward_count * xp_per_reward` |
| `xp_per_match` | inteiro | 100 |
| `mission_count` | smallint | 3 |
| `xp_per_mission` | inteiro | 40 |
| `daily_xp_cap` | inteiro | 500 (2027-Q1+) ou 1.000 (legado) |
| `day_timezone` | texto | `America/Sao_Paulo` |
| `created_at` / `updated_at` | timestamptz | auditoria |

**[C]** Constraints: valores positivos; `total_xp = reward_count *
xp_per_reward`; uma linha por temporada. A regra funciona como snapshot
imutável da temporada: a operação normal não altera a linha; um ajuste
excepcional exige ato administrativo auditado ou nova temporada. O código deve
ler a regra da temporada, não a constante global.

**[C]** `season_track_levels` continua sendo a materialização por temporada:
para 2027-Q1, 8 linhas com `xp_required` 300, 600, …, 2.400. O `track_version`
da temporada deve refletir a versão da trilha. A lista de itens e a
distribuição free/XP/pass ficam **[PROPOSED]** (§2.2).

**[C]** Os demais campos financeiros previstos na especificação
(`free_tickets_enabled`, `pass_track_window_days`, `free_track_window_days`,
`ticket_cost_cents`, `tax_rate_bps`) **não** são decididos por esta ADR e
continuam como lacunas da especificação financeira.

### 2.8 Leitura, resgate e passe

**[C]** Os contratos existentes continuam:

- `GET /me/progress`: XP, nível, trilha e missões;
- `GET /me/progress/track`: níveis e recompensas;
- `POST /me/progress/track/{level}/claim`: resgate idempotente;
- `GET /me/progress/missions`: missões da semana;
- `GET /me/pass`: assinatura e entregas do passe.

**[C]** Em 2027-Q1, a trilha devolve 8 níveis, não 30. O app não reconstrói
regra: lê o estado do backend. O resgate de item de passe continua exigindo
passe ativo quando o nível for da trilha paga; a entrega mensal de tickets do
passe continua na ADR 0079 e não é a mesma coisa que a recompensa de nível.

**[C]** A trilha de 8 não altera o valor da assinatura, a franquia mensal, a
entrega de tickets, o escrow nem o reembolso do passe. “Passe” nesta ADR é a
**trilha de temporada**; a assinatura do passe continua com sua própria regra.

---

## 3. Alternativas consideradas

| Alternativa | Por que não |
|---|---|
| Manter 30 níveis × 150 XP | Trilha longa e desalinhada com a temporada; não é a decisão do dono. |
| Trilha de 10 ou 12 níveis | A decisão é 8 recompensas de 300 XP. |
| Teto de 1.000 XP/dia | A decisão é 500 XP/dia a partir de 2027-Q1. |
| Aplicar a trilha nova em 2026-Q4 | Reescreveria temporada em andamento e resgates existentes. |
| Deixar os números em constantes | Impede regra por temporada e exige deploy para mudar. |
| Vender XP ou multiplicar por passe | XP é igual para todos e não é comprado. |

---

## 4. Consequências

### 4.1 Produto

- A temporada fica mais curta e legível: 8 recompensas, 2.400 XP.
- O jogador com 2 partidas/semana fecha a trilha perto do fim da temporada.
- 2026-Q4 não muda para quem já está jogando.
- O passe de temporada e a assinatura continuam separados.

### 4.2 Backend e dados

- Nova tabela `season_rules`, uma linha por temporada.
- `seed_season_track` passa a ler a regra da temporada em vez de `MAX_LEVEL`.
- `DAILY_XP_CAP` deixa de ser constante global e passa a ser lido da regra.
- O fechamento de temporada semeia a trilha conforme a regra da temporada
  seguinte.
- Nenhuma migração de XP ou resgate históricos.

### 4.3 Operação

- Mudança de regra no meio da temporada não é permitida sem auditoria.
- Suporte precisa saber que 2026-Q4 é legado e 2027-Q1 é a trilha nova.
- O teto de 500 pode gerar `xp.capped` mais cedo em dias de muitas partidas.

### 4.4 O que não muda agora

- Nada desta ADR está implementado; 2026-Q4 continua com 30 níveis e 1.000.
- A assinatura do passe, a entrega mensal de tickets, o catálogo, as insígnias
  e o reembolso continuam como estão.
- O ledger `xp_events` e a idempotência continuam.
- O dia do teto continua `America/Sao_Paulo`.

---

## 5. Modelo de dados e migração (PLANNED)

**[C]** Ordem de implementação:

1. Criar `season_rules` com constraints e uma linha por temporada.
2. Semear 2026-Q4 com os valores legados (30/150/1.000) e 2027-Q1 com os
   novos (8/300/500).
3. Fazer `seed_season_track` ler `season_rules` e gerar 8 ou 30 níveis
   conforme a temporada.
4. Fazer `award_xp` ler `daily_xp_cap` da temporada, com fallback legado.
5. Ajustar o fechamento para semear a temporada seguinte com a regra dela.
6. Testar claim, teto, virada e idempotência.

**[C]** Não há backfill de XP. `season_progress` e `xp_events` da temporada
corrente ficam intactos. A trilha de 2026-Q4 não é substituída por 8 níveis.

**[C]** Índices/constraints mínimos: PK em `season_id`; checks de positividade;
`total_xp = reward_count * xp_per_reward`; `daily_xp_cap > 0`.

---

## 6. Conflitos e questões abertas

### 6.1 Conflitos com o código e com os números da decisão

| # | Conflito | Onde | Efeito |
|---|---|---|---|
| 1 | O código tem 30 níveis, 150 XP/nível e teto 1.000. | `season/service.py` (`XP_PER_LEVEL`, `MAX_LEVEL`, `DAILY_XP_CAP`) | A partir de 2027-Q1, a regra é 8 × 300 e 500; 2026-Q4 permanece legada. |
| 2 | `season_rules` não existe. | `season/models.py`, `season/service.py` | Q-47 precisa criar a tabela e migrar a leitura. |
| 3 | `seed_season_track` percorre `MAX_LEVEL` e usa `xp_for_level` linear. | `season/service.py` | Precisa ler a regra da temporada e gerar 8 ou 30 níveis. |
| 4 | O ritmo “~10 semanas com missões” não fecha com 3 missões de 40 XP. | `QUEUE_DETAILED.md` G.1, item 2 | 2 partidas + 3 missões = 320 XP/semana → ~7,5 semanas; ~10 semanas corresponde a 1 missão/semana (240 XP/semana). A decisão fixa os números, mas o texto de ritmo é inconsistente. |
| 5 | O XP de vitória (40) e o de quadra nova (50) existem e não foram revogados. | `results/service.py`, `bookings/service.py` | Alteram o ritmo (2 partidas + vitórias a 50% = 240 XP/semana → 10 semanas sem missões). Q-47 deve confirmar se continuam. |
| 6 | O XP de partida nasce da **conclusão da reserva**, não de `Match FINALIZED`. | `bookings/service.py` (`_award_season_progress`) | O lobby fechado (Q-50) cria `Match` casual sem reserva; não há hoje gancho de XP por `Match`. Precisa de um ponto único por partida para não duplicar nem perder XP. |
| 7 | A trilha de 8 não tem lista de itens nem distribuição free/XP/pass. | `season/service.py` (`TRACK_ITEMS`, 7 itens) | Q-47 não pode inventar as 8 recompensas; a lista depende do dono/catálogo. |
| 8 | `season_items.code` é único globalmente, não por temporada; `player_items` é único por `(user, item_code)`. | `DATA_MODEL.md`, `season/models.py` | Recompensa repetida por temporada pode colidir; a lacuna já é conhecida e afeta a trilha nova. |
| 9 | Tickets gratuitos e chaves de lobby estão amarrados a níveis da trilha de 30. | `season/service.py` (`FREE_TICKET_LEVELS`, `LOBBY_KEY_LEVELS`) | A trilha de 8 não define onde esses brindes ficam; decisão pendente. |
| 10 | O teto atual descarta o excesso; a decisão não fala em carry de XP. | `season/service.py` | Preservar o descarte; não criar saldo de XP sem decisão. |
| 11 | A fronteira de temporada é UTC e o dia do teto é local. | `season/service.py` | Não é conflito com a decisão, mas exige cuidado na virada; não mudar sem decisão. |
| 12 | O protótipo editorial desenha **20 recompensas** e “Passe de Elite”; a decisão é **8**. | `docs/product/PROTOTIPO_EDITORIAL_GAP_ANALYSIS.md`, `docs/_meta/OPEN_QUESTIONS.md` (E1/E2) | O protótipo fica desatualizado; o app deve ler a trilha do backend, não o número do protótipo. |
| 13 | `ELOS_E_INSIGNIAS.md` diz “nível de temporada (0–30)”. | `docs/product/ELOS_E_INSIGNIAS.md` §1 | Com a trilha de 8, o nível de temporada passa a 0–8 a partir de 2027-Q1. O documento de nomes foi mantido intacto; a faixa precisa de revisão própria. |
| 14 | O conceito de produto ainda descreve a trilha de 30 níveis. | `docs/JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md` §16.8 | A trilha de 8 a partir de 2027-Q1 prevalece; o conceito precisa de revisão editorial. |

### 6.2 Pontos abertos

| # | Questão | Estado |
|---|---|---|
| 1 | Lista das 8 recompensas e itens de cada nível. | **PROPOSED** |
| 2 | Distribuição free/XP/pass na trilha de 8. | **PROPOSED** |
| 3 | Se o XP de vitória (40) e o de quadra nova (50) continuam. | **PROPOSED** |
| 4 | Se partida de lobby fechado/casual gera os 100 XP de partida. | **PROPOSED** |
| 5 | Se tickets gratuitos, chaves de lobby e insígnia continuam na trilha de 8 e em quais níveis. | **PROPOSED** |
| 6 | Se o teto de 500 vale também para XP de missão e bônus ou só para partida. | **PROPOSED** — a leitura desta ADR é “todas as fontes”; confirmar. |
| 7 | Se `season_rules` pode ser ajustada no meio da temporada e com qual auditoria. | **PROPOSED** — a leitura desta ADR é snapshot imutável, com ajuste auditado excepcional. |
| 8 | Se o ritmo oficial é 3 missões/semana (7,5 semanas) ou 1 missão/semana (10 semanas). | **PROPOSED** — os números de XP estão fechados; a taxa de conclusão não. |

---

## 7. Critérios de aceite (para quando implementar)

1. `season_rules` existe, uma linha por temporada, com os valores de 2026-Q4
   (30/150/1.000) e 2027-Q1 (8/300/500).
2. 2027-Q1 tem 8 níveis, `xp_required` 300..2.400; 2026-Q4 continua com 30.
3. 2.400 XP fecha o nível 8; 2.399 não.
4. Partida vale 100 XP uma vez por partida/jogador; missão vale 40;
   três missões por semana.
5. Teto de 500/dia soma todas as fontes, corta o excesso e emite
   `xp.capped`; `admin` fica fora.
6. Reaplicar o mesmo fato não duplica XP; o ledger reconstrói a projeção.
7. O resgate é idempotente e não exige ordem; nível bloqueado por XP ou passe
   continua bloqueado.
8. 2026-Q4 não é migrada, recalculada nem reemitida.
9. O fechamento semeia a temporada seguinte com a regra dela.
10. O app lê 8 níveis em 2027-Q1 sem reconstruir a regra.
11. Nenhum XP é comprado, transferido ou creditado por fonte paga.
12. Testes cobrem teto, virada, claim, regra legada, regra nova e imutabilidade.

---

## 8. Relação com as ADRs

- **ADR 0043:** a temporada trimestral e a progressão continuam; esta ADR
  ajusta o tamanho da trilha e o teto a partir de 2027-Q1.
- **ADR 0045:** a leitura de progresso/divisão continua sem MMR bruto; o OP
  está na ADR 0092.
- **ADR 0049/0079:** a assinatura, a entrega mensal de tickets, o catálogo e o
  reembolso do passe não mudam.
- **ADR 0092:** o reset trimestral de OP/MMR acontece junto com a virada da
  temporada; o XP zera por temporada.
- **ADR 0084:** a honra pós-partida não concede XP nem recompensa de trilha.

---

## 9. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe hoje:

- tabela `season_rules`;
- trilha de 8 níveis ou 300 XP por recompensa;
- teto de 500 XP/dia;
- leitura de regra por temporada no código;
- semeadura de trilha orientada por regra;
- tratamento de 2027-Q1;
- lista de itens da trilha nova.

A temporada 2026-Q4, a trilha de 30 níveis, o teto de 1.000, o XP atual, o
passe e o catálogo continuam exatamente como hoje até a implementação.

---

## 10. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| Duração da temporada? | **Trimestral (13 semanas)**, trimestre de calendário. |
| Onde ficam os números? | Em **`season_rules`**, por temporada. |
| Quantas recompensas? | **8**, de **300 XP** cada, total **2.400 XP**. |
| XP por partida? | **100**. |
| Missões? | **3 por semana**, **40 XP** cada. |
| Teto diário? | **500 XP**, todas as fontes, dia `America/Sao_Paulo`. |
| Ritmo com 2 partidas/semana? | **~12 semanas** sem missões; **~10** com 1 missão/semana; **~7,5** com as 3 missões. |
| 2026-Q4? | Mantém **30 níveis** e teto **1.000**; não migra. |
| Quando vale a trilha de 8? | A partir de **2027-Q1**. |
| XP é comprado? | **Não**. |
