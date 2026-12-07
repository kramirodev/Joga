# ADR 0086 — Faixas de Trust no matchmaking

- **Status:** Aprovada como decisão de produto em 2026-12-07. **Implementação
  PLANNED:** o backend e o app ainda não aplicam faixas de Trust no
  matchmaking; nada desta ADR está implementado.
- **Data:** 2026-12-07
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0086**. Conferência em `docs/ADR/`:
  o maior número é 0085 e **0086 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0041 (Trust Factor: eventos e restrição ranqueada), ADR
  0020 (fila casual e formação), ADR 0057 (fila multi-entrada), ADR 0067
  (preferência de quadra por item), ADR 0084 (honra pós-partida),
  `docs/PENDENCIAS.md` e `PLANS.md`.
- **Substitui, no que conflitar:** nada. Esta ADR **acrescenta** uma preferência
  de formação à fila casual; não altera o Trust Factor da ADR 0041, o MMR, a
  restrição ranqueada, a região, a quadra ou os lobbies fechados.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** O Trust Factor da ADR 0041 é uma nota interna de **0 a 100**, começa em
100 e é alimentada por eventos negativos (`no_show`,
`cancel_after_confirmation`, `cancel_before_payment`) e pela recuperação por
partidas concluídas. Hoje ela restringe a fila ranqueada, mas **não participa
da formação da partida casual**.

**[F]** A formação da fila casual usa formato, modo, região, janela de
disponibilidade, conflito de horário, preferência de quadra (ADRs 0020, 0057 e
0067) e a política de balanceamento casual existente. O **Trust não entra**
nessa escolha.

### 1.2 O problema: atrito de confiança sem sinal no pareamento

**[D]** No-show e cancelamento após confirmação geram atrito para quem foi
prejudicado. Hoje o Trust Factor só age depois, restringindo a fila ranqueada;
a partida casual não tem nenhum cuidado para aproximar quem costuma comparecer
de quem também comparece.

**[D]** O dono decidiu introduzir uma **faixa de Trust silenciosa e suave** no
matchmaking casual: jogadores de trust baixo **tendem** a ser agrupados com
outros de trust baixo; alto com alto. O objetivo é reduzir atrito sem criar
rótulo, gueto permanente ou bloqueio.

---

## 2. Decisão

### 2.1 Soft trust banding, silencioso

**[D]**

- O matchmaking casual passa a usar a faixa de Trust como **preferência de
  ordenação** dos candidatos compatíveis.
- **Não bloqueia ninguém**: não existe “banimento por trust”, exclusão
  definitiva ou impedimento de entrar na fila.
- **Não rotula publicamente**: não há badge, score, “pool” visível, tela de
  faixa ou explicação de por que a partida demorou.
- **Não altera MMR nem ranking**, e não restringe a entrada nem a permanência
  na fila casual.
- **Não cria sinal novo**: lê o Trust Score consolidado da ADR 0041. Nunca usa
  IP, device, localização, histórico de navegação ou qualquer dado fora do
  Trust Factor.
- A telemetria de faixa, espera e resultado é **interna**.

### 2.2 Faixas iniciais (PROPOSED)

**[PROPOSED]** Os cortes abaixo são iniciais e calibráveis:

| Faixa | Trust Score |
|---|---:|
| **Alta** | **≥ 80** |
| **Média** | **50–79** |
| **Baixa** | **< 50** |

- A faixa é calculada no **ciclo do matchmaking**, sobre o score atual, não
  congelada na entrada da fila.
- Score exatamente 80 é alto; exatamente 50 é médio.
- Os cortes **80/50** são **PROPOSED** (§9).

### 2.3 Algoritmo: preferida → adjacente → aberta

**[D]** Para cada grupo de candidatos já compatíveis por formato, modo,
região, janela, conflito e quadra:

1. **Âncora:** a entrada mais antiga do grupo define a referência de espera.
2. **Alcance inicial:** enquanto a espera da âncora for menor que `N`, o
   alcance é **somente a própria faixa**.
3. **Alargamento adjacente:** a partir de `N`, o alcance passa a incluir a
   **faixa adjacente** — alta↔média e média↔baixa. Alta e baixa **não** são
   adjacentes.
4. **Abertura total:** após um segundo limiar `M` (maior que `N`), o alcance é
   **qualquer faixa**. Ninguém fica preso para sempre.
5. **Preferência, não bloqueio:** dentro do alcance, a política ordena
   candidatos por distância de faixa (mesma faixa primeiro, adjacente depois) e
   mantém os critérios existentes de desempate (rating casual, tempo de espera,
   criação). Fora do alcance, o candidato **não é pareado naquele ciclo**, mas
   continua na fila e pode formar outro grupo.
6. **Compatibilidade mútua:** o pareamento só acontece se os dois lados
   aceitarem a faixa um do outro no estágio de espera em que estão. Assim uma
   entrada recém-chegada não é puxada para uma faixa que ela ainda não aceita.
7. **Sem bloqueio definitivo:** como o alcance abre com a espera e termina em
   “qualquer faixa”, a preferência não impede a partida de acontecer.

**[D]** `N` e `M` são **PROPOSED** (§9). O exemplo usa `N = 3` apenas para
ilustrar; não é um valor fechado.

#### Exemplo

Quatro jogadores compatíveis por formato, região e quadra, todos com espera
semelhante, em um grupo que precisa de 4 vagas:

| Jogador | Trust | Faixa |
|---|---:|---|
| A | 88 | Alta |
| B | 82 | Alta |
| C | 65 | Média |
| D | 40 | Baixa |

- **Antes de `N`:** A e B são preferidos entre si; C só entra em grupo de média
  e D só em grupo de baixa.
- **A partir de `N`:** alta aceita média e média aceita alta; baixa aceita
  média e média aceita baixa. A e C podem dividir grupo, assim como C e D; A+D
  ainda não, porque alta e baixa não são adjacentes.
- **Após `M`:** qualquer faixa é aceita; A+D também pode dividir grupo. A
  partida não fica presa esperando uma faixa específica.

O exemplo não promete que A vai esperar; se houver candidatos compatíveis
dentro do alcance, o grupo forma antes.

### 2.4 Interação com a fila, região e quadra

**[D]**

- **Fila multi-entrada (ADR 0057):** cada entrada tem sua própria faixa e seu
  próprio tempo de espera. O sorteio de grupos e a regra de uma única partida
  por ciclo continuam valendo; o banding não duplica entrada nem cancela as
  demais.
- **Região, distância, formato, disponibilidade, conflito de horário e
  preferência de quadra (ADRs 0020/0067):** são critérios **duros** e vêm
  antes. O banding **nunca** relaxa região, quadra, formato ou conflito para
  “fechar” um grupo.
- **Ranqueada:** mantém a restrição atual da ADR 0041. Nesta decisão, a fila
  ranqueada **pode ignorar o banding**; o MMR continua sendo o critério
  competitivo.
- **Lobby fechado:** **não aplica banding**, inclusive no preenchimento
  automático `AUTO` da fase 2B3. O dono convida e abre o lobby; a confiança não
  filtra quem entra.
- **Fila casual:** é o único lugar onde o banding atua.

### 2.5 Sem rótulo e sem pool visível

**[D]** Não há mudança de UI. O jogador não vê a própria faixa, a faixa dos
outros, o “pool” em que está, nem o motivo de uma espera maior. A única
telemetria é interna, para operação e calibração.

---

## 3. Alternativas consideradas

### 3.1 Bloqueio duro por faixa

**Descartada.** Impedir o pareamento entre faixas diferentes criaria gueto
permanente, aumentaria a espera e transformaria uma preferência em punição.

### 3.2 Expor a faixa ou o “pool” no app

**Descartada.** Rotula o jogador, estimula estigma e não ajuda a partida a
acontecer.

### 3.3 Usar IP, device ou localização como sinal de confiança

**Descartada.** Não é Trust Factor, não é objetivo e abre risco de privacidade
e falso positivo.

### 3.4 Aplicar banding em lobby fechado

**Descartada.** O lobby fechado é do dono e dos convidados; filtrar por trust
contraria a decisão de que o dono escolhe quem entra.

---

## 4. Consequências

### 4.1 Produto

- A fila casual passa a ter uma preferência silenciosa de convivência.
- Não há tela, badge ou comunicação de faixa.
- A espera pode aumentar para faixas extremas antes do alargamento; o
  alargamento evita espera infinita.
- O MMR e o ranking continuam intocados.

### 4.2 Backend

- O `TrustService` passa a expor a faixa calculada a partir do score.
- A política do matchmaking usa a faixa na ordenação dos candidatos, com
  versão do algoritmo registrada.
- Nenhum campo novo é exposto ao app.
- Telemetria interna registra faixa, estágio de alargamento e resultado da
  formação.

### 4.3 App

- Nenhuma mudança visível. O app continua mostrando a fila e o tempo como hoje,
  sem faixa, rótulo ou “pool”.

---

## 5. Backend (PLANNED)

### 5.1 TrustService

**[D]** O `TrustService` da ADR 0041 passa a expor:

- `trust_band(score)` — função pura com os cortes vigentes;
- `band_for_user(user_id, now)` — lê o score atual no ciclo;
- versão da régua (`trust_band_v1`) e os parâmetros `N`/`M`.

A faixa **não** é persistida como rótulo público nem enviada ao app. Se for
gravada para telemetria, é snapshot interno do ciclo, não um campo de perfil.

### 5.2 Política do matchmaking

**[D]** A política da fila casual:

1. aplica primeiro os critérios duros existentes;
2. calcula a faixa de cada candidato no ciclo;
3. ordena por alcance da âncora (própria → adjacente → aberta), com
   compatibilidade mútua;
4. mantém os desempates existentes;
5. registra a versão `trust_band_v1` e o estágio de alargamento usado na
   execução do matchmaking.

A fila ranqueada e o preenchimento de lobby fechado **não** chamam essa
ordenação. Nenhum endpoint novo é público.

### 5.3 Configuração e versionamento

**[D]** Os cortes 80/50 e os tempos `N`/`M` ficam em configuração versionada,
não espalhados pelo código. Mudança de corte ou de tempo cria uma nova versão
da régua e é registrada para auditoria; não reescreve formações passadas.

---

## 6. Métricas

**[D]** Medir, por faixa e por versão da régua:

| Métrica | Leitura |
|---|---|
| Tempo de match (p50/p95) por faixa | Se a espera ficou aceitável. |
| Taxa de formação por faixa | Se alguma faixa ficou presa. |
| No-show por faixa | Efeito no atrito. |
| Cancelamento após confirmação por faixa | Efeito no atrito. |
| Churn/abandono da fila por faixa | Custo de uma espera maior. |
| Estágio de alargamento usado | Se `N`/`M` estão calibrados. |
| Mistura de faixas por lobby | Se houve segregação excessiva. |
| Reclamações e suporte | Efeito percebido, mesmo sem rótulo. |

---

## 7. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| **Segregação ou gueto permanente** | Banding é preferência, não bloqueio; o alcance abre com a espera e termina em qualquer faixa. Monitorar mistura e espera por faixa. |
| **Espera maior para trust baixo** | Alargamento por tempo e abertura total após `M`; acompanhar p95 e abandonos. |
| **Feedback loop** | Quem joga conclui partidas e recupera Trust; a banda não congela o score nem impede a partida para sempre. |
| **Estigma ou vazamento** | Nenhum rótulo, pool ou faixa no app; telemetria restrita à operação. |
| **Interação com região/quadra escassas** | Critérios duros vêm antes; se não há candidato compatível, vale a espera/expiração atual, não um relaxamento de região ou quadra. |
| **Gaming do score** | O banding não cria evento novo; usa apenas o Trust Factor existente e não aceita sinal de IP/device. |
| **Inconsistência com ranqueada/lobby fechado** | Ranqueada mantém a ADR 0041 e pode ignorar; lobby fechado não aplica banding. |
| **Mudança de corte sem controle** | Régua versionada e auditada; formação passada não é reescrita. |

---

## 8. Relação com as ADRs

**[D]**

- **ADR 0041:** o Trust Factor continua interno, com os mesmos eventos,
  recuperação, teto e restrição ranqueada. Esta ADR só lê o score para ordenar
  a fila casual.
- **ADR 0020/0057/0067:** formato, modo, região, janela, conflito, quadra e
  multi-entrada continuam como critérios duros; o banding é uma preferência
  posterior.
- **ADR 0084:** a honra é um evento positivo do mesmo Trust Factor, mas **não
  é critério de banda nesta decisão**; eventual uso fica **PROPOSED** (§9).
- **ADR 0081/2B3:** lobby fechado, inclusive `AUTO`, não aplica banding.

---

## 9. Questões abertas (PROPOSED)

**[PROPOSED]** Nada abaixo está decidido; não implementar como se estivesse.

| # | Questão | Estado |
|---|---|---|
| 1 | Confirmar os cortes de faixa em **80** e **50**. | **PROPOSED** |
| 2 | Definir os minutos de alargamento (`N`) e de abertura total (`M`); o exemplo usa `N = 3` apenas para ilustrar. | **PROPOSED** |
| 3 | Se a honra da ADR 0084 deve pesar no score usado pela banda ou ficar fora dela. | **PROPOSED** |

---

## 10. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- cálculo de faixa no `TrustService` para o matchmaking;
- uso de faixa na política da fila casual;
- alargamento por tempo, compatibilidade mútua ou versão `trust_band_v1`;
- telemetria interna de faixa e estágio de alargamento;
- qualquer indicação de faixa no app.

A fila casual continua formando partidas exatamente como hoje até a
implementação.

---

## 11. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| O que muda no matchmaking? | Uma preferência silenciosa de faixa de Trust na fila casual. |
| Bloqueia alguém? | **Não**; alarga com a espera e abre para qualquer faixa. |
| Quais faixas? | Alta ≥ 80, média 50–79, baixa < 50 (PROPOSED). |
| Quanto espera para alargar? | `N` para adjacente e `M` para qualquer faixa (PROPOSED). |
| Muda MMR/ranking? | **Não.** |
| Restringe casual? | **Não.** |
| Ranqueada usa? | Pode ignorar; a restrição da ADR 0041 continua. |
| Lobby fechado usa? | **Não**, inclusive `AUTO`. |
| Usa IP/device? | **Não**; só o Trust Factor. |
| Aparece no app? | **Não**; sem rótulo, badge ou pool visível. |
| Está implementado? | **Não. PLANNED.** |
