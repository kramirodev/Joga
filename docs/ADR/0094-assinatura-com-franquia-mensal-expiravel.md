---
title: Assinatura mensal, trimestral e semestral com franquia expirável
status: PLANNED_CONFIRMED
domain: decisions
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: [ADR-0042, ADR-0043, ADR-0049, ADR-0079]
supersedes: []
decision_status: COMMITMENT
---

# ADR 0094 — Assinatura mensal, trimestral e semestral com franquia expirável

- **Status:** Aprovado como direção de produto em 2026-11-23. **Substituído em parte pela ADR 0079** (2026-11-28): o catálogo passou a 20/40/70 com três planos e passe separado, então os sete SKUs 20/40/60 e o 6x desta ADR deixaram de valer. A **mecânica de franquia mensal expirável**, o preço-piso, a ordem de consumo e a regra de reembolso continuam vigentes. Também substitui parcialmente a **ADR 0042 §3–§4** (pacotes e passe) e a **ADR 0043 §2** (tamanhos e preço do passe). Implementação pendente no backend, no app e no painel.
- **Numeração:** esta ADR ocupava `0070` e foi renumerada para **0094** em 2026-12-10; `0070` fica com o pedido de entrada em clã. Referências antigas a “ADR 0070” sobre assinatura apontam para cá.
- **Data:** 2026-11-23
- **Decisores:** responsável pelo produto e equipe técnica.
- **Relaciona:** ADR 0042 (ingresso e intermediação), ADR 0043 (temporada, trilha e customização), ADR 0049 (unidade de conta, preço em duas linhas e custódia), ADR 0055 (quadra pública gratuita), ADR 0040 (repasse), ADR 0079 (catálogo 20/40/70, que substitui em parte esta ADR).

## Contexto

A ADR 0042 definiu um ingresso de valor fixo com escada de pacotes (3 a R$ 3,70 · 10 a R$ 3,40 · 30 a R$ 3,20 · 50 a R$ 3,10) e a ADR 0043 definiu um passe trimestral de R$ 3,25 por ingresso. Os dois produtos coexistiam: o pacote era compra única de crédito que não expira; o passe era franquia mensal que não acumula.

A decisão de produto de 23/11/2026 é substituir os dois por **um único produto de assinatura**, com franquia mensal de tickets que expira, em três durações (mensal, trimestral e semestral) e três tamanhos de franquia. O objetivo declarado é comercial e psicológico: a franquia expirável cria urgência de uso e transforma tickets não consumidos em margem.

Três fatos precisam estar registrados porque condicionam toda a conta:

1. **A quadra recebe o valor cheio sempre.** O repasse é a cota da quadra, paga com os tickets dos jogadores e liberada apenas com a partida confirmada (`starts_at + 2h`, ADR 0040). Ticket não consumido não gera repasse e não gera custo de quadra.
2. **A JOGA não paga partida que não acontece.** O risco do modelo não é quadra vazia; é vender ticket abaixo da cota da quadra e cobrir a diferença com margem própria.
3. **A quadra tem custo marginal igual ao preço do slot.** Ao contrário de uma academia, não existe capacidade ociosa abundante: o horário de pico é escasso. O paralelo com o modelo de assinatura de academias vale apenas para horário ocioso, e não para sábado às 20h. O breakage aqui é margem da JOGA, não economia da quadra.

## Decisão

### 1. Faixa de preço do ticket

1. O ticket é vendido **entre R$ 3,00 e R$ 3,70**. R$ 3,00 é **piso absoluto**; R$ 3,70 é o teto histórico.
2. O piso não é derivado de custo: é a política de preço que garante o piso de margem **na célula de referência**. A R$ 3,00, o assinante que consome **100%** da franquia ainda deixa **10,5%** de margem líquida na célula de referência (5x5 econômica noturna) — acima do piso de 10% da ADR 0042 §5.4.
3. Abaixo de R$ 3,00 o piso de margem é furado no pior caso. Nenhum plano, promoção ou duração pode vender ticket abaixo de R$ 3,00.
4. O preço é fixo por plano e por ciclo. Não há preço dinâmico, desconto percentual por ingresso nem reajuste retroativo.
5. **O piso de 10% é verificado por faixa, não globalmente.** Na célula mais cara da tabela 2D (4x4 premium, 8 jogadores, 14 tickets por jogador, vaga de R$ 37,50), R$ 3,00 rende **6,8%** com 100% de uso. Para garantir 10% em todas as faixas, o piso teria de ser **R$ 3,09** (3,093 exato). A diferença fica registrada como pendência: recalibrar a tabela 2D da faixa premium ou aceitar 6,8% nela.

### 2. Fim dos pacotes fixos

1. **Não existe mais venda de pacote avulso** (3, 10, 30 ou 50 tickets). A escada de pacotes da ADR 0042 §3.7 deixa de ser catálogo.
2. Toda aquisição nova de tickets é **assinatura**.
3. Crédito comprado **antes** da vigência desta ADR mantém integralmente a regra da ADR 0049: **não expira** e não é convertido em franquia.
4. Os dois regimes coexistem enquanto houver saldo legado: lote `purchase` sem validade e lote `pass` com `period` mensal. A distinção já existe em `ticket_lots.source`.

### 3. Catálogo

Referência de partida: 5x5 econômica noturna, 6 tickets por jogador, vaga de R$ 15,00. Em quadra mais cara o mesmo ticket compra menos partidas.

| Plano | Tickets/mês | ≈ partidas/mês | R$/ticket | R$/mês | Ciclo | Total do ciclo |
|---|---:|---:|---:|---:|---:|---:|
| Mensal 20 | 20 | 3 | 3,40 | 68,00 | 1 mês | 68,00 |
| Mensal 40 | 40 | 6 | 3,20 | 128,00 | 1 mês | 128,00 |
| Mensal 60 | 60 | 10 | 3,10 | 186,00 | 1 mês | 186,00 |
| Trimestral 20 | 20 | 3 | 3,20 | 64,00 | 3 meses | 192,00 |
| Trimestral 40 | 40 | 6 | 3,10 | 124,00 | 3 meses | 372,00 |
| Trimestral 60 | 60 | 10 | 3,00 | 180,00 | 3 meses | 540,00 |
| **Semestral 40** | 40 | 6 | **3,00** | 120,00 | 6 meses | **720,00** |

1. Cada degrau de volume **ou** de duração desce um nível da escada. O mensal de 20 é o produto mais caro por ticket (R$ 3,40); o trimestral de 60 e o semestral de 40 são os mais baratos (R$ 3,00).
2. **Só existe um semestral**, de 40 tickets/mês. Ele é o produto de retenção e precisa ser o mais escolhido, não o mais caro.
3. O semestral pode ser cobrado **à vista (R$ 720,00)** ou em **6 parcelas de R$ 120,00**. O preço por ticket é o mesmo; a parcela existe para conversão, não para desconto.
4. O desconto máximo da assinatura sobre o pacote grande histórico (R$ 3,10) é **3,2%**; sobre o avulso (R$ 3,70), **18,9%**. A faixa não permite desconto maior.

### 4. Entrega e expiração

1. A franquia é **mensal**, entregue no início de cada mês do ciclo.
2. **A franquia não acumula.** O que não for consumido no mês **expira no fim daquele mês**.
3. O ciclo (1, 3 ou 6 meses) é o **contrato**, não a validade do lote. No fim do ciclo não sobra nada.
4. Foi **rejeitada** a validade de 3 meses por lote. Guardar três meses de franquia:
   - elimina o breakage, que é o motor econômico do produto;
   - concentra a demanda na última semana do ciclo;
   - permite consumir 3 meses de tickets em um mês, o que é fisicamente impossível para um jogador.
5. A entrega é sempre mensal, mesmo no semestral. Entrega adiantada recria o "passe como banco" que a ADR 0042 eliminou.

### 5. Consumo, devolução e intransferibilidade

1. Ordem de consumo: **primeiro a franquia do mês, depois tickets comprados legados, depois cortesia**.
2. O consumo ocorre na **confirmação da reserva**, não no check-in (ADR 0039/0042).
3. Reserva cancelada devolve o ticket para a **franquia do mês corrente**. Se o mês já virou, o ticket não se torna comprado nem transita para o mês seguinte.
4. Ticket de assinatura é **pessoal e intransferível**: sem presente, revenda, troca, saque ou conversão em saldo. A única exceção continua sendo o direito de arrependimento de 7 dias (CDC art. 49).
5. Quadra pública gratuita (ADR 0055) continua sem preço, sem consumo de ticket e sem lançamento financeiro.

### 6. Conta e margem

Contribuição mensal de um assinante, na célula de referência:

```text
contribuição = Q × (0,9261·P − 2,5167·u)
```

`Q` = franquia mensal, `P` = preço por ticket, `u` = fração da franquia consumida. O fator 0,9261 desconta PSP (0,99%), custódia (0,4%) e imposto (6%). O 2,5167 tem duas parcelas, na célula de referência: **2,35** é a cota da quadra (R$ 2,50) líquida do imposto de 6% sobre a parcela da quadra; **0,1667** é o custo fixo por partida (R$ 4,00) mais a provisão de cancelamento (R$ 0,60 por jogador), rateados nos 60 tickets de uma partida de 5x5. A forma equivalente, que vale para qualquer formato, é `0,9261·R − 0,94·V − F`, com `V` = valor da quadra consumida e `F` = custo fixo e cancelamento da partida.

Margem líquida sobre o valor da quadra:

| Preço/ticket | `u = 1,00` | `u = 0,90` | `u = 0,80` | `u = 0,70` |
|---:|---:|---:|---:|---:|
| R$ 3,70 | 36,4% | 51,6% | 70,7% | 95,1% |
| R$ 3,40 | 25,3% | 39,3% | 56,8% | 79,3% |
| R$ 3,20 | 17,9% | 31,0% | 47,5% | 68,7% |
| R$ 3,10 | 14,2% | 26,9% | 42,9% | 63,4% |
| **R$ 3,00** | **10,5%** | 22,8% | 38,2% | 58,1% |

Resultado por plano na célula de referência:

| Plano | Pior caso (uso 100%) | Caso esperado (uso 80%) |
|---|---:|---:|
| Mensal 20 | +R$ 12,64/mês | +R$ 22,71/mês |
| Mensal 40 | +R$ 17,87/mês | +R$ 38,00/mês |
| Mensal 60 | +R$ 21,25/mês | +R$ 51,45/mês |
| Trimestral 20 | +R$ 8,94/mês | +R$ 19,00/mês |
| Trimestral 40 | +R$ 14,17/mês | +R$ 34,30/mês |
| Trimestral 60 | +R$ 15,70/mês | +R$ 45,89/mês |
| Semestral 40 | +R$ 10,46/mês | +R$ 30,60/mês |

1. **Nenhum plano perde dinheiro em nenhum cenário de uso na célula de referência**, onde o pior caso é +10,5%. Na célula mais cara (4x4 premium), o pior caso cai para +6,8% — ainda positivo, mas abaixo do piso de 10% (ver §1.5).
2. O breakage **não financia desconto**: ele é lucro adicional. Esta é a diferença central em relação à hipótese descartada de vender ticket a R$ 2,50 e contar com não uso.
3. O piso de 10% é verificado **no pior caso**, não na média. A média serve para projeção, não para aprovar preço.
4. O semestral de 40 é o único plano exatamente no piso (10,5%). Isso é deliberado: ele compra retenção e caixa, não margem.

### 7. Cobrança, receita e passivo

1. A cobrança do ciclo é **evento de caixa, não receita**. O valor entra em `pass_deferred_revenue` e é reconhecido mês a mês em `pass_revenue`, conforme o mês é disponibilizado (ADR 0049 §9).
2. O semestral de R$ 720,00 deixa, no mês 1, **R$ 600,00 de obrigação** no balanço. O caixa antecipado é capital de giro, não lucro.
3. Nenhuma tabela nova é necessária: `pass_deferred_revenue` e `pass_revenue` já existem e já são usados pelo passe da ADR 0043.
4. Renovação é manual por Pix no MVP. Pix Automático continua fora do MVP (ADR 0042 §8.5).
5. Não há breakage contábil: ticket não consumido não é receita de crédito não usado. A receita do mês é a franquia disponibilizada; o custo é a quadra consumida. A diferença é margem, não "receita de expiração".

### 8. Reembolso

1. **7 dias do CDC:** reembolso integral em dinheiro, sem discussão.
2. **Depois de 7 dias:** não há reembolso em dinheiro. Meses **não disponibilizados** podem ser cancelados com devolução do valor correspondente; mês disponibilizado não é reembolsável.
3. O mês disponibilizado e não usado **não gera crédito, saldo nem reembolso**. É franquia vencida.
4. A regra depende de parecer jurídico sobre a caracterização de serviço continuado com franquia expirável (ver Pendências).

### 9. Temporada e benefícios

1. A assinatura dá acesso à **Temporada** (ADR 0043): trilha, cosméticos, estatísticas do passe, lobby privado e busca por CEP.
2. Ingressos grátis por nível continuam: **1 a cada 5 níveis no free** (até 6 por temporada) e **2 no assinante** (até 12), expirando no fim da temporada.
3. XP é igual para todos. Nenhuma vantagem competitiva é comprada.
4. A assinatura **não** entrega MMR, Trust Factor, prioridade de matchmaking ou resultado.

### 10. O que não muda

1. A quadra recebe o valor cheio e o repasse continua em `starts_at + 2h` (ADR 0040).
2. O valor do espaço não é receita do JOGA; a base de cálculo é a comissão (ADR 0042 §2.3, ADR 0049).
3. Dinheiro real continua bloqueado até os pareceres da ADR 0049 e a fase 14B.
4. Quadra pública continua gratuita e sem lançamento (ADR 0055).
5. Preço em duas linhas no checkout: valor do espaço + taxa de intermediação.

## Consequências

### Positivas

- Um único produto simplifica catálogo, comunicação e funil.
- O pior caso de margem é positivo por construção, então o breakage é upside e não muleta.
- A entrega mensal cria três (ou seis) momentos de engajamento em vez de um.
- O passivo é conhecido e já tem conta contábil; não há mecanismo novo de ledger.

### Negativas e riscos

- **Funil sem produto de entrada.** Sem pacote avulso, o jogador que quer jogar uma vez não tem o que comprar. O crédito de estreia cobre a primeira partida; a segunda já exige assinatura. É o maior risco comercial da decisão.
- **O plano só é racional para quem joga muito.** O assinante de 80% de uso paga mais por partida do que pagava no pacote. A assinatura vende opção, compromisso e Temporada, não desconto.
- **Seleção adversa.** Quem assina é quem joga. Se a base migrar para uso alto, a margem converge para o piso de 10,5% e o breakage desaparece.
- **Teto de preço rígido.** O desconto máximo é 3,2% sobre o pacote grande. Não há espaço para promoção agressiva dentro da faixa.
- **Receita de ticket não consumido é receita sem custo de quadra.** Isso muda a base tributária efetiva e a caracterização do serviço; depende de parecer.
- **Perda do produto de maior margem.** O avulso a R$ 3,70 rendia 36,4% no pior caso. Ele deixa de existir.

## Resumo da alteração

### Removido

| Item | Origem | Motivo |
|---|---|---|
| Pacotes fixos 3/10/30/50 a R$ 3,70/3,40/3,20/3,10 | ADR 0042 §3.7 | Substituídos por assinatura |
| Avulso de 3 tickets a R$ 3,70 | ADR 0042 §3.7 | Sem produto de entrada (ver Pendências) |
| Passe trimestral de 10/20/30/50 a R$ 3,25 | ADR 0043 §2 | Substituído pelo catálogo de 7 planos |
| Preço único de R$ 3,25 por ticket no passe | ADR 0043 §2.3 | Preço passa a variar por volume e duração, dentro de 3,00–3,70 |
| Regra "o passe custa mais que o pacote grande" | ADR 0043 §2.6 | A assinatura passa a ser a oferta mais barata, no piso de R$ 3,00 |
| Validade de 3 meses por lote de franquia | Hipótese descartada | Elimina o breakage e concentra demanda |

### Adicionado

| Item | Descrição |
|---|---|
| Piso absoluto de R$ 3,00 | Preço mínimo, calibrado no piso de 10% de margem a 100% de uso |
| Catálogo de 7 planos | 3 mensais, 3 trimestrais, 1 semestral, com preço por ticket decrescente |
| Regra de expiração mensal | Franquia não acumula e vence no fim do mês |
| Fórmula de contribuição | `Q × (0,9261·P − 2,5167·u)`, com piso verificado no pior caso |
| Verificação de margem no pior caso | Aprovação de preço exige margem positiva com `u = 1,00` |
| Parcelamento do semestral | 6× R$ 120,00 sem alterar o preço por ticket |
| Regra de reembolso pós-7-dias | Meses não disponibilizados devolvidos; mês disponibilizado não |
| Dupla vigência de lotes | `purchase` legado sem validade + `pass` com `period` mensal |

### Alterado

| Item | Antes | Depois |
|---|---|---|
| Papel do breakage | Financiava desconto (hipótese de R$ 2,50/ticket) | É lucro adicional; preço nunca abaixo de R$ 3,00 |
| Relação assinatura × pacote | Assinatura mais cara que o pacote | Assinatura é a oferta mais barata (R$ 3,00) |
| Entrega | Trimestre pago, três franquias mensais | Ciclo de 1, 3 ou 6 meses, sempre com entrega mensal |
| Escada de preço | 3,70 / 3,40 / 3,20 / 3,10 / 3,25 | 3,70 (teto) · 3,40 · 3,20 · 3,10 · 3,00 (piso) |
| Cobrança | Sempre única por trimestre | Única ou parcelada, mesmo preço por ticket |
| Fonte de receita | Comissão por reserva | Franquia de assinatura, com quadra consumida como custo |

## Pendências abertas

| # | Pendência | Gravidade | Observação |
|---|---|---|---|
| 1 | Manter ou não um produto de partida única | **P0** | Sem ele, o funil exige assinatura antes da segunda partida. Alternativa: "day pass" a R$ 3,70, acima da faixa da assinatura |
| 2 | Caracterização fiscal do ticket não consumido | **P0** | Receita sem custo de quadra pode ser serviço, não intermediação. Depende de parecer (ADR 0049) |
| 3 | Reembolso após 7 dias no ciclo semestral | **P0** | CDC e serviço continuado com franquia expirável. Depende de parecer |
| 4 | Medir `E[u]` no piloto | P1 | O semestral a R$ 3,00 é positivo em qualquer cenário, mas a margem cai a 6,8% na faixa premium e a projeção depende de `E[u]` real |
| 5 | Migração dos planos 10/20/30/50 @ R$ 3,25 | P1 | Assinaturas ativas precisam de regra de transição e comunicação |
| 6 | Piso de R$ 3,00 na faixa 4x4 premium | P1 | A R$ 3,00 a margem é 6,8% na célula mais cara. Recalibrar a tabela 2D (mais tickets por jogador) ou aceitar 6,8% nessa faixa |
| 7 | Renovação automática | P2 | Fora do MVP; renovação manual por Pix |
| 8 | Nome do produto | P2 | "Assinatura" no produto; `pass_*` permanece no código por compatibilidade |

## Impacto de implementação

- **Backend:** novo catálogo de planos (7 SKUs) e re-seed dos planos antigos; remover a criação de pacotes; manter leitura de lotes `purchase` legados sem validade; reutilizar `pass_deferred_revenue`/`pass_revenue`; garantir expiração por `period` mensal no job `expire_due`.
- **App:** tela de assinatura com as três durações, contador de expiração da franquia e aviso de vencimento; remover a loja de pacotes.
- **Painel:** receita por plano, uso (`u`) por coorte e breakage por ciclo; relatório de passivo diferido.
- **Dados:** nenhuma migração nova obrigatória para o catálogo; a migração de planos ativos depende da pendência 5.