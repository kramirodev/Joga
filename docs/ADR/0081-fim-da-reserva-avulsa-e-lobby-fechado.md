# ADR 0081 — Fim da reserva avulsa e lobby fechado

- **Status:** Aprovado em 2026-11-29 como decisão de produto. **Fase 1
  implementada e mergeada no backend** (branch `feat/closed-lobby`, PR #126):
  criar, entrar, buscar, sair e cancelar, gate do passe (`private_lobby`), saldo
  mínimo verificado sem consumir e quadra privada exigindo saldo na criação
  (§10). **Fase 2 entregue por partes e mergeada no `main`:** enquete de quadra
  da ADR 0056 (PR #129), escolha e reserva da quadra (PR #132) e rateio em
  tickets com kick (PR #133). A **fase 2B3** (lobby fechado aberto à fila
  casual, §2.11) está **nesta branch/PR**; a correção do consumo de tickets da
  2B2 continua **pendente** (§6, §10.2). O app mobile passou a consumir parte
  das rotas no **PR #140**: lista, criação, detalhe, entrada direta (`AUTO`),
  pedidos/aprovação/recusa (`APPROVAL`), card na fila casual e troca do modo
  pelo dono. Ainda faltam no app enquete, pagamento/rateio, kick e compra de
  pacote; o painel web não consome nada de lobby. A reserva avulsa deixa de ser
  produto; o que existe hoje precisa ser removido ou desativado (§4).
- **Data:** 2026-11-29
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0081**. Conferência em `docs/ADR/` na
  base `origin/main` `ecdfdad`: o maior número é 0079 (catálogo mensal e passe);
  **0080 estava livre** e permanece lacuna; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0056 (enquete de quadra em lobby), ADR 0055 (quadra pública
  gratuita), ADR 0043 (passe e lobby privado), ADR 0079 (passe separado e lobby
  privado como benefício), ADR 0042/0049 (ingresso, ticket, tabela 2D e
  intermediação), ADR 0039 (cancelamento, substituição e ausência), ADR 0057
  (fila multi-entrada), `docs/JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md` §8,
  `docs/JOGA_DOCUMENTACAO_TECNICA.md` (Fase 13C e contrato de reservas) e
  `PLANS.md`.
- **Substitui, no que conflitar:** o conceito do produto e as **ADRs 0038 e
  0055** naquilo em que tratam a reserva de quadra como serviço central ou
  avulso. A **ADR 0056 permanece válida** como regra de escolha da quadra e passa
  a ser implementada no lobby fechado (§2.5), não no lobby aberto do
  matchmaking.

---

## 1. Contexto

### 1.1 O que a documentação e o produto têm hoje

O produto foi desenhado em torno da **reserva avulsa**: o jogador descobre uma
quadra, escolhe horário e paga a vaga — por Pix no protótipo ou em crédito,
exibido como tickets — e a reserva coletiva da quadra é tratada como o serviço
contratado, com cancelamento, substituição, ausência e repasse ao fornecedor.
**[F]** É o que dizem a ADR 0038 (“o serviço contratado é a reserva coletiva da
quadra”), a ADR 0055 (quadra pública reservável e gratuita no mesmo fluxo), a
seção 8 do documento conceitual e o contrato `docs/CONTRATO_RESERVAS_APP.md`;
a vitrine autenticada de quadras é `/api/v1/discovery/bookable-venues` e a
criação de reserva passa por `/api/v1/bookings`. **[F]**

### 1.2 O problema: o modelo de quadra está atrasado e desconexo

O dono do produto avaliou que o modelo atual de quadra **não corresponde ao
produto**: ele gira em torno de **dinheiro real**, **não tem votação** de escolha
da quadra e **não usa tickets** como unidade de consumo. A reserva avulsa,
portanto, não é apenas uma tela a mais: é um fluxo de compra paralelo ao
ingresso, com preço, pagamento e repasse próprios, que compete com o modelo de
ticket. **[D]**

### 1.3 A decisão do dono

Em 29/11/2026 o dono decidiu **remover por completo o sistema público de quadras
e a reserva avulsa**. Reserva de quadra só existe **dentro de lobby fechado**, e
esse lobby **pula o matchmaking**. Em paralelo, a aba **“Explorar”** da tela
inicial será **removida inteira**: ranking vai para o Perfil (que já o tem ou
passa a tê-lo), Ingressos continua no Jogar (já existe no topo) e Clãs permanece
no Social. Lobbies ficam **dentro da aba Social**, sem nova aba inferior. **[D]**

---

## 2. Decisão

### 2.1 A reserva avulsa deixa de existir

**[D]** Não existe mais descoberta pública de quadras nem reserva de quadra fora
de um lobby. O jogador não compra vaga de quadra diretamente, não escolhe
horário em vitrine e não paga reserva avulsa. Toda quadra privada é contratada
**pelo lobby**, com tickets, pela regra desta ADR e da ADR 0056.

### 2.2 Lobby fechado: quem cria

> **Nota de 2026-12-07 (ADR 0082):** a criação deixou de ser exclusiva do
> passe. Criar lobby para grupo fechado (`CLOSED`) passa a ser gratuito, e a
> **Chave de Lobby** é exigida para abrir o lobby à fila casual
> (`AUTO`/`APPROVAL`). O texto abaixo registra a decisão original de
> 29/11/2026; a implementação da ADR 0082 está **PLANNED**.

**[D]**

- Criar lobby fechado exige o **passe de temporada**, como entitlement
  `private_lobby`. É o “lobby privado” já previsto na ADR 0043 e mantido como
  benefício do passe na ADR 0079.
- **Free tier pode entrar** em lobby fechado, mas **não pode criar**.
- **Criar lobby não consome tickets.** O passe paga o direito de organizar; o
  consumo só ocorre na quadra (§2.6).
- **Criar lobby de quadra privada exige o saldo mínimo de tickets da §2.4**, sem
  consumir tickets: o criador também é jogador e precisa conseguir pagar a
  partida mais barata do formato. Quadra pública não exige saldo. A verificação
  na criação está **implementada no backend da fase 1** (§10).
- Lobby fechado **pula o matchmaking**: não forma partida por fila, não entra na
  distribuição de MMR nem depende de preenchimento automático de vagas.

### 2.3 Sem ranking: sempre casual

**[D]** Partida em lobby fechado é **sempre casual**. Não altera MMR, não
alimenta ranking e não entra em fila ranqueada. A partida **conta para as
missões diárias do passe**.

### 2.4 Entrada e criação: saldo mínimo de tickets, verificado e não consumido

**[D]** Para entrar em lobby cuja quadra é **privada** — e também para **criar**
esse lobby — o jogador precisa de **saldo mínimo de tickets** igual ao custo da
**partida mais barata possível no formato do lobby**, ou seja, a **menor faixa da
tabela 2D** aplicável ao formato. Exemplos citados na decisão:

| Formato | Menor faixa | Mínimo por vaga |
|---|---|---:|
| Futebol 5x5, econômica dia | menor faixa da tabela 2D para o formato | **5 tickets** |
| 6x6 | menor faixa da tabela 2D para o formato | **4 tickets** |
| 3x3 | menor faixa da tabela 2D para o formato | **8 tickets** |

- A verificação é feita **na entrada e na criação**, pelo servidor, sobre o saldo
  autoritativo de tickets; o cliente nunca envia “meu saldo” nem “posso pagar”.
- O criador é jogador como qualquer outro: criar exige o mínimo, mas **não
  consome** tickets.
- O saldo é **apenas verificado, não consumido** na entrada nem na criação. O
  consumo ocorre quando a quadra/horário é confirmado (§2.6).
- O servidor **não deve alocar matchmaking nem quadra** para quem não tem a
  condição mínima. A recusa é do servidor, com motivo estável, não apenas um
  botão desabilitado no app.
- A **mesma regra vale para qualquer partida em quadra particular**, inclusive
  quando a partida vem do matchmaking.
- O piso por formato é a **menor faixa vigente da tabela 2D** para aquele
  formato; os valores da tabela acima são os da tabela vigente e precisam ser
  reconferidos a cada nova versão de preço (§6).

### 2.5 A quadra é decidida pela ADR 0056

**[D]** A escolha da quadra segue a regra já aprovada na **ADR 0056**, agora
efetivamente implementada no lobby fechado:

- enquete por **categoria** (faixa de preço), não por quadra específica;
- **janela de 10 minutos**, controlada pelo servidor;
- **elegibilidade por tickets**: só vota quem consegue pagar a categoria;
- segunda decisão **“o sistema decide”** ou **“os usuários decidem”**, com a
  quadra concreta escolhida na etapa seguinte;
- a quadra pública gratuita (ADR 0055) entra como categoria de custo zero.

Esta ADR torna o lobby fechado o primeiro caso de uso efetivo da regra e não
altera o mérito da ADR 0056 (unidade, janela, quórum, empate). Se a enquete
também continua no lobby originado pelo matchmaking fica **a definir** na
implementação; o que esta ADR fixa é que ela existe no lobby fechado.

### 2.6 Pagamento da quadra: três modos

**[D]** O **criador do lobby** escolhe como a quadra é paga:

1. **100% do criador** — ele paga a quadra inteira.
2. **50% do criador** — ele paga metade e o restante é dividido entre os demais
   participantes.
3. **Divisão entre todos** — o valor é rateado entre os participantes.

Regras:

- O **consumo de tickets ocorre somente quando a quadra/horário é confirmado**,
  na proporção escolhida. Não há cobrança na criação, na entrada nem na
  enquete.
- Quadra **pública** não consome tickets (ADR 0055); nesse caso o modo de
  pagamento é irrelevante.
- **Evolução futura, não implementar agora:** se a fração de 50% resultar menor
  que o valor individual, **prevalece o valor individual**. A fórmula, o
  denominador e o momento do ajuste ficam **a definir** (§6).
- **Participante sem tickets na confirmação:** o lobby **pede que ele compre
  outro pacote** para cobrir a parte dele. Se ele decidir **não comprar**, é
  **removido (kick)** do lobby e a **vaga é liberada** para outro jogador.
- **A quadra não é confirmada com vaga descoberta sem regra:** o servidor não
  pode confirmar a quadra enquanto houver vaga sem pagamento. Se o kick deixar
  uma vaga aberta, o que o lobby faz — **esperar substituto ou cancelar a
  quadra** — fica **a definir** (§6, pendência 2).

### 2.7 Tamanho e composição

**[D]** O lobby fechado tem **dois times**, com **número par de jogadores**, e
**mínimo de 2 jogadores (1x1)** até o limite do formato do lobby (4x4, 5x5, 6x6
etc.). O formato define o teto; o mínimo é sempre 2.

### 2.8 Descoberta e entrada no lobby

**[D]** Lobbies fechados são **descobertos** por lista e busca, com filtros por:

- esporte;
- tipo de quadra (**pública** ou **privada**);
- nível;
- horário;
- distância.

Antes de confirmar a entrada, o jogador vê **quem está no lobby** e **se a
quadra é pública ou privada**. A entrada é confirmada pelo servidor, com
autorização por participação e verificação de saldo quando a quadra é privada
(§2.4).

### 2.9 Free tier e quadra privada

**[D]** O free tier **pode entrar** em lobby de quadra **privada** se tiver o
saldo mínimo de tickets da §2.4. Quadra **pública** não exige tickets e é
elegível a todos, conforme a ADR 0055. O free tier **não cria** lobby fechado
(§2.2).

### 2.10 Navegação do app: “Explorar” sai

**[D]**

- A aba **“Explorar”** da tela inicial é **removida inteira**.
- **Ranking** vai para o **Perfil** (ou já está lá).
- **Ingressos** continua no **Jogar** (já existe no topo).
- **Clãs** permanece no **Social**.
- **Lobbies** ficam dentro da aba **Social**; **não** há nova aba inferior.
- Nenhuma tela de descoberta de quadra ou reserva avulsa permanece no app.

### 2.11 Entrada pela fila casual (fase 2B3)

**[D]** O lobby fechado pode se abrir à **fila casual**, por escolha do dono:

- **`CLOSED` (padrão):** fora da fila; só entra por `join` direto e o lobby não
  aparece nas sugestões nem é preenchido pelo matchmaking.
- **`AUTO`:** jogadores da fila casual com vaga no formato são **encaixados
  direto** pelo ciclo do matchmaking, antes de ele formar um lobby novo.
- **`APPROVAL`:** o jogador da fila só **pede entrada**; o dono aprova ou
  recusa e o próprio jogador pode cancelar o pedido. Aprovar ocupa a vaga pelas
  mesmas regras do `join`.

Regras implementadas:

- **Sempre casual.** Ranqueada nunca usa lobby fechado: a fila ranqueada não
  consulta nem preenche esses lobbies e `GET /matchmaking/lobby-suggestions`
  devolve lista vazia fora do modo casual.
- **Sem consumo na entrada.** `AUTO` e aprovação nunca debitam tickets. Em
  quadra privada o saldo mínimo da §2.4 é conferido sem consumir — na entrada,
  no pedido e de novo na aprovação; quadra pública não exige saldo.
- **Encaixe compatível.** O encaixe respeita formato, janela de disponibilidade
  do jogador, conflito de horário (inclusive com outros lobbies fechados) e a
  preferência de quadra (`PUBLIC_ONLY`/`PRIVATE_ONLY`). Quem não couber
  permanece na fila para outro ciclo.
- **Sem lobby de matchmaking.** O vínculo do encaixe fica em
  `queue_entries.closed_lobby_id`; não se cria um `lobbies` de matchmaking.
- **Sugestões.** `GET /matchmaking/lobby-suggestions` lista lobbies `AUTO` e
  `APPROVAL` com vaga no formato e na janela pedidos, sinalizando
  `can_auto_join`, `can_request_join`, `is_member` e `has_pending_request`.
- **Troca de modo.** `PATCH /closed-lobbies/{id}` só pelo dono e só enquanto o
  lobby está `OPEN` ou `FULL`; sair de `APPROVAL` encerra os pedidos pendentes
  como `DECLINED`.

---

## 3. Alternativas consideradas

### 3.1 Manter a reserva avulsa como produto paralelo

**Descartada.** Dois caminhos de compra de quadra — avulso em dinheiro e lobby
em tickets — mantêm dois modelos de preço, dois fluxos de pagamento e duas
políticas de cancelamento. É exatamente o “modelo atrasado e desconexo” que a
decisão encerra.

### 3.2 Lobby fechado aberto a qualquer conta

**Descartada.** Sem o entitlement `private_lobby`, criar lobby deixa de ser
benefício do passe e vira ferramenta gratuita de organização de grupo,
concorrendo com o próprio passe e com o matchmaking.

### 3.3 Consumir tickets na entrada do lobby

**Descartada.** Consumiria ticket antes de existir quadra confirmada e obrigaria
devolução em toda saída, desistência ou enquete sem resultado. A verificação de
saldo na entrada mais o consumo na confirmação preserva o compromisso sem
cobrança antecipada.

### 3.4 Criador escolhe a quadra sozinho

**Descartada.** Concentra no dono do lobby uma decisão que afeta o bolso de todos
e foi o motivo da ADR 0056. A enquete é mantida, agora no único lugar onde o
lobby existe.

---

## 4. Consequências

### 4.1 Produto

- **Remoção de telas e rotas** de descoberta e reserva avulsa no app.
- **Mantida a leitura de reservas históricas e recibos**: o jogador continua
  vendo o que já contratou; não se apaga histórico.
- A tela inicial perde a aba “Explorar”; ranking, ingressos, clãs e lobbies são
  reorganizados conforme §2.10.
- Organizar partida passa a exigir passe. Quem não tem passe depende de entrar
  em lobby de outra pessoa ou da quadra pública.
- O lobby fechado não produz MMR; jogadores que só jogam em lobby fechado não
  sobem ranking.

### 4.2 Backend

- **Os endpoints de reserva pública devem ser desativados no servidor**, não
  apenas escondidos no app: vitrine (`/api/v1/discovery/bookable-venues`),
  criação de reserva avulsa e o caminho de pagamento/reembolso correspondente.
  A desativação precisa de resposta estável própria e auditoria, e não pode
  quebrar a leitura de reservas históricas.
- **Reaproveita `booking` e tickets internamente** para a quadra do lobby. **Não
  se cria serviço de pagamento novo**: o consumo na confirmação usa o mesmo
  ledger/lote de tickets da ADR 0049.
- Reaproveita a enquete da ADR 0056 (a implementar) e a quadra pública da ADR
  0055.
- Descoberta de lobbies exige busca, filtros, distância e leitura de
  participantes, com autorização por participação.
- A criação precisa ser transacional e idempotente; a entrada concorrente na
  última vaga não pode passar do limite do formato.

### 4.3 Painel/site

- Perde a operação de vitrine/reserva avulsa e ganha leitura de lobbies e de
  enquetes para suporte e auditoria (a implementar).
- Relatórios de ocupação e repasse passam a depender da quadra contratada pelo
  lobby, não da reserva avulsa.
- Nenhum poder de operador para criar, decidir enquete ou escolher quadra no
  lugar dos jogadores.

### 4.4 Conflito com a documentação vigente

**[D]** O conceito do produto e as ADRs **0038** e **0055** tratavam a reserva
como serviço central. Esta ADR **as substitui no que conflitar**:

- o serviço contratado deixa de ser “a reserva coletiva da quadra” comprada
  avulsa e passa a ser a **partida em lobby** com quadra contratada pelo lobby;
- a quadra pública continua gratuita (o mérito da ADR 0055 permanece), mas deixa
  de ser reservável avulsamente: ela é escolhida dentro do lobby, pela ADR 0056;
- a ADR 0039 (cancelamento, substituição, ausência) continua valendo para a
  reserva que o lobby contratar, sem alteração nesta rodada.

---

## 5. Conflitos registrados

| # | Conflito | Onde | Situação |
|---|---|---|---|
| 1 | **Reserva avulsa como serviço central × fim da reserva avulsa.** O conceito, a ADR 0038 e a ADR 0055 descrevem a reserva de quadra como o produto; esta ADR a remove. | Conceito §8; ADR 0038; ADR 0055; §2.1 | **Resolvido por esta ADR:** a reserva avulsa deixa de existir; prevalece a decisão do dono. Conceito, ADR 0038 e ADR 0055 precisam de emenda/status. |
| 2 | **Enquete só no lobby do matchmaking × enquete no lobby fechado.** A ADR 0056 existe para o lobby aberto; o lobby aberto deixa de ser o caminho. | ADR 0056 §2.1; §2.5 | **Resolvido:** a regra da ADR 0056 passa a ser implementada no lobby fechado; o mérito não muda. |
| 3 | **Lobby privado como benefício do passe × lobby fechado obrigatório para qualquer quadra.** Se toda quadra só existe em lobby e criar lobby exige passe, quem não tem passe não organiza partida. | ADR 0043 §8; ADR 0079 §4; §2.2 | **Aberto — consequência aceita, comunicação a definir:** free entra em lobby alheio e usa quadra pública; não organiza. |
| 4 | **Verificação de saldo na entrada × consumo na confirmação.** O saldo pode mudar entre a entrada e a confirmação da quadra. | §2.4; §2.6 | **Aberto — momento do hold/reserva de tickets a definir** (§6). |
| 5 | **Rateio de 50% × valor individual.** A regra de “prevalece o valor individual” não tem fórmula definida. | §2.6 | **Aberto — fórmula e denominador a definir**; não implementar agora. |
| 6 | **Vaga descoberta após o kick × confirmação da quadra.** Remover quem não paga libera a vaga, mas a quadra não pode ser confirmada com vaga descoberta. | §2.6; §6 | **Parcialmente resolvido:** kick e liberação da vaga estão decididos; esperar substituto ou cancelar a quadra segue **a definir**. |

---

## 6. Pendências

| # | Pendência | Gravidade | Depende de |
|---|---|---|---|
| 1 | **Momento exato da reserva/hold de tickets** entre a entrada no lobby e a confirmação da quadra: reservar na entrada, na abertura da enquete ou só na confirmação; por quanto tempo; o que acontece se o saldo cair nesse intervalo. | **P0** | Produto + backend (ADR 0056/0049) |
| 2 | **Depois do kick por falta de tickets:** quem não tem saldo para a parte é convidado a comprar pacote e, se recusar, é removido e a vaga é liberada (decidido em §2.6). Falta definir o que o lobby faz com a vaga aberta na confirmação — **esperar substituto ou cancelar a quadra** —, com prazo, efeito no rateio remanescente e destino da partida. | **P0** | Produto + ADR 0039 |
| 3 | **Feriados e janela:** como feriados, fechamentos da quadra e a janela de 10 minutos da enquete interagem com a confirmação e o cutoff de cancelamento. | P1 | Produto + operação |
| 4 | **Piso de saldo por formato:** fixar os valores da menor faixa da tabela 2D por formato (hoje: 5x5 econômica dia = 5, 6x6 = 4, 3x3 = 8 tickets por vaga) e revisar o piso a cada nova versão de preço. | **P0** | Produto + tabela 2D (ADR 0042/0049) |
| 5 | **Implementação no app e no painel (fase 1 e fase 2):** telas de lista/busca, criação, entrada, enquete, pagamento, acompanhamento, kick e compra de pacote; leitura e auditoria no painel. O backend da fase 1 e das fases 2A–2B2 está no `main`; a 2B3 está nesta branch. O app já consome lista, criação, detalhe, entrada `AUTO`, pedidos/aprovação/recusa `APPROVAL`, card na fila e troca de modo (PR #140); faltam enquete, pagamento/rateio, kick e compra de pacote. O painel web não consome lobby. | **P0** | App + painel + backend |
| 6 | **Remoção efetiva da reserva avulsa:** desativar endpoints no servidor, remover telas e a aba “Explorar”, preservando leitura de reservas históricas e recibos. | **P0** | Backend + app + painel |
| 7 | **Fórmula da evolução do rateio de 50%** (“prevalece o valor individual”) — registrar quando for implementada. | P1 | Produto |
| 8 | **Comunicação do passe como requisito para organizar** e do free tier que só entra. | P1 | Produto |
| 9 | **Correção do consumo de tickets da fase 2B2:** hoje `settle` debita a parte de cada participante assim que ela é paga, antes de a quadra estar 100% confirmada e paga. A regra do dono é consumir somente com todos confirmados e pagos, e o **substituto** cobre a vaga descoberta. Implementar a regra e o fluxo do substituto; sem prazo definido. | **P0** | Produto + backend (ADR 0039/0049) |

---

## 7. O que não está implementado agora

A **fase 1 do backend** e as **fases 2A, 2B1 e 2B2** estão implementadas e
mergeadas (§10); a **fase 2B3** está nesta branch. O que segue não está:

- A correção do consumo de tickets da 2B2 (§6, pendência 9): consumir só com
  100% confirmados e pagos, com o substituto cobrindo a vaga descoberta.
- A evolução “valor individual prevalece sobre a fração de 50%”.
- Telas do app para enquete, pagamento/rateio, kick e compra de pacote, e
  leitura de lobbies, enquetes e pedidos no painel.
- Remoção das telas e da aba “Explorar”, e desativação dos endpoints de reserva
  avulsa.
- Missões diárias do passe contando partidas de lobby fechado.

Nada acima deve ser tratado como pronto por esta ADR.

---

## 8. Gatilhos de revisão

- Decisão de permitir criar lobby fechado sem passe.
- Reativação de qualquer forma de reserva avulsa de quadra.
- Mudança na regra de saldo mínimo de entrada ou no piso por formato.
- Mudança na tabela 2D, nas faixas ou no preço dos tickets.
- Implementação da quadra pública gratuita (ADR 0055) e revisão da enquete.
- Implementação do hold de tickets ou da regra para a vaga aberta após o kick por
  falta de tickets (esperar substituto ou cancelar a quadra).
- Reclamação de que o lobby fechado “não vale a pena” por não dar MMR.
- Necessidade de nova aba inferior ou de reintroduzir “Explorar”.
- Incidente de cobrança dupla, quadra confirmada sem saldo ou vaga além do
  formato.

---

## 9. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| A reserva avulsa continua? | **Não.** Removida por completo. |
| Onde existe reserva de quadra? | **Somente em lobby fechado**, que pula o matchmaking. |
| Quem cria lobby fechado? | Quem tem passe de temporada (entitlement `private_lobby`). Free entra, não cria. |
| Criar consome tickets? | **Não.** Mas criar lobby de **quadra privada exige o saldo mínimo** da menor faixa do formato (o criador é jogador); quadra pública não exige. |
| Lobby fechado dá MMR? | **Não.** Sempre casual; conta para missões diárias do passe. |
| O que se exige para entrar? | Saldo mínimo de tickets da partida mais barata do formato (quadra privada); verificado, não consumido. |
| Quem escolhe a quadra? | A **ADR 0056**: enquete por categoria, 10 min, elegibilidade por tickets, sistema ou usuários. |
| Como se paga a quadra? | Criador 100%, criador 50% (resto dividido) ou divisão entre todos; consumo só na confirmação. |
| Tamanho do lobby? | Dois times, número par, mínimo 2 (1x1) até o formato. |
| Como se descobre? | Lista/busca com esporte, tipo de quadra, nível, horário e distância; participantes e tipo de quadra visíveis antes de entrar. |
| Free tier em quadra privada? | **Sim**, se tiver o saldo mínimo. Quadra pública não exige tickets. |
| E a aba “Explorar”? | **Removida.** Ranking no Perfil, Ingressos no Jogar, Clãs no Social, lobbies no Social. |
| Está implementado? | **Fase 1 no backend, mergeada (PR #126):** criar/entrar/buscar/sair/cancelar, gate do passe, saldo mínimo verificado sem consumir e quadra privada exigindo saldo na criação. **Fases 2A, 2B1 e 2B2 no `main`:** enquete (PR #129), escolha/reserva da quadra (PR #132) e rateio em tickets com kick (PR #133). **2B3 nesta branch:** lobby aberto à fila casual em `CLOSED`/`AUTO`/`APPROVAL` (§2.11). **Pendente:** correção do consumo de tickets da 2B2 (§6). |

---

## 10. Anexo — estado da implementação e evidência (2026-11-29; atualizado em 2026-12-06)

### 10.1 Fase 1 — entregue e mergeada (backend)

Base `origin/main` `6b93a6e`; merge `13d95f5` (PR #126, branch
`feat/closed-lobby`) e commit `4ab2abe` (“lobby fechado fase 1 com passe,
tickets e busca”). Código em `backend/app/api/v1/closed_lobbies.py`,
`backend/app/modules/closed_lobbies/` (`models.py`, `service.py`) e migração
`c7d8e9f0a1b2_closed_lobbies.py`; testes em
`backend/tests/test_closed_lobbies_api.py`.

| Entregue na fase 1 | Evidência |
|---|---|
| **Criar lobby** | `POST /api/v1/closed-lobbies`; dono entra automaticamente; formato define capacidade; início no passado e duração fora do limite recusados. |
| **Entrar** | `POST /api/v1/closed-lobbies/{id}/join`; recusa cheio, cancelado, duplicado e não aberto; entra na vaga com lock, sem ultrapassar o formato. |
| **Buscar/listar** | `GET /api/v1/closed-lobbies`, paginada, por esporte/formato, tipo de quadra, nível e janela de horário; exclui cancelados e já encerrados, sem vazar dados privados. **Sem filtro de distância nem busca textual**, que a §2.8 pede e ficam para a fase 2. |
| **Sair** | `POST /api/v1/closed-lobbies/{id}/leave`; membro sai e libera a vaga; o dono não pode sair. |
| **Cancelar** | `POST /api/v1/closed-lobbies/{id}/cancel`; só o dono; idempotente. |
| **Gate do passe** | `private_lobby` via `has_entitlement` na criação; free tier entra, não cria; passe expirado não cria; assinatura ativa isolada não abre o benefício. |
| **Saldo mínimo sem consumir** | `minimum_tickets_for_format` usa a menor faixa ativa da tabela 2D; verificação na criação (quadra privada) e na entrada; `409 insufficient_tickets` com `required`/`available`/`missing`; nenhum lote é debitado. |
| **Sem matchmaking/MMR** | Lobby fechado nunca entra na fila nem gera rating. |

**Divergência da fase 1, corrigida:** a versão inicial aplicava o piso de
tickets também a lobby de **quadra pública**, sem condicionar a `court_type`. O
código atual condiciona a verificação a `court_type == 'PRIVATE'`, então a
quadra pública não exige tickets, como a §2.4 e a §2.9 mandam.

Os estados `COURT_PENDING` e `CONFIRMED` passam a ser alcançados na fase 2: a
seleção da quadra leva a `COURT_PENDING` e a confirmação da reserva, a
`CONFIRMED` (§10.2).

### 10.2 Fase 2 — entregue por partes (2026-12-06)

- **Enquete da ADR 0056 (2A, PR #129):** abertura, voto, janela de 10 minutos,
  apuração e execução no lobby fechado.
- **Escolha e reserva da quadra (2B1, PR #132):** candidatos, aplicação do
  resultado da enquete, `booking` da quadra privada e transições para
  `COURT_PENDING`/`CONFIRMED`.
- **Rateio em tickets e kick (2B2, PR #133):** partes por participante,
  pagamento com débito, remoção de quem não paga e redistribuição do valor.
- **Pendente na 2B2:** hoje `settle` debita cada parte assim que ela é paga. A
  regra do dono é consumir somente com 100% confirmados e pagos, com o
  substituto cobrindo a vaga descoberta (§6, pendência 9).
- **App e painel:** o app mobile consome lista, criação, detalhe, entrada
  `AUTO`, pedidos/aprovação/recusa `APPROVAL`, card na fila casual e troca do
  modo pelo dono (PR #140); ainda faltam enquete, pagamento/rateio, kick e
  compra de pacote. O painel web não lê lobbies, enquetes nem pedidos de
  entrada.

### 10.3 Evidência do teste caótico S8 (catálogo v2/passe) — 29/11/2026

| Item validado | Resultado | Limite |
|---|---|---|
| Reembolso de assinatura no estado expirado | **Validado** | — |
| Reembolso do passe ponta a ponta | **Validado** | — |
| Fonte a 130% (acessibilidade) | **Validada em home e perfil** | Demais telas não verificadas |
| Comportamento offline | **Não conclusivo** | O app usa cache; falta testar sem cache/na primeira abertura |
| Rotação de tela | **Não se aplica** | O app está travado em retrato |
| Fallback legado do catálogo | **Validado por API:** 404 + 7 SKUs | Navegação pelo app **não concluída** |

Esse teste valida o reembolso do passe/assinatura que sustenta o gate
`private_lobby`, mas **não exercita nenhuma rota de lobby**. Continuam pendentes:
offline sem cache, navegação completa do fallback legado, fonte a 130% nas
demais telas, consumo de receita diferida/reembolso pelo painel e a correção do
consumo de tickets da 2B2 (§10.2).

### 10.4 Fase 2B3 — nesta branch (2026-12-06)

- **Modelo:** `closed_lobbies.queue_join_mode` (`CLOSED` padrão, `AUTO`,
  `APPROVAL`) e `closed_lobby_join_requests` (`PENDING`/`APPROVED`/`DECLINED`/
  `CANCELLED`, um pendente por lobby/jogador); `queue_entries.closed_lobby_id`.
  Migração `b3c4d5e6f7a8_closed_lobby_queue_join.py`.
- **API:** `PATCH /api/v1/closed-lobbies/{id}` troca o modo; `POST`/`GET
  /api/v1/closed-lobbies/{id}/join-requests`, `DELETE
  /api/v1/closed-lobbies/{id}/join-requests/{request_id}` e `POST
  /api/v1/closed-lobbies/{id}/join-requests/{request_id}/approve` e `/decline`;
  `join` direto em `APPROVAL` responde `409 approval_required`.
- **Fila:** `_fill_closed_lobbies` roda antes de formar lobby novo e só usa
  entradas casuais; `_entry_fits_closed_lobby` confere formato, preferência de
  quadra, janela de disponibilidade e conflito de horário; `_load_busy` inclui
  os lobbies fechados.
- **Sugestões:** `GET /api/v1/matchmaking/lobby-suggestions`; a resposta da
  fila traz `closed_lobby` quando `queue_entries.closed_lobby_id` está
  preenchido.
- **Testes:** `backend/tests/test_closed_lobby_queue_api.py`.
