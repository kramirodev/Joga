# ADR 0083 — Cota solidária em lobby fechado

- **Status:** Aprovada como decisão de produto em 2026-12-07. **Implementação
  PLANNED:** o backend e o app ainda não têm oferta de cota solidária; nada
  desta ADR está implementado.
- **Data:** 2026-12-07
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0083**. Conferência em `docs/ADR/`:
  o maior número é 0082 e **0083 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0081 §2.6 (rateio em tickets da fase 2B2), ADR 0082
  (chaves de lobby e criação gratuita), ADR 0039 (cancelamento, substituição e
  ausência), ADR 0049 (tickets e tabela 2D), ADR 0056 (enquete de quadra),
  `docs/PENDENCIAS.md` e `PLANS.md`.
- **Substitui, no que conflitar:** nada. Esta ADR **complementa** o rateio da
  ADR 0081 §2.6/2B2 com a oferta voluntária de cota; não altera o split
  `OWNER_100`/`OWNER_50`/`ALL`, a quadra, o consumo no settle nem as chaves da
  ADR 0082.

---

## 1. Contexto

### 1.1 O rateio atual (2B2)

**[F]** A ADR 0081 §2.6 define três modos de pagamento da quadra: `OWNER_100`
(o dono paga tudo), `OWNER_50` (o dono paga metade e o restante é dividido) e
`ALL` (divisão entre todos). A fase 2B2 implementou o rateio em tickets por
participante, com consumo no settle e kick de quem não paga.

**[F]** Hoje a cota de cada participante é fixa pelo modo escolhido na criação.
Não existe forma de um participante pagar **mais** do que a própria cota para
aliviar os demais sem trocar o modo do lobby.

### 1.2 O problema: quem quer ajudar não tem onde ofertar

**[D]** Em um grupo fechado é comum uma pessoa querer cobrir parte da conta —
porque convidou, porque pode, ou porque quer destravar a partida. O rateio
atual só permite mudar o modo inteiro (100/50/todos), o que é grosseiro e exige
renegociar a criação.

**[D]** O desconto precisa ser **público e imediato**: os outros participantes
não deveriam precisar aceitar uma oferta para serem beneficiados. Negociar
aceite transformaria um gesto simples em uma fila de aprovações.

**[D]** No beta não há dinheiro real: a cota solidária é paga **somente em
tickets**, com o mesmo saldo e o mesmo consumo do rateio da ADR 0081.

---

## 2. Decisão

### 2.1 Oferta de cota solidária

**[D]**

- **Qualquer participante**, inclusive o dono, pode oferecer cobrir **X% do
  custo total** do lobby.
- A oferta é feita em **passos de 5%** (ex.: 5%, 10%, 15%…). O percentual é
  sempre sobre o **custo total** da quadra, não sobre a cota individual.
- O valor extra é **somado à cota do patrocinador** e **abatido das cotas dos
  outros participantes**, proporcionalmente à cota base de cada um. O split
  `OWNER_100`/`OWNER_50`/`ALL` continua sendo a base; a oferta só desloca
  quem paga quanto.
- **Não há aceite** dos demais. A oferta vale na hora, é pública e aparece como
  badge **“patrocina X%”** na linha do patrocinador.
- **Vários patrocinadores** são permitidos no mesmo lobby, desde que nenhuma
  cota fique negativa e o total ofertado não ultrapasse **100% das cotas
  alheias** (§2.2).
- **Beta sem dinheiro:** a oferta é liquidada em tickets; não há Pix, crédito
  em reais, transferência entre contas ou compra de cota.

### 2.2 Regra e cálculo

Notação:

- `C` = custo total da quadra, em tickets;
- `b_i` = cota base do participante `i` pelo split da 2B2, com `Σ b_i = C`;
- `q_i` = cota final corrente do participante `i`, também com `Σ q_i = C`;
- `s` = patrocinador; `A` = valor efetivo da oferta em tickets;
- `x` = percentual ofertado sobre `C`, em passo de 5%.

Para uma oferta de `x%`:

1. `A = x% × C`.
2. O **cap** da oferta é a soma das cotas correntes dos demais:
   `A_max = Σ_{i≠s} q_i`. Nenhuma cota pode ficar negativa, então
   `A = min(A, A_max)`.
3. A cota do patrocinador sobe: `q_s = q_s + A`.
4. Cada demais participante tem desconto proporcional à cota base:
   `d_i = A × b_i / Σ_{j≠s} b_j`. Se a soma das cotas base alheias for zero,
   o desconto usa as cotas correntes como peso; se todas também forem zero, a
   oferta não tem efeito.
5. Se `d_i` ultrapassar `q_i`, a cota para em zero e a **sobra é
   redistribuída** entre os demais que ainda têm cota, na mesma proporção,
   até `A` ser totalmente absorvido ou todas as cotas alheias zerarem.
6. O total continua `Σ q_i = C`; sobras de arredondamento em tickets inteiros
   são redistribuídas para fechar o total.

**[D]** O percentual é sobre o custo total, então **mudança de preço da quadra
recalcula o valor em tickets** da oferta. O hold é ajustado junto (§2.4).

**[D]** Ofertas são aplicadas em sequência, na ordem em que forem registradas.
Cada uma enxerga as cotas correntes; o cap de 100% das cotas alheias vale para
o conjunto. Oferta que não cabe é limitada ao cap ou recusada com motivo
estável. Se uma oferta posterior **zerar a cota de um patrocinador anterior**,
a oferta anterior é anulada, o hold é liberado e o badge é removido: ninguém
paga por uma cota que virou zero.

#### Exemplo numérico

Quadra de **120 tickets**, quatro participantes, split `ALL` (cota base de 30
cada). Antes de qualquer oferta: A = 30, B = 30, C = 30, D = 30.

| Passo | Oferta | Efeito | Cotas finais |
|---|---|---:|---|
| 1 | A oferece **20%** | 20% de 120 = **24 tickets**; B, C e D dão 8 cada | A **54**, B **22**, C **22**, D **22** |
| 2 | B oferece **10%** | 10% de 120 = **12 tickets**; A, C e D dão 4 cada | A **50**, B **34**, C **18**, D **18** |

Total sempre **120**. A fica com o badge “patrocina 20%” e B com “patrocina
10%”. Se A quisesse cobrir todo o resto depois do passo 1, o cap seria
`22 + 22 + 22 = 66` tickets (55% de 120); A chegaria a 120 e os demais a zero,
sem cota negativa.

### 2.3 Interação com o split da 2B2

**[D]** A oferta **não troca o `payment_split`**; ela incide sobre as cotas que
o split gerou.

| Split | Cota base | Efeito da oferta |
|---|---|---|
| `OWNER_100` | Dono 100%; demais 0% | Só oferta de **não dono** tem efeito: desconta do dono. Oferta do dono só tem efeito se algum não dono já tiver cota corrente (desconta dela); sem isso, não há o que descontar. |
| `OWNER_50` | Dono 50%; demais dividem 50% | Oferta do dono desconta os demais até o cap de 50% das cotas alheias. Oferta de não dono desconta o dono e os outros não donos na proporção da cota base. |
| `ALL` | Todos dividem igualmente | Oferta desconta todos os demais na proporção da cota base. |

**[D]** Em qualquer split, a cota final do patrocinador é **cota base +
ofertas próprias − descontos recebidos**, e a soma das cotas finais continua
100% do custo. O patrocinador pode acumular mais de uma oferta; o badge mostra
o total efetivo que ele patrocina.

### 2.4 Saldo, hold e consumo

**[D]**

- Para ofertar, o patrocinador precisa de **saldo de tickets suficiente para a
  cota que passará a pagar** — a cota corrente mais o extra da oferta, já
  considerando os descontos recebidos e as demais ofertas ativas.
- O **valor extra** da oferta fica **reservado (hold)**, não consumido. A cota
  base continua apenas verificada, como na 2B2.
- O **consumo acontece no settle**, junto com todos: cada participante paga a
  própria cota final; o hold do patrocinador é aplicado ao valor devido. Se um
  recálculo reduzir a cota do patrocinador abaixo do valor em hold, o excedente
  é liberado.
- Se o saldo cair entre a oferta e o settle, valem as regras da 2B2: o
  participante é convidado a completar o saldo e, se não pagar, é removido
  (kick) e a vaga é liberada. A oferta do removido é anulada e as cotas são
  recalculadas (§2.5).

### 2.5 Retirada, cancelamento, kick e substituto

**[D]**

- O patrocinador pode **retirar a oferta até o início do fechamento** do
  rateio. Depois disso, a oferta **trava** e só o settle/kick altera cotas.
- Retirar a oferta **devolve o hold** e recalcula as cotas dos demais para
  cima, restaurando a base.
- **Cancelar o lobby** antes do consumo devolve todos os holds; nenhum ticket
  é consumido.
- **Kick ou saída do patrocinador** anula a oferta dele, devolve o hold e
  recalcula as cotas. O **substituto** que ocupar a vaga entra com a cota base
  da vaga e as ofertas ativas são reaplicadas sobre a nova composição.
- Se um **beneficiado** sair ou for removido, a cota dele volta ao bolo e as
  ofertas ativas são recalculadas; o substituto segue a mesma regra.

### 2.6 Travas

**[D]** Oferta e retirada só são aceitas enquanto o lobby está em rateio
aberto. No **início do fechamento**, as ofertas ficam travadas; a partir daí
não há nova oferta nem retirada, apenas o settle, o kick e a substituição
previstos na 2B2.

---

## 3. Alternativas consideradas

### 3.1 Manter o rateio rígido e exigir troca de modo

**Descartada.** Trocar `OWNER_100`/`OWNER_50`/`ALL` para ajustar quanto uma
pessoa paga é grosseiro, exige refazer a criação e não permite que só uma
pessoa ajude sem mudar o desenho inteiro.

### 3.2 Exigir aceite dos demais para a oferta valer

**Descartada.** O desconto é um benefício; exigir aceite cria atrito e uma
fila de aprovações em um gesto que deveria ser imediato. A oferta é pública e
aplicada na hora.

### 3.3 Oferta em valor absoluto de tickets

**Descartada.** Se o preço da quadra mudar, o valor absoluto deixa de
corresponder ao percentual prometido e abre espaço para erro de cobrança. A
oferta percentual acompanha o custo.

### 3.4 Patrocinador paga tudo e cobra dos outros fora da plataforma

**Descartada.** O beta não tem dinheiro real nem transferência entre contas;
qualquer acerto externo fica fora do produto e não é suportado.

---

## 4. Consequências

### 4.1 Produto

- O rateio deixa de ser só uma escolha de modo: cada participante pode ajustar
  voluntariamente quanto paga.
- O desconto é visível e imediato, com badge e prévia antes de confirmar.
- O dono ganha leitura do total patrocinado e do que falta cobrir.
- A cota solidária não muda o direito de jogar nem a vaga; só o valor devido.

### 4.2 Backend

- Novo registro de ofertas por lobby/participante, com percentual efetivo,
  status e vínculo com o hold.
- Recálculo transacional das cotas a cada oferta, retirada, kick, saída,
  substituição e mudança de preço.
- Hold no ledger/lote de tickets, separado do consumo, com liberação e
  aplicação no settle.
- Eventos append-only para auditoria.
- Nenhum serviço de pagamento novo: o settle continua o da ADR 0081.

### 4.3 App e painel

- App: linha por participante, ação de oferta, prévia, badge, hold e erros da
  §5.
- Painel web: **fora do escopo desta rodada**; leitura para suporte pode vir
  depois.

### 4.4 Documentação

- Esta ADR complementa a ADR 0081 §2.6/2B2 e dialoga com as chaves da ADR
  0082, sem reescrevê-las.

---

## 5. UX

**PLANNED.** O dono está desenhando a referência visual; o contrato de conteúdo
é o abaixo.

### 5.1 Linha por participante

**[D]** O rateio mostra, para cada participante:

- **cota base** vinda do split;
- **desconto** recebido (ou “—”);
- **cota final** a pagar;
- badge **“patrocina X%”** quando a pessoa tem oferta ativa;
- estado do hold: reservado, consumido, devolvido ou anulado.

### 5.2 Ação “Oferecer pagar mais”

**[D]** Na própria linha, o participante abre a oferta com:

- seletor em **passos de 5%**, com o impacto em tickets;
- **prévia** das cotas finais de todos antes de confirmar;
- saldo disponível, valor que ficará em **hold** e nova cota final;
- CTA **“Confirmar oferta · reservar X tickets”**;
- texto explícito de que **os outros não precisam aceitar** e de que a oferta
  pode ser retirada até o fechamento.

### 5.3 Badge e resumo do dono

**[D]** O badge **“patrocina X%”** aparece no detalhe e no rateio. O dono vê um
resumo com total patrocinado, patrocinadores ativos, holds e saldo restante a
cobrir.

### 5.4 Erros e estados

**[D]** Cobrir: saldo insuficiente para a cota final, oferta acima do cap,
participante que não está no lobby, rateio fechado/travado, passo inválido,
preço alterado com necessidade de nova confirmação, oferta retirada, oferta
anulada por kick/saída, hold devolvido, erro de rede, claro/escuro.

---

## 6. Backend (PLANNED)

### 6.1 Modelo

**[D]** Esboço:

- tabela de **ofertas** por lobby (`closed_lobby_share_offers`): `id`,
  `lobby_id`, `user_id`, percentual solicitado e efetivo, valor em tickets,
  status (`ACTIVE`, `WITHDRAWN`, `VOIDED`), `created_at`, `withdrawn_at`,
  vínculo com o hold;
- **hold** no mecanismo de tickets já usado pelo rateio, com valor separado do
  consumo;
- cotas finais derivadas e persistidas no rateio/settlement existente;
- eventos **append-only**: `share_offer.created`, `share_offer.capped`,
  `share_offer.withdrawn`, `share_offer.voided`, `share_recalculated`,
  `share_hold.released`, `share_consumed`.

### 6.2 Endpoints e transação

- `POST /closed-lobbies/{id}/share-offers` — cria/atualiza a oferta do
  participante autenticado, com percentual em passo de 5%.
- `DELETE /closed-lobbies/{id}/share-offers/{offer_id}` — retira a oferta
  antes do fechamento e libera o hold.
- `GET /closed-lobbies/{id}/settlement` (já existente na 2B2) passa a expor
  cota base, desconto, cota final e badges.
- Recálculo, cap, hold e eventos acontecem na **mesma transação**, com lock no
  lobby/rateio e idempotência por requisição.
- **Sem endpoint de compra** de cota ou de transferência de tickets.

**[D]** Até a implementação, o rateio da 2B2 continua exatamente como está.

---

## 7. Métricas

**[D]** Medir:

| Métrica | Leitura |
|---|---|
| Lobbies com oferta | Adoção da cota solidária. |
| % do custo coberto | Quanto o mecanismo alivia o rateio. |
| Patrocinadores por lobby | Distribuição e concentração. |
| Holds criados/liberados/consumidos | Saúde da reserva. |
| Retiradas e anulações | Atrito e efeito de kick/saída. |
| Falhas de saldo no settle | Risco de patrocinador quebrado. |
| Preenchimento e cancelamento | Se a oferta melhora a conclusão do lobby. |
| Cota final média | Efeito no bolso dos participantes. |

---

## 8. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| **Patrocinador quebrado** | Hold do extra; revalidar o saldo no fechamento e no settle; se faltar, aplica kick/remanejamento da 2B2 e recalcula a oferta. |
| **Lobby cancelado** | Liberar todos os holds; nenhum ticket consumido. |
| **Mudança de preço** | Oferta percentual acompanha o custo; recalcular valor e hold; se o saldo não cobrir, travar o fechamento e pedir ajuste. |
| **Farm ou conluio** | Tickets não são transferíveis nem sacáveis; monitorar pares recorrentes, usar o limite de lobby ativo da ADR 0082 e revisar padrões. |
| **Patrocinador sai ou é removido** | Anular a oferta, devolver o hold, recalcular cotas e reaplicar no substituto. |
| **Confusão por não haver aceite** | Badge público, prévia e texto explícito de que o desconto é imediato. |
| **Desconto acima do pretendido** | Cap de 100% das cotas alheias, passos de 5% e resumo auditável. |

---

## 9. Questões abertas (PROPOSED)

**[PROPOSED]** Nada abaixo está decidido; não implementar como se estivesse.

| # | Questão | Estado |
|---|---|---|
| 1 | Teto por pessoa: limitar a oferta a um percentual máximo ou deixar só o cap mecânico das cotas alheias. | **PROPOSED** |
| 2 | Passo: manter o default de 5% ou adotar outra granularidade na beta. | **PROPOSED** |
| 3 | Quantos patrocinadores simultâneos permitir por lobby, além do cap de 100%. | **PROPOSED** |

---

## 10. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- oferta de cota solidária, retirada ou badge;
- hold do valor extra no rateio;
- recálculo por oferta, kick, saída, substituto ou mudança de preço;
- prévia, resumo do dono e estados da §5;
- eventos `share_*` e endpoints de oferta.

O rateio da 2B2 continua como está até a implementação.

---

## 11. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| Quem pode ofertar? | Qualquer participante, inclusive o dono. |
| Quanto? | X% do custo total, em passos de 5%, até o cap das cotas alheias. |
| Para onde vai o extra? | Soma à cota do patrocinador e abate os demais proporcionalmente à cota base. |
| Precisa de aceite? | **Não**; o desconto é imediato e público, com badge. |
| Pode haver vários patrocinadores? | **Sim**, até 100% das cotas alheias. |
| Como paga? | Tickets; o extra fica em hold e é consumido no settle. |
| Pode retirar? | Até o início do fechamento; depois trava. |
| E se o patrocinador sair ou for removido? | A oferta é anulada, o hold volta e as cotas são recalculadas; o substituto cobre a vaga. |
| Está implementado? | **Não. PLANNED** para backend e app. |
