# ADR 0082 — Chaves de lobby e criação gratuita de lobby fechado

- **Status:** Aprovada como decisão de produto em 2026-12-07. **Implementação
  PLANNED:** o backend e o app ainda não têm chaves de lobby; nada desta ADR
  está implementado. Até a implementação, a criação continua como na ADR 0081.
- **Data:** 2026-12-07
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0082**. Conferência em `docs/ADR/`:
  o maior número é 0081 e **0082 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0081 (fim da reserva avulsa e lobby fechado), ADR 0079
  (catálogo mensal e passe de temporada), ADR 0043 (passe e lobby privado),
  ADR 0056 (enquete de quadra em lobby), ADR 0057 (fila multi-entrada), ADR
  0039 (cancelamento, substituição e ausência), ADR 0049 (tickets e tabela
  2D), `docs/PENDENCIAS.md` e `PLANS.md`.
- **Substitui, no que conflitar:** o **gate de criação por passe** da ADR 0081
  §2.2 e o benefício “criar lobby” da ADR 0079/0043. O restante da ADR 0081
  permanece válido — quadra, split, fila casual e regra da ADR 0056 —, e as
  regras de saque e de quadra privada continuam como estão.
- **Nota (2026-12-08):** a decisão de produto de 08/12/2026 **manteve** a
  qualificação da §2.5 (conta nova + primeira partida real) e **removeu** a
  exigência de telefone/SMS, que nunca foi implementável de graça. A quantidade
  (+1 chave para cada lado), a janela e os limites ficam no contrato
  `docs/product/INDICACAO_POR_CODIGO.md`. O restante desta ADR permanece.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** A ADR 0081 fixou que criar lobby fechado exige o **passe de temporada**
como entitlement `private_lobby` (§2.2), regra herdada do “lobby privado” da
ADR 0043 §8 e mantida como benefício do passe na ADR 0079. O backend da fase 1
aplica essa exigência na criação, e o app passou a consumir a criação de lobby
no PR #140.

**[F]** Com a fase 2B3, o lobby fechado pode ser aberto à **fila casual**
(`queue_join_mode = AUTO` ou `APPROVAL`). É a fila que distribui o lobby para
quem não faz parte do grupo original.

### 1.2 O problema: o paywall está no lugar errado

**[D]** No beta, o produto ainda não cobra dinheiro real pela criação de lobby.
Criar um lobby para o **próprio grupo** tem custo marginal quase zero para a
plataforma; o recurso escasso não é a criação, é a **distribuição**: colocar
esse lobby na fila casual para que outras pessoas o encontrem e preencham as
vagas.

**[D]** Colocar a criação atrás do passe reduz adoção justamente no gesto que
alimenta o social: o grupo cria, chama os amigos, abre à fila e traz gente nova.
O paywall cobra pelo que é barato e desestimula o que gera rede.

**[D]** A premissa da ADR 0081 §3.2 — de que criação gratuita canibalizaria o
passe — não se sustenta quando o valor escasso passa a ser a **distribuição na
fila**. O passe continua vendendo conveniência e recompensas; a chave de lobby
protege a distribuição sem bloquear a organização do grupo.

---

## 2. Decisão

### 2.1 Criar para o próprio grupo é grátis

**[D]** Criar lobby fechado para **grupo fechado** é gratuito:

- o lobby nasce com `queue_join_mode = CLOSED` — só convidados, fora da fila
  casual;
- a partida é **sempre casual** e não entra em ranqueada;
- em **quadra pública** não há consumo de ingressos na criação;
- em **quadra privada**, a criação continua exigindo o **saldo mínimo de
  ingressos** da ADR 0081 §2.4, verificado e **não consumido**. Isso é a regra
  da quadra, não um preço do lobby: a criação é grátis, a quadra privada não.

**[D]** Não há cobrança em dinheiro, ingresso ou chave para criar um lobby
`CLOSED`. O limite de um lobby ativo por pessoa (§2.3) vale também para o
lobby grátis.

### 2.2 Chave de Lobby: o que ela libera

**[D]** A **Chave de Lobby** é necessária para **abrir o lobby à fila casual**
(`AUTO` ou `APPROVAL`) e para funcionalidades de **distribuição**.

- Criar um lobby já em `AUTO` ou `APPROVAL` reserva uma chave na criação.
- Abrir à fila um lobby que nasceu `CLOSED` também reserva uma chave, na ação
  “Abrir à fila”.
- Um lobby `CLOSED` que nunca é aberto à fila **não usa chave**.
- Um **segundo lobby simultâneo**, se vier a ser aprovado, exige rever o limite
  da §2.3 e é funcionalidade de distribuição dependente de chave; a permissão em
  si é **PROPOSED** (§9), não uma regra desta ADR.

### 2.3 Um lobby ativo por pessoa

**[D]** Cada pessoa pode ter **um lobby ativo por vez como dona**, com ou sem
chave, para impedir *squatting* de horários e de vagas. Criar outro exige
**concluir ou cancelar** o atual.

“Ativo” significa ainda não concluído nem cancelado. A correspondência exata
entre esse conceito e os estados do lobby (`OPEN`, `FULL`, `COURT_PENDING`,
`CONFIRMED`, `CANCELLED`) fica para a implementação; a regra de produto é uma
criação ativa por pessoa.

### 2.4 Ciclo de vida da chave

**[D]**

- **Reservada na criação** do lobby em modo chave (ou ao abrir um `CLOSED` à
  fila): a chave sai de `AVAILABLE` para `HELD` e fica vinculada ao lobby.
- **Consumida quando a partida é confirmada/acontece:** a chave passa a
  `CONSUMED`. O evento exato de consumo é o mesmo que confirma a partida no
  fluxo da ADR 0081.
- **Devolvida se o lobby for cancelado antes** do consumo: a chave volta para
  `AVAILABLE`. Cancelar e recriar **não gera chave nova**; a devolução apenas
  libera a mesma chave.
- **Expira no fim da temporada:** chave não usada vira `EXPIRED` e não é
  transportada para a temporada seguinte.
- **Não é transferível nem comprável no beta.** Não existe venda, troca ou
  transferência de chave entre contas.

### 2.5 Fontes de chave

**[D]** As fontes de chave são:

- **trilha do passe** — a chave é um nó de recompensa da temporada;
- **indicação** — indicar uma conta que se qualifica rende chave.

**[D]** A **missão diária não é fonte direta** de chave: ela já alimenta o
passe, e conceder chave por missão criaria dupla contagem e farm.

**[D]** A indicação só **qualifica** com **conta nova + primeira partida real
jogada**. Conta criada e nunca jogada, ou partida cancelada, não qualifica. Os
demais parâmetros — janela, quantidade e limite — são **PROPOSED** (§9).

> **Nota (2026-12-08):** o telefone/SMS foi removido da indicação; a qualificação
> continua sendo **conta nova + primeira partida real**. Quantidade (+1 para cada
> lado), janela e limites estão em `docs/product/INDICACAO_POR_CODIGO.md`. Esta
> seção não é reescrita.

### 2.6 Antiabuso

**[D]**

- **1 lobby ativo por pessoa** (§2.3), com ou sem chave.
- **Mínimo de participantes para consumir** a chave: lobby vazio ou abandonado
  não pode queimar a chave como se tivesse acontecido. O número é **PROPOSED**
  (§9).
- **Cooldown entre criações**, para desencorajar criar e cancelar em sequência.
  A duração é **PROPOSED** (§9).
- **Sem farm por cancelamento:** a devolução libera a mesma chave, não concede
  outra; o histórico de cancelamentos entra no cooldown e na revisão.
- **Revisão de indicações suspeitas:** qualificação por primeira partida real,
  limite por conta e revisão manual de padrões anômalos.

---

## 3. UX

O dono está desenhando a referência visual; os estados abaixo são o contrato de
conteúdo, não o layout final. **PLANNED.**

### 3.1 Criar lobby

**[D]** A tela de criação mostra **três cards**:

| Opção | Modo | Custo |
|---|---|---:|
| **Só convidados** | `CLOSED` | **GRÁTIS** |
| **Entrar direto** | `AUTO` | **1 CHAVE** |
| **Aprovar pedidos** | `APPROVAL` | **1 CHAVE** |

A tela também exibe:

- **saldo de chaves** e **como ganhar**;
- **aviso de reserva/consumo**: a chave é reservada agora, consumida quando a
  partida confirmar e devolvida se o lobby for cancelado antes;
- CTA **“Criar lobby”** para `CLOSED` e **“Criar lobby · usar 1 chave”** para
  `AUTO`/`APPROVAL`;
- **bloqueio com aviso** quando falta chave, explicando como ganhar e mantendo
  a opção `CLOSED` disponível;
- **banner de lobby ativo** quando a pessoa já tem um lobby em andamento, com
  caminho para concluir ou cancelar antes de criar outro.

### 3.2 Carteira

**[D]** A carteira ganha o card **“Chaves de Lobby”** com saldo, validade,
extrato (concedida, reservada, consumida, devolvida, expirada) e como ganhar.
Chave não é dinheiro e não aparece como saldo financeiro.

### 3.3 Passe

**[D]** A trilha do passe mostra a chave como **nó de recompensa** e um resumo
**“chaves nesta temporada”** (ganhas, usadas e disponíveis).

### 3.4 Indicação

**[D]** A tela de indicação mostra o **status do convidado** (pendente,
qualificado, não qualificado) e a **recompensa** em chave quando qualificar.

### 3.5 Detalhe do lobby do dono

**[D]** O detalhe do lobby do dono mostra:

- chip **“Chave reservada”** ou **“Chave consumida”**;
- ação **“Abrir à fila (1 chave)”** quando o lobby está `CLOSED` e ainda pode
  ser aberto;
- **devolução ao cancelar**, com o aviso de que a chave volta a `AVAILABLE` se
  o cancelamento ocorrer antes do consumo.

### 3.6 Estados obrigatórios

**[D]** As telas precisam cobrir: **sem chave**, **com chave**, **reservada**,
**consumida**, **devolvida**, **chave expirada**, **1 lobby ativo**, **passe
inativo**, **erro de rede** e **claro/escuro**.

---

## 4. Backend (PLANNED)

**[D]** O esboço abaixo é a direção técnica; nada está implementado.

### 4.1 Modelo

Tabela **`lobby_keys`**:

| Campo | Uso |
|---|---|
| `id` | Identificador da chave. |
| `user_id` | Dono da chave. |
| `season_id` | Temporada que concede e limita a validade. |
| `source` | `pass`, `referral` ou `admin` (concessão operacional). |
| `status` | `AVAILABLE`, `HELD`, `CONSUMED`, `EXPIRED`. |
| `held_lobby_id` | Lobby que reserva a chave, quando `HELD`. |
| `granted_at` | Data da concessão. |
| `consumed_at` | Data do consumo. |
| `expires_at` | Fim da temporada, para expiração. |

**[D]** Eventos **append-only** para auditoria: `key.granted`, `key.held`,
`key.consumed`, `key.released` e `key.expired`. O extrato da carteira lê esses
eventos; o status da tabela é o estado corrente.

### 4.2 Endpoints e transação

- `GET /me/lobby-keys` — saldo, validade e extrato do usuário autenticado.
- Criação de lobby em `AUTO`/`APPROVAL`, e abertura de um `CLOSED` à fila,
  fazem a **reserva transacional** da chave: criação e `key.held` acontecem na
  mesma transação, com lock na chave e idempotência por requisição.
- Cancelamento antes do consumo grava `key.released` e devolve a chave a
  `AVAILABLE`.
- Confirmação da partida grava `key.consumed`.
- **Sem endpoint de compra, venda ou transferência** de chave no beta.

**[D]** Até a implementação, o gate atual de `private_lobby` continua valendo;
a troca do gate por chave é parte deste trabalho, não um efeito colateral.

---

## 5. Relação com as ADRs

**[D]**

- **Substitui** o gate de criação da **ADR 0081 §2.2** e o benefício “criar
  lobby” da **ADR 0079/0043**. A criação `CLOSED` deixa de exigir passe; abrir
  à fila passa a exigir chave.
- **Mantém** o restante da ADR 0081 (quadra, split, fila casual e regra da ADR
  0056); as regras de saque e de quadra privada continuam como estão. A
  exigência de saldo mínimo de ingressos para quadra privada **não muda**.
- **Mantém** a ADR 0056 como regra de escolha da quadra e a ADR 0057 para a
  fila multi-entrada.
- **Não altera** a ADR 0039 (cancelamento, substituição e ausência): a
  devolução da chave é um efeito do cancelamento, não uma nova política de
  reserva.

---

## 6. Métricas

**[D]** Medir, no mínimo:

| Métrica | Leitura |
|---|---|
| Criação de lobby | Volume total e por modo (`CLOSED`/`AUTO`/`APPROVAL`). |
| % aberto à fila | Proporção de lobbies criados que usam chave. |
| Taxa de preenchimento | Vagas ocupadas sobre vagas ofertadas, por modo. |
| Chaves ganhas/usadas/devolvidas/expiradas | Saúde do estoque e do ciclo de vida. |
| Cancelamentos | Cancelamento antes e depois do consumo da chave. |
| Conversão do passe | Se a chave da trilha puxa assinatura, sem canibalizar. |
| Indicações qualificadas | Convites que viram primeira partida real. |

---

## 7. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| **Canibalizar o passe** | A chave é conveniência de distribuição, não a criação; o passe mantém trilha, recompensas e demais benefícios. Medir conversão do passe (§6). |
| **Farm de chave** | 1 lobby ativo, mínimo de participantes para consumir, cooldown entre criações, devolução sem chave nova e revisão de padrões. |
| **Indicação fraudulenta** | Qualificação por conta nova + primeira partida real, limite por conta e revisão de indicações suspeitas. |
| **Chave expirada** | Validade visível na carteira, no passe e na criação; aviso antes do fim da temporada e estado de erro claro. |
| **Lobby grátis virar bagunça** | Limite de um lobby ativo, regras de conduta e moderação existentes; abrir à fila continua exigindo chave. |

---

## 8. Consequências

### 8.1 Produto

- Criar para o grupo deixa de ser benefício do passe; o passe passa a vender
  conveniência e distribuição, não o direito básico de organizar.
- A chave vira unidade de distribuição, com saldo, validade e extrato.
- A criação, a carteira, o passe, a indicação e o detalhe do lobby precisam
  dos estados da §3.

### 8.2 Backend

- Nova tabela e eventos, endpoints e reserva transacional (§4).
- Remoção do gate `private_lobby` na criação `CLOSED`, mantendo a verificação
  de saldo da quadra privada.
- Migração aditiva e reversível; a concessão inicial e o vínculo com a
  temporada precisam de definição na implementação.

### 8.3 App e painel

- App: telas da §3 e estados da §3.6.
- Painel web: **fora do escopo desta rodada**; leitura de chaves para suporte
  fica para uma decisão posterior.

### 8.4 Documentação

- A ADR 0081 §2.2 recebe nota apontando para esta ADR; o restante não é
  reescrito.
- `docs/PENDENCIAS.md` registra chaves de lobby como **PLANNED**.

---

## 9. Questões abertas (PROPOSED)

**[PROPOSED]** Nenhum número abaixo está decidido; não implementar como se
estivesse.

| # | Questão | Estado |
|---|---|---|
| 1 | Quantidade de chaves por temporada na trilha do passe. | **PROPOSED** |
| 2 | Quantas chaves por indicação qualificada e qual o limite por conta. | **PROPOSED** |
| 3 | Mínimo de participantes para consumir a chave. | **PROPOSED** |
| 4 | Se um segundo lobby simultâneo será permitido e em que condições. | **PROPOSED** |
| 5 | Destino da chave se a partida for cancelada **depois** de consumida. | **PROPOSED** |

---

## 10. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- tabela `lobby_keys`, eventos ou `GET /me/lobby-keys`;
- reserva, consumo, devolução ou expiração de chave no backend;
- criação gratuita de lobby `CLOSED` — o gate `private_lobby` da ADR 0081
  continua valendo até a implementação;
- telas de criação com chave, carteira, nó no passe, indicação e chip no
  detalhe do lobby;
- integração da indicação com a primeira partida real.

Nada acima deve ser tratado como pronto por esta ADR.

---

## 11. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| Criar lobby fechado custa algo? | **Não** para `CLOSED`; quadra privada ainda exige saldo mínimo de ingressos, sem consumir. |
| O que exige chave? | Abrir o lobby à fila casual (`AUTO`/`APPROVAL`) e funcionalidades de distribuição. |
| Quantos lobbies ativos por pessoa? | **Um**, com ou sem chave. |
| Quando a chave é reservada? | Na criação em modo chave ou ao abrir um `CLOSED` à fila. |
| Quando é consumida? | Quando a partida é confirmada/acontece. |
| E se cancelar antes? | A chave volta a `AVAILABLE`; não gera chave nova. |
| Validade? | Expira no fim da temporada. |
| Pode comprar ou transferir? | **Não** no beta. |
| De onde vem? | Trilha do passe e indicação qualificada; missão diária não é fonte direta. |
| A quadra privada mudou? | **Não**: continua na ADR 0081, com saldo mínimo de ingressos. |
| Está implementado? | **Não. PLANNED** para backend e app. |
