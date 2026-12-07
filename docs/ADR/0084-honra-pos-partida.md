# ADR 0084 — Honra pós-partida

- **Status:** Aprovada como decisão de produto em 2026-12-07. **Implementação
  PLANNED:** o backend e o app ainda não têm honra pós-partida; nada desta ADR
  está implementado.
- **Data:** 2026-12-07
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0084**. Conferência em `docs/ADR/`:
  o maior número é 0083 e **0084 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0041 (Trust Factor: eventos e restrição), ADR 0023
  (resultados e disputas), ADR 0039 (cancelamento, substituição e presença),
  ADR 0025 (Trust Factor), `docs/PENDENCIAS.md` e `PLANS.md`.
- **Substitui, no que conflitar:** nada. Esta ADR **acrescenta** um evento
  positivo ao Trust Factor da ADR 0041 e não altera os eventos negativos, a
  recuperação, a restrição ranqueada, o resultado da ADR 0023 nem a presença da
  ADR 0039.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** O Trust Factor da ADR 0041 começa em **100**, é interno e oculto e só
recebe eventos negativos (`no_show`, `cancel_after_confirmation`,
`cancel_before_payment`) e a recuperação por `match_completed`. Não existe
evento positivo dado por outro jogador.

**[F]** A ADR 0023 fecha o ciclo de resultado da partida: o resultado passa por
relatos, confirmações e apuração até `FINALIZED`, com `VOIDED` para partida
anulada e `DISPUTED` para revisão humana. A ADR 0039 define presença e
ausência.

### 1.2 O problema: reconhecimento positivo não tem canal

**[D]** O jogador não tem como reconhecer quem jogou bem ou foi um bom colega.
Os sinais existentes são negativos (no-show, cancelamento), o que deixa a
experiência desequilibrada e não recompensa comportamento positivo.

**[D]** A honra pós-partida, no estilo de jogos como League of Legends, dá um
gesto simples depois da partida: uma pessoa pode honrar colegas e adversários,
sem texto e sem categoria, e isso vira um pequeno sinal positivo no Trust
Factor — nunca uma punição para quem não recebe.

---

## 2. Decisão

### 2.1 Regra básica

**[D]**

- Depois que a partida **termina e o resultado está `FINALIZED`**, cada
  participante pode **honrar colegas e adversários**.
- Existe **um único tipo de honra** e **uma única ação de honra**. Não há
  categorias, estrelas, elogio textual ou múltiplos botões de honra.
- O jogador pode honrar **de 0 a 2 pessoas** por partida. **0 é válido** e
  equivale a **“Pular”**.
- **Não pode honrar a si mesmo.**
- Só participa quem jogou a partida concluída, com presença e resultado
  confirmados (§2.2).
- A honra **não altera MMR nem ranking**. Não há ranking global de honra e
  **não há consequência negativa** para quem não honra ou não é honrado.
- A honra **não é comprável**, não é transferível e não gera recompensa
  financeira.

### 2.2 Quem pode honrar e quem pode ser honrado

**[D]** A honra só existe para partida **concluída**:

- o resultado precisa estar **`FINALIZED`**; partida `VOIDED`, `DISPUTED` ou
  ainda em aberto não aceita honra;
- o autor precisa ser **participante** da partida, com presença confirmada
  conforme a ADR 0039;
- o honrado precisa ser **participante** da mesma partida, de qualquer um dos
  times;
- o autor não pode escolher a si mesmo;
- pessoa removida, ausente ou que não jogou não entra na lista.

### 2.3 Submissão única

**[D]**

- Cada participante tem **uma única submissão por partida**, com 0, 1 ou 2
  honras. Depois de enviada, **não edita**: “Pular” também encerra a submissão
  com zero.
- Repetir a mesma submissão é idempotente e devolve o estado já registrado;
  tentar enviar uma submissão diferente depois da primeira recebe recusa
  estável.
- A submissão é limitada por **48 h após o fim da partida**. Passada a janela,
  a honra fecha e não aceita mais envio.

### 2.4 Efeito no Trust Factor

**[D]** Cada honra recebida gera o evento positivo **`honor_received`** no
Trust Factor da ADR 0041, com **influência positiva mínima**:

| Regra | Valor inicial proposto |
|---|---:|
| Ganho por honra recebida | **+1** |
| Teto por partida, por pessoa honrada | **+2** |
| Teto em janela móvel de 7 dias | **+6** |
| Teto absoluto do Trust Factor | **100** |
| Efeito negativo | **Nenhum** |

**[D]**

- A honra **nunca reduz** o score; no máximo aplica **0** quando um teto é
  atingido.
- O teto por partida é do **honrado**, não do autor: receber 3 honras na mesma
  partida rende no máximo +2 naquela partida.
- O teto semanal é aplicado em **janela móvel de 7 dias** e é independente do
  teto por partida.
- O teto de **100** da ADR 0041 continua valendo: honor após 100 não sobe o
  score.
- Honras não substituem a recuperação por `match_completed`; são eventos
  distintos e o teto de 100 é respeitado no fim de cada aplicação.
- Todo evento é **append-only**, inclusive quando o delta aplicado é 0, para
  manter o histórico auditável.

#### Exemplo de cálculo

Jogador começa em **70**, sem recuperação de `match_completed` no exemplo:

| Situação | Cálculo | Score |
|---|---|---:|
| Recebe 2 honras na partida A | +1 e +1, dentro do teto +2 da partida | **72** |
| Recebe 1 honra na partida B, na mesma semana | +1, semana em +3 | **73** |
| Chega a 99 e recebe 2 honras | +1 vai a 100; a segunda aplica 0 por teto | **100** |
| Já usou +6 na janela de 7 dias | novas honras aplicam 0 até a janela mover | **sem mudança** |

Os valores **+1**, **+2** e **+6** são iniciais e propostos; a calibração e o
cap semanal são **PROPOSED** (§10).

### 2.5 Exibição

**[D]** O Trust Factor continua **privado**; nenhuma tela mostra score, eventos
ou histórico. A **contagem de honras recebidas não aparece no perfil**: as
honras ficam apenas **armazenadas** para o Trust Factor e auditoria, sem
contador público, sem selo e sem ranking. Não há exibição pública de honras
nesta decisão.

---

## 3. Alternativas consideradas

### 3.1 Várias categorias de honra ou elogio textual

**Descartada.** Categorias e texto exigem moderação, criam disputa de
interpretação e abrem espaço para toxicidade. Um único tipo mantém o gesto
simples.

### 3.2 Honras ilimitadas por partida

**Descartada.** Sem limite, a honra vira farm de Trust Factor e perde valor
como reconhecimento. O máximo de 2 preserva a escolha.

### 3.3 Honrar antes do resultado

**Descartada.** Honrar durante a partida ou antes de `FINALIZED` mistura
reconhecimento com o resultado e abre espaço para kombinado. A janela começa
depois do fim.

### 3.4 Ranking global de honra

**Descartada.** Transforma reconhecimento em competição de popularidade e
estimula conluio. A honra não tem ranking próprio.

### 3.5 Honra comprável ou com recompensa financeira

**Descartada.** O beta não vende honra, e transformar reconhecimento em
dinheiro quebraria o significado do gesto.

---

## 4. Consequências

### 4.1 Produto

- O pós-partida ganha um gesto positivo único, com até duas escolhas.
- O Trust Factor ganha um evento positivo, mas continua invisível.
- Não há punição, ranking ou consequência negativa por não honrar.
- As honras ficam armazenadas para o Trust Factor e auditoria, sem contador
  público, selo ou ranking.

### 4.2 Backend

- Nova tabela de honras e registro de submissão única.
- Novo tipo de evento no Trust Factor, com aplicação de caps e teto 100.
- Endpoint de envio e leitura da própria submissão.
- Janela e elegibilidade validadas no servidor.

### 4.3 App

- Tela pós-partida com lista de participantes, seleção de até 2, contador,
  “Honrar” e “Pular”.
- Estados de enviado, pulado, janela fechada, erro e offline.

### 4.4 Dados e documentação

- Honras preservadas de forma append-only; nenhuma exclusão retroativa.
- ADR 0041 ganha o evento `honor_received` sem alterar os eventos existentes.

---

## 5. UX

**PLANNED.** O dono está desenhando a referência visual; o contrato de conteúdo
é o abaixo.

### 5.1 Tela pós-partida

**[D]** Depois de `FINALIZED`, a tela mostra:

- lista de **participantes** da partida, separando **seu time** e
  **adversários**;
- seleção de **até 2 pessoas**, com o contador **“0/2”**;
- **um único tipo de honra**, sem categoria e sem campo de texto;
- botão **“Honrar”**, habilitado com 1 ou 2 selecionados;
- botão **“Pular”**, que envia zero e encerra a submissão;
- aviso da janela de **48 h** e do horário de fechamento.

### 5.2 Estado enviado

**[D]** Depois do envio, a tela mostra **“Honras enviadas”** e a lista fica
somente leitura. Quem pulou vê **“Você pulou as honras desta partida”**. Não há
edição depois da primeira submissão.

### 5.3 Estados obrigatórios

**[D]** Cobrir: carregando, elegível, enviado, pulado, janela fechada, já
enviado, erro de rede e **offline**. No offline, a seleção pode ser mantida
localmente, mas **nada é registrado** até o envio ter sucesso; a tela não pode
fingir que a honra foi enviada.

### 5.4 Claro/escuro

**[D]** A tela e os estados precisam funcionar em **claro e escuro**, com
contraste e seleção visíveis.

### 5.5 Sem exposição indevida

**[D]** A tela não mostra Trust Factor, score ou histórico. Também não mostra
contagem, selo ou ranking de honras: esse dado fica interno, para o Trust
Factor e auditoria.

---

## 6. Backend (PLANNED)

### 6.1 Modelo

**[D]** Esboço:

- **`match_honors`**: `id`, `match_id`, `giver_id`, `honoree_id`,
  `created_at`, com **unique** em `(match_id, giver_id, honoree_id)`, check de
  `giver_id <> honoree_id` e FKs para a partida e os participantes.
- **`match_honor_submissions`**: `match_id`, `giver_id`, `submitted_at`,
  `skipped` e a quantidade de honras, com **unique** em `(match_id,
  giver_id)`. É o que garante submissão única mesmo quando o jogador pula.
- O evento **`honor_received`** entra no `TrustEvent` da ADR 0041 com o delta
  aplicado (inclusive 0 por cap).
- Nenhuma tabela de ranking, compra ou transferência de honra.

### 6.2 Endpoints

- `POST /matches/{id}/honors` — corpo com **0 a 2** `honoree_ids`; cria a
  submissão, valida elegibilidade, janela e limites e aplica o Trust Factor.
- `GET /matches/{id}/honors` — devolve a **própria submissão** (enviada,
  pulada, honrados e horário). Não há contagem pública nem leitura de terceiros.
- Repetição idempotente devolve o estado; submissão diferente depois da
  primeira responde com erro estável (`honors_already_submitted`).
- Erros previstos: partida não finalizada, fora da janela, autor ou honrado
  não participante, auto-honra, mais de 2 honras, honra duplicada e conflito de
  submissão.

### 6.3 Transação e Trust Factor

**[D]** A criação da submissão, as linhas de honra e os eventos
`honor_received` acontecem na **mesma transação**, com idempotência por
requisição. Para cada honrado, o servidor:

1. verifica o teto de +2 da partida;
2. verifica o teto de +6 na janela móvel de 7 dias;
3. aplica no máximo até o score 100;
4. grava o evento append-only com o delta efetivo, mesmo que 0.

Falha em qualquer etapa desfaz a submissão inteira. Nenhum endpoint público
expõe Trust Factor.

---

## 7. Relação com as ADRs

**[D]**

- **ADR 0041:** acrescenta o evento positivo `honor_received`; mantém score
  inicial 100, métrica oculta, eventos negativos, recuperação, restrição
  ranqueada e teto 100. Honra **nunca reduz** e não substitui `match_completed`.
- **ADR 0023:** honra só existe com resultado **`FINALIZED`**; `VOIDED` e
  `DISPUTED` não aceitam. A janela conta do fim da partida.
- **ADR 0039:** presença confirmada é pré-requisito para honrar e ser honrado;
  ausente, removido ou no-show não entra na lista.
- **ADR 0025:** o Trust Factor continua interno e oculto; a honra é apenas um
  novo evento positivo, não um novo score público.

---

## 8. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| **Farm ou conluio de honras** | Unique por `(partida, quem honra, honrado)`, máximo de 2, janela de 48 h, só `FINALIZED` com presença confirmada e caps de partida/semana. Honra não é comprável nem transferível. |
| **Vira concurso de popularidade ou retaliação** | Sem ranking global, sem consequência negativa e no máximo 2 escolhas; não há contador público, selo ou ranking de honras. |
| **Pressão social para honrar** | “Pular” é uma saída válida, com zero, e não gera punição nem perda. |
| **Inflação do Trust Factor** | Teto de +2 por partida, +6 em 7 dias e 100 absoluto; valores iniciais propostos e calibráveis com dados. |
| **Disputa atrasa o `FINALIZED`** | A janela conta do fim da partida; se a finalização demorar, a janela pode fechar. Monitorar e tratar extensão como decisão futura, sem automatismo. |
| **Envio offline ou duplicado** | Idempotência por requisição e submissão única; a tela não finge sucesso offline. |
| **Exposição indevida** | Trust Factor e honras sempre internos; nenhuma contagem, selo ou ranking público. |

---

## 9. Métricas

**[D]** Medir:

| Métrica | Leitura |
|---|---|
| Partidas com submissão | Adoção da tela pós-partida. |
| Honras por partida | Distribuição entre 0, 1 e 2. |
| Taxa de “Pular” | Se o gesto faz sentido ou vira obrigação. |
| Honras recebidas por pessoa | Concentração e possível painel de popularidade. |
| Cap de partida/semana atingido | Calibração dos valores propostos. |
| Delta efetivo no Trust Factor | Impacto real, não só intenção. |
| Retenção pós-partida | Se o gesto melhora a experiência. |
| Denúncias/abuso ligadas à honra | Necessidade de revisão ou moderação. |

---

## 10. Questões abertas (PROPOSED)

**[PROPOSED]** Nada abaixo está decidido; não implementar como se estivesse.

| # | Questão | Estado |
|---|---|---|
| 1 | Confirmar a janela de 48 h como definitiva ou ajustar a duração. | **PROPOSED** |
| 2 | Confirmar o cap semanal de +6 em 7 dias e a calibração de +1/+2. | **PROPOSED** |

---

## 11. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- tabela `match_honors` nem registro de submissão;
- evento `honor_received` no Trust Factor;
- endpoints `POST`/`GET /matches/{id}/honors`;
- tela pós-partida, seleção, contador, “Honrar” e “Pular”;
- estados de enviado, pulado, offline e janela fechada.

O Trust Factor continua exatamente como na ADR 0041 até a implementação. Por
decisão, **não há contador público, selo ou ranking de honras**.

---

## 12. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| Quem pode honrar? | Participantes de partida `FINALIZED`, com presença confirmada. |
| Quem pode ser honrado? | Colegas e adversários da mesma partida; nunca a si mesmo. |
| Quantas honras? | **0 a 2** por partida, em um único tipo. |
| Precisa escolher alguém? | **Não**; “Pular” vale zero. |
| Pode editar depois? | **Não**; submissão única. |
| Quando fecha? | **48 h** após o fim da partida (default; duração PROPOSED). |
| O que muda? | Trust Factor, com +1 por honra, +2 por partida, +6 em 7 dias e teto 100 (valores propostos). |
| Pode reduzir o score? | **Não.** |
| Muda MMR/ranking? | **Não.** |
| Tem ranking de honra? | **Não.** |
| É comprável? | **Não.** |
| Mostra Trust Factor? | **Não.** Honras ficam internas, sem contador público, selo ou ranking. |
| Está implementado? | **Não. PLANNED** para backend e app. |
