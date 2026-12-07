# ADR 0087 — Tags de quatro caracteres

- **Status:** Aprovada como decisão de produto em 2026-12-07. **Implementação
  PLANNED:** o backend, o app e o painel ainda usam as regras anteriores; nada
  desta ADR está implementado.
- **Data:** 2026-12-07
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0087**. Conferência em `docs/ADR/`:
  o maior número é 0086 e **0087 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0071 (identidade canônica e busca `nome#tag`), ADR 0060
  (tag canônica de clã), ADR 0061 (edição de clã e tag imutável), ADR 0070
  (pedido de entrada em clã), ADR 0069 (amizade), `docs/PENDENCIAS.md` e
  `PLANS.md`.
- **Substitui, no que conflitar:** o **formato e o tamanho** da tag de usuário
  da ADR 0071 (8–12 hex) e a **tag digitada de clã** das ADRs 0060/0061
  (`#` + 2–7 alfanuméricos). Mantém a identidade canônica, a busca por
  `nome#tag`, a unicidade e a imutabilidade da tag de clã.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** A ADR 0071 define a tag de usuário como `#` + **8 hexadecimais
maiúsculos**, derivada do UUID, podendo crescer para 10 ou 12 em caso de
colisão. A busca autenticada aceita `#TAG`, `NOME#TAG` e um termo que seja
apenas 8/10/12 hex.

**[F]** A ADR 0060 define a tag de clã como `#` + **2 a 7 caracteres
alfanuméricos**, digitada na criação; a ADR 0061 torna a tag imutável e proíbe
sua alteração no `PATCH`. O clã não tem tag gerada pelo servidor.

### 1.2 O problema: duas regras, tags longas e digitação desnecessária

**[D]** O jogador precisa ler, ditar e comparar tags longas de usuário e uma
tag variável de clã. São dois formatos diferentes para a mesma ideia de
identidade curta.

**[D]** Pedir a tag do clã na criação transfere ao jogador uma decisão que o
servidor pode tomar sozinho, cria validação e colisão de nome/tag e aumenta o
atrito do cadastro. O dono decidiu unificar em **4 caracteres hexadecimais
maiúsculos**, sempre gerados pelo servidor.

**[D]** A base atual é pequena e **não há colisão conhecida** na redução para 4
hex; ainda assim, a migração e a criação precisam de resolução determinística
para o caso de duas entidades disputarem a mesma tag.

---

## 2. Decisão

### 2.1 Formato único

**[D]**

- A tag de **usuário** e a tag de **clã** passam a ser **`#` + exatamente 4
  caracteres hexadecimais maiúsculos**: `^#[0-9A-F]{4}$`.
- Exemplo: `#9F55`.
- A tag é **gerada pelo servidor**, única dentro do seu namespace (usuários e
  clãs têm conjuntos separados), e não é escolhida, comprada, transferida ou
  editada pelo jogador.
- **Sem vanity tag**, sem seletor, sem catálogo pago e sem tag personalizada.
- A tag de clã é **imutável** depois de criada/convertida; a edição do clã não
  altera a tag.

### 2.2 Usuários

**[D]**

- Novos usuários recebem a tag gerada a partir do **UUID**: os 4 primeiros
  hexadecimais, em maiúsculas.
- Se a tag preferida já estiver ocupada, o servidor procura deterministicamente
  a próxima livre (§2.4) e grava a escolhida.
- Usuários existentes têm a tag atual **cortada para os 4 primeiros
  hexadecimais** na migração; colisões são resolvidas pelo mesmo algoritmo
  determinístico.
- A tag é exibida no perfil e nas respostas de identidade; não há campo para o
  jogador informar ou alterar a tag.

### 2.3 Clãs

**[D]**

- A criação de clã **não recebe mais `tag`**. O servidor gera a tag a partir do
  UUID do clã, com a mesma regra de colisão.
- Enviar `tag` no `POST /api/v1/clans` ou no `PATCH /api/v1/clans/{id}` é
  recusado como campo não permitido; a tag não tem caminho de escrita no app.
- A resposta de criação, a lista e o detalhe devolvem a tag gerada, somente
  leitura.
- Clãs existentes são convertidos para o novo formato na migração; a conversão
  é a **única** alteração de tag permitida, e depois dela a tag nunca muda.
- A tag antiga do clã deixa de existir como identificador público; o nome do
  clã continua editável dentro das regras da ADR 0061.

### 2.4 Colisão determinística

**[D]** O namespace tem 65.536 valores (`0000`–`FFFF`). Para qualquer tag
preferida `P`:

1. tenta `P`;
2. se ocupada, tenta `P + 1`, `P + 2`… em aritmética módulo 65.536;
3. grava a primeira livre.

A ordem de atribuição na migração é determinística — entidades ordenadas por
UUID — para que o mesmo banco produza sempre o mesmo resultado. Na criação
concorrente, o índice único é a autoridade final: o perdedor tenta a próxima
tag. Se o namespace esgotar, a operação falha de forma explícita; não há
reutilização silenciosa.

### 2.5 Busca

**[D]**

- `#TAG` e `NOME#TAG` continuam buscando a tag exata, sem diferenciar caixa;
  agora a tag tem 4 hex.
- Um termo que seja **apenas 4 hex** também é interpretado como tag, mantendo a
  regra da ADR 0071 para termo hexadecimal puro.
- A busca de clã (`q`) continua aceitando nome ou tag, com ou sem `#`, no novo
  formato.
- A busca de usuário mantém os filtros, o limite e a ausência de PII da ADR
  0071; muda apenas o formato reconhecido.
- A parte do nome em `NOME#TAG` é contexto de exibição; a resolução é pela tag
  exata.

---

## 3. Migração e backfill

**[D]**

### 3.1 Usuários

- Ler a tag atual; se ela for `#` + 8/10/12 hex, usar os **4 primeiros** hex.
- Se a tag atual não existir ou não for hex, usar os 4 primeiros hex do UUID.
- Atribuir em ordem determinística de UUID, com o probe da §2.4.
- Aplicar em transação com valores temporários para não violar o índice único
  durante a troca.
- Ao final, validar que toda tag casa `^#[0-9A-F]{4}$` e é única.

### 3.2 Clãs

- Gerar a tag a partir dos 4 primeiros hex do UUID do clã.
- Resolver colisão com a mesma ordem determinística e o mesmo probe.
- Aplicar a conversão para todos os clãs existentes; a tag antiga pode ser
  guardada em auditoria para suporte, mas não continua válida para busca.
- Garantir que nenhum clã fique sem tag e que a unicidade de `clans.tag`
  continue válida.

### 3.3 Compatibilidade

- A migração é **one-way** para o novo formato; o downgrade só restaura as tags
  antigas se elas tiverem sido preservadas em auditoria.
- Clientes com tag em cache precisam atualizar o perfil/clã; a UI não deve
  continuar exibindo a tag antiga depois que o servidor responder a nova.
- Não há backfill de busca: a busca passa a reconhecer 4 hex e deixa de tratar
  8/10/12 hex como tag de usuário.

---

## 4. API

**[D]**

- **Usuário:** cadastro, `PUT /me/profile` e criação administrativa **não
  aceitam `tag`**; o campo é recusado como extra (422) e o servidor atribui. A
  tag aparece em `GET /me/profile`, busca, amigos e demais respostas de
  identidade.
- **Clã:** `POST /api/v1/clans` não aceita `tag`; `PATCH /api/v1/clans/{id}`
  recusa `tag` como campo extra (422). A tag é devolvida em `ClanSummaryView` e
  no detalhe.
- **Busca:** `GET /api/v1/users/search` e a busca de clãs mantêm os contratos
  atuais, com 4 hex no lugar dos tamanhos antigos.
- **Erros:** tag enviada onde não é aceita, colisão interna e esgotamento do
  namespace seguem erros estáveis; não há endpoint para “trocar tag”.
- Nenhuma resposta nova expõe e-mail, CPF, telefone, nome completo ou outro
  dado pessoal.

---

## 5. UX

**PLANNED.** O dono está desenhando a referência; o contrato de conteúdo é o
abaixo.

### 5.1 Usuário

- A tag aparece como **somente leitura** no perfil e nas telas sociais, com
  opção de copiar.
- Não há campo de edição, seletor, prévia de vanity ou compra.
- A busca mostra `NOME#9F55` e aceita `#9F55` ou `9F55`.

### 5.2 Clã

- O campo **“tag” some** da criação de clã.
- Depois de criar, a tag gerada aparece em destaque, somente leitura, com
  opção de copiar.
- A edição de clã não mostra campo de tag; tentar enviar tag por cliente antigo
  recebe erro e a tela orienta atualizar.
- A descoberta e o convite continuam exibindo `NOME#TAG` no novo formato.

### 5.3 Estados

- Criação de clã sem tag, carregando, criado com tag, erro de geração/colisão,
  cliente antigo tentando enviar tag, cópia confirmada e claro/escuro.
- A tag não é um campo de formulário; não há estado “tag inválida” para o
  jogador digitar.

---

## 6. Testes

**[D]** Cobertura mínima:

- **Formato:** toda tag gerada casa `^#[0-9A-F]{4}$`.
- **Determinismo:** o mesmo UUID e o mesmo conjunto de tags produzem a mesma
  atribuição.
- **Colisão:** duas entidades com o mesmo prefixo recebem tags distintas pelo
  probe; a ordem por UUID é estável.
- **Migração:** usuários com tags 8/10/12 são cortados; clãs antigos são
  convertidos; nenhuma tag duplicada; rollback não deixa estado parcial.
- **Criação:** clã sem `tag` é aceito; `POST`/`PATCH` com `tag` é recusado com
  422; usuário não define tag.
- **Concorrência:** duas criações com o mesmo prefixo não violam o índice
  único; uma recebe a próxima tag.
- **Busca:** `#9F55`, `9f55`, `NOME#9F55` e 4 hex puro encontram a tag exata;
  8/10/12 hex deixam de ser tag de usuário; busca de clã aceita o novo formato.
- **Privacidade:** busca não devolve PII e mantém o limite da ADR 0071.

---

## 7. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| **Colisão na redução para 4 hex** | Probe determinístico, índice único e teste com colisões sintéticas; a base atual não tem colisão conhecida. |
| **Esgotamento do namespace** | 65.536 valores por namespace; monitorar ocupação e falhar explicitamente. Um formato maior exigiria nova decisão. |
| **Mudança de tag de clã existente** | Conversão única na migração, com auditoria da tag antiga; comunicar que a tag é imutável depois disso. |
| **Ambiguidade de busca com 4 hex** | Tag exata tem precedência; `#` e `nome#tag` desambiguam; testes cobrem nome de 4 hex. |
| **Cliente antigo enviando tag** | `POST`/`PATCH` recusam o campo com 422; app e painel são atualizados junto. |
| **Cache exibindo tag antiga** | Refresh de perfil/clã após a migração e invalidação de cache de identidade. |
| **Concorrência na criação** | Índice único como autoridade e retry determinístico para a próxima tag. |
| **Perda de vanity/identidade de clã** | A decisão elimina vanity; a tag antiga fica em auditoria e o nome do clã continua editável. |

---

## 8. Relação com as ADRs

**[D]**

- **ADR 0071:** substitui o tamanho 8–12 e os formatos hex da busca por 4 hex;
  mantém a tag canônica, o `nome#tag`, a busca autenticada, o limite de
  consultas e a ausência de PII.
- **ADR 0060:** substitui a tag de clã digitada (`#` + 2–7 alfanuméricos) pela
  tag gerada de 4 hex; mantém unicidade, imutabilidade e filtros de descoberta.
- **ADR 0061:** mantém a proibição de editar a tag; remove a tag do formulário
  de criação e do caminho de escrita.
- **ADR 0070:** o pedido de entrada em clã continua exibindo `NOME#TAG`; só o
  formato da tag muda.
- **ADR 0069:** amizade e busca de usuário continuam usando a identidade
  `nome#tag`, agora com 4 hex.

---

## 9. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- geração de tag de usuário em 4 hex;
- geração de tag de clã na criação nem remoção do campo `tag`;
- migração/backfill de usuários e clãs para o novo formato;
- busca reconhecendo apenas 4 hex;
- atualização do app e do painel para tag somente leitura;
- testes de colisão, migração e concorrência.

Até a implementação, valem as regras das ADRs 0071/0060/0061: usuário com
8–12 hex e clã com tag digitada de 2–7 alfanuméricos.

---

## 10. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| Formato da tag? | `#` + **4 hexadecimais maiúsculos** (`#9F55`), para usuário e clã. |
| Quem gera? | O servidor; o jogador não escolhe. |
| Pode comprar ou trocar? | **Não.** Sem vanity, compra ou transferência. |
| Usuário existente? | Tag cortada para os 4 primeiros hex; colisão resolve deterministicamente. |
| Clã existente? | Convertido para 4 hex gerado do UUID; depois, imutável. |
| Clã digita tag? | **Não**; o campo some da criação e a edição não altera. |
| Busca? | `#9F55`, `9F55` e `NOME#9F55`, sem diferenciar caixa. |
| Muda amizade/pedido de clã? | **Não**; só o formato exibido muda. |
| Está implementado? | **Não. PLANNED.** |
