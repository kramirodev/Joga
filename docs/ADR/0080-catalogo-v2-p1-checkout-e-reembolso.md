# ADR 0080 — Catálogo v2 P1: checkout, ativação e reembolso proporcional

- **Status:** **Aprovado e implementado no P1 (2026-11-28); superfície atrás de
  flag (`catalog_v2_enabled`, desligada por padrão).** Jurídico (CDC × reembolso
  proporcional) e fiscal seguem pendentes, como na ADR 0079. O P1 é **backend**:
  app e painel ainda não consomem a entrega.
- **Data:** 2026-11-28
- **Decisores:** responsável pelo produto (direção da ADR 0079) e equipe técnica
  (contrato, idempotência e limites do P1).
- **Relaciona:** ADR 0079 (catálogo 20/40/70 e passe separado — direção e
  preços), ADR 0094 (piloto de assinatura, preservado), ADR 0048 (Mercado Pago
  como PSP do protótipo), ADR 0049 (ledger de dupla entrada e receita), ADR
  0037 (reembolso e conciliação), ADR 0078 (IP hash em auditoria), ADR 0068
  (NFS-e, fora do P1).
- **Não substitui:** a ADR 0079 continua sendo a decisão de produto; a ADR 0094
  continua valendo para o piloto (`/me/pass`). Esta ADR registra **como o P1
  implementou** a direção da 0079 e o que ficou fora.
- **Fontes:** `backend/app/api/v1/catalog_v2.py`,
  `backend/app/modules/catalog_v2/{checkout,pricing,refund,seed,service}.py`,
  `backend/app/modules/payments/{adapter,purchase}.py`,
  `backend/app/modules/ledger/flow.py`,
  `backend/migrations/versions/e5b9c2f7d3a8_catalog_v2_p1_checkout.py`.
- **Migração:** `e5b9c2f7d3a8` (revises `f4c8a1e6b2d7`).

## Contexto

A ADR 0079 aprovou a direção — três planos mensais (20/40/70), passe de
temporada separado, assinatura em 1x, passe em 1x/3x, 6x fora e reembolso
proporcional ao não usado por decisão do dono — com implementação faseada. O
P1 é a primeira fase: o **backend** do catálogo, do checkout, da ativação e do
reembolso.

O que já existia antes do P1:

- o piloto da ADR 0094 em `/me/pass`, com `pass_plans`, `pass_subscriptions` e
  `pass_deliveries`;
- `purchase_payments` com `kind` limitado a `ticket_pack` e `pass`, Pix pela
  Orders API do Mercado Pago e ledger de dupla entrada;
- aceite de termos por contexto (`signup`, `credit_purchase`, `pass_purchase`,
  `booking_ceiling`);
- idempotência de requisição, webhook assinado e conciliação de cobrança.

O P1 não podia alterar o piloto nem prometer recorrência, app ou painel. Por
isso a superfície nova nasce **atrás de flag**, com preço vindo do banco,
ativação só por confirmação do PSP e reembolso reversível por configuração.

## Decisão

### 1. Superfície atrás de flags

1. `catalog_v2_enabled` é **falsa por padrão**. Com ela desligada, **todos** os
   endpoints do catálogo v2 respondem **404** (`not_found`), nunca 403: a rota
   não existe para o cliente. **Desvio conhecido no deploy:** com sessão
   autenticada a rota devolve 404; **sem sessão**, o auth roda antes do guard e
   devolve **401**. Não afeta o fallback do app, que chama autenticado; o guard
   deve virar dependency de router (pendência).
2. O piloto `/me/pass` permanece intacto; as duas superfícies coexistem.
3. `catalog_v2_refund_enabled` é **verdadeira por padrão** e é a chave de
   reversão do reembolso proporcional. Desligada, o `POST .../refund` responde
   **409 `refund_disabled`** e a cotação devolve `refund_enabled=false` com
   `eligible=false` e `unavailable_reason="refund_disabled"`.
4. O contrato informa `catalog_version=1` (`CATALOG_CONTRACT_VERSION`) e
   `refund_enabled` no `GET /me/catalog`.
5. `catalog_v2_card_back_url` configura a URL de retorno do Checkout Pro.
   Vazia, a preference é criada sem `back_urls` (ambiente local/teste).

### 2. Endpoints

Prefixo `/me/catalog`, autenticação obrigatória. Recurso de outro usuário
responde **404** (`not_found`), não 403.

| Método | Caminho | Efeito |
|---|---|---|
| GET | `/me/catalog` | Planos, passe, meios/parcelas, `refund_enabled`, assinatura e passe correntes |
| POST | `/me/catalog/subscriptions` | Cria assinatura **pendente** e abre Pix ou preference de cartão |
| GET | `/me/catalog/subscriptions/{id}` | Estado da assinatura, ciclos e cobrança |
| POST | `/me/catalog/subscriptions/{id}/sync` | Consulta o PSP e aplica o status |
| GET | `/me/catalog/subscriptions/{id}/receipt` | Comprovante **interno** (não fiscal) |
| GET | `/me/catalog/subscriptions/{id}/refund/quote` | Cotação sem efeitos |
| POST | `/me/catalog/subscriptions/{id}/refund` | Reembolso proporcional com consentimento |
| POST | `/me/catalog/season-passes` | Cria o passe **pendente**; Pix, cartão 1x ou 3x |
| GET | `/me/catalog/season-passes/{id}` | Estado do passe e uso dos tickets |
| POST | `/me/catalog/season-passes/{id}/sync` | Consulta o PSP e aplica o status |
| GET | `/me/catalog/season-passes/{id}/receipt` | Comprovante **interno** (não fiscal) |
| GET | `/me/catalog/season-passes/{id}/refund/quote` | Cotação sem efeitos |
| POST | `/me/catalog/season-passes/{id}/refund` | Reembolso proporcional com consentimento |

Códigos de erro relevantes: `404 not_found`; `409 already_active`,
`payment_required`, `receipt_not_available`, `refund_disabled`,
`refund_pending`, `refund_failed`, `refund_not_allowed`, `conflict`,
`idempotency_conflict`, `idempotency_in_progress`, `terms_not_approved`;
`422 invalid_payment`, `payer_email_required`, `confirmation_required`,
`terms_not_accepted`, `invalid_idempotency_key`; `503 psp_unavailable`.

### 3. Preço: sempre do banco

1. O cliente envia **apenas** `plan_code`/`product_code`, `payment_method`
   (`pix` ou `card`), `installments` e, opcionalmente, `terms_version_id`.
   **Nunca envia valor.**
2. O backend resolve o preço em `catalog_v2_prices` por produto, meio,
   parcelas e `catalog_version` (`quote_for_product` → `CatalogV2Price`). O
   preço gravado é a autoridade, não um cálculo do request.
3. O preço é congelado no contrato em `price_snapshot` (produto, meio, parcelas,
   valor, valor unitário, taxa e versão do catálogo) no momento da compra.
4. O gross-up é calculado **no servidor**, por meio e parcelamento:
   `P_cartão = P_pix ÷ (1 − s − 0,5%)`, arredondado para cima, com
   `s = 0,99%` (Pix), `4,99%` (cartão 1x) e `9,05%` (cartão 3x); os 0,5% são
   provisão de chargeback. Na assinatura o gross-up é por ticket e multiplicado
   pela franquia; no passe, sobre o total.
5. Parcelas: assinatura **somente 1x**; passe **1x ou 3x**; **6x é recusado em
   qualquer produto** no servidor (`invalid_payment`), não apenas escondido no
   app. Pix é sempre à vista.
6. Tabela publicada no P1 (centavos, por versão de catálogo):

| Produto | Pix | Cartão 1x | Cartão 3x |
|---|---:|---:|---:|
| Assinatura 20 | 6.800 | 7.200 | — |
| Assinatura 40 | 12.800 | 13.560 | — |
| Assinatura 70 | 21.700 | 23.030 | — |
| Passe de temporada | 4.250 | 4.497 | 4.699 (3× 1.566 + 1.567) |

7. `POST` de compra aceita `Idempotency-Key` opcional (até 120 caracteres). A
   chave é escopada por usuário e pelo hash do payload; a repetição devolve a
   **mesma resposta** sem nova cobrança, e payload diferente na mesma chave
   responde `409 idempotency_conflict`.

### 4. Pix e cartão

1. **Pix** reutiliza o adapter existente (`open_charge` →
   `create_pix_charge`). O Mercado Pago exige e-mail do pagador; ausente,
   responde `422 payer_email_required`. O valor devolvido pelo PSP precisa ser
   igual ao registrado, senão a cobrança é recusada.
2. **Cartão** usa o **Checkout Pro**: o backend cria uma *preference*
   (`create_checkout_preference`) com `items`, `external_reference`,
   `payment_methods.installments` e `back_urls` opcionais, e guarda apenas
   `preference_id` e `init_point`.
3. `init_point` é exposto como `checkout_url` na resposta; o número de cartão e
   o CVV são digitados **no domínio do PSP** e **nunca passam pelo backend nem
   são armazenados**.
4. A assinatura abre a preference com `installments_max=1`; o passe abre com
   `installments_max` igual às parcelas pedidas (1 ou 3).
5. O `GET` do catálogo informa os meios/parcelas aceitos
   (`card.subscription=[1]`, `card.season_pass=[1,3]`), e a resposta de compra
   devolve `payment.status`, `amount_cents`, `pix` e `checkout_url`.

### 5. Ativação idempotente

1. A compra cria o contrato **pendente**; nada é entregue antes da confirmação
   do PSP.
2. A confirmação chega por **webhook** ou por **`sync`**; ambos procuram a
   cobrança por `provider_order_id`, `provider_payment_id` ou
   `external_reference` (`<kind>:<uuid>`) e aplicam o status.
3. `PAID` ativa; `REFUNDED` revoga. Repetir webhook ou `sync` **não entrega nem
   lança de novo**: a concessão de tickets usa chave de idempotência
   determinística e o ledger usa chave por referência/período.
4. **Assinatura:** `months=1`, um ciclo (`month_index=1`), tickets iguais à
   franquia do plano, validade até o fim do ciclo.
5. **Passe:** vigência de **3 meses**, entrega **uma vez** os
   `tickets_included` do produto (6 no seed) e não renova.
6. Os tickets usam `ref_type` próprios: `catalog_v2_cycle` (ciclo da
   assinatura) e `catalog_v2_pass` (entrega do passe).
7. Ledger de dupla entrada: venda → caixa (PSP) contra **receita diferida**;
   disponibilização → receita diferida contra receita; reembolso → receita
   diferida contra caixa. A assinatura reconhece o mês na ativação; o passe
   reconhece **1/3** na ativação (`period_index=1`).
8. O **recibo** é interno, emitido só com pagamento confirmado; não é documento
   fiscal.
9. A assinatura e o passe são **entitlements distintos**: um não libera o
   outro.

### 6. Reembolso proporcional

1. **Cotação antes do consentimento.** `GET .../refund/quote` não cria linha e
   usa **o mesmo cálculo** do `POST`: os números exibidos são os que serão
   aplicados. Cotação de reembolso já `processed` devolve `status=processed` e
   `eligible=false`; `pending` devolve `status=pending`; `failed` volta como
   elegível para retentativa.
2. **Assinatura:** `não_usados × P_pago × (1 − s)`, com `P_pago` o valor
   unitário congelado no snapshot e `s` o custo do meio (`0,99%` Pix, `4,99%`
   cartão). A provisão de 0,5% **não** entra no cálculo.
3. **Passe:** `(meses_não_usados ÷ 3) × R$ 42,50 − tickets_resgatados × R$ 2,50
   − taxa_do_meio`, com piso em zero e `s` de 9,05% quando pago em 3x.
4. **Valores congelados.** A linha em `catalog_v2_refunds` guarda bruto, taxa,
   dedução, líquido, motivo, hash do IP de consentimento e status. A `unique`
   por `(kind, reference_id)` garante **um reembolso por contrato**.
5. **Idempotência e retentativa.** A linha é inserida em savepoint; a violação
   da `unique` reaproveita a linha concorrente, sem segundo estorno.
   - `processed`: repetir devolve o **mesmo** resultado, sem novo estorno.
   - `failed`: a retentativa ocorre na **mesma linha**, com os valores
     congelados.
   - `pending`: responde **409 `refund_pending`** e **não** há conciliação
     automática nesta fase; a resolução é manual (limitação deliberada).
6. `POST` exige `confirm=true` (senão `422 confirmation_required`) e motivo de
   3 a 200 caracteres, com a flag de reembolso ligada.
7. Liquidação: se o líquido for zero, o reembolso é marcado `processed` sem
   chamada ao PSP; se for maior que o valor pago, é recusado
   (`refund_not_allowed`). O estorno usa `provider_payment_id`; sem ele, o PSP
   fica indisponível (`503`).
8. Efeitos no contrato: assinatura fica `refunded`, ciclos `scheduled`/
   `delivered` viram `cancelled`, o lote de tickets restante é zerado e o
   ledger lança o líquido. O passe segue a mesma lógica na entrega.
9. **Auditoria:** cada pedido, bloqueio e retentativa grava evento
   `catalog_v2.{kind}.refund|refund_blocked|refund_retry` com valores, meio,
   parcelas, consentimento e **hash do IP** (nunca o IP cru). O commit do
   evento sobrevive ao 409 de `pending`/`failed`.
10. O reembolso é **reversível por flag** (`catalog_v2_refund_enabled`), como
    exige a decisão do dono registrada na ADR 0079 §6.

### 7. Migração e contexto legal

1. A migração `e5b9c2f7d3a8` é **aditiva e reversível**:
   - cria `catalog_v2_refunds` com `unique (kind, reference_id)`, checks de
     `kind`/`status`, valores não negativos e índices por usuário/data e status;
   - adiciona `purchase_payments.checkout_url` (URL hospedada, nunca dado de
     cartão);
   - amplia a constraint de `purchase_payments.kind` para
     `catalog_v2_subscription` e `catalog_v2_season_pass` (coluna para 24);
   - amplia `ledger_transactions.ref_type` de 20 para 40;
   - inclui o contexto `catalog_v2_purchase` na constraint de
     `terms_acceptances`.
2. O `POST` de compra exige aceite de termos no contexto
   `catalog_v2_purchase`, com IP hash; sem contexto de IP e com termos
   aprovados, responde `400 terms_context_unavailable`.
3. Nenhuma linha existente é reescrita e o piloto (`pass`/`ticket_pack`)
   continua válido no upgrade e no downgrade.

### 8. Fora do P1 (explícito)

- **Recorrência/card-on-file:** o cartão do P1 é uma compra avulsa de um mês via
  Checkout Pro; não há cobrança automática do mês seguinte.
- **Ciclos 2 e 3 e reconhecimento dos períodos restantes do passe:** o schema
  prevê, mas o P1 não tem job/serviço que os entregue ou reconheça.
- **App e painel:** não consomem a entrega.
- **Conciliação automática** de refund `pending`.
- **NFS-e** do catálogo v2.

## Consequências

### Positivas

- Preço, parcelamento e recusa de 6x ficam no servidor; o app não calcula nem
  envia valor.
- O backend não toca em dado de cartão: Checkout Pro mantém o número e o CVV no
  domínio do PSP.
- Ativação, tickets e ledger são idempotentes por webhook e por `sync`.
- O reembolso nasce com cotação, valores congelados, unique por contrato e
  trilha de auditoria — e pode ser desligado por configuração.
- A migração é aditiva e o piloto da ADR 0094 não muda.

### Negativas e riscos

| # | Risco | Gravidade | Impacto | Mitigação |
|---|---|---|---|---|
| 1 | Reembolso proporcional × CDC art. 49 | Alta | Reclamação/ação; a regra não tem aprovação jurídica | Flag reversível, cotação e consentimento explícitos, auditoria; parecer pendente |
| 2 | Refund `pending` sem conciliação | Média | Dinheiro estornado no PSP e contrato ainda ativo (ou o inverso) | 409 + auditoria; conciliação manual; evoluir para rotina |
| 3 | Cartão sem recorrência | Média | Assinatura de 1 mês não renova sozinha; churn silencioso | Decisão do dono + contrato do MP antes de ligar recorrência |
| 4 | Checkout Pro com `installments_max=3` | Média | O comprador escolhe 1x ou 3x no PSP; o preço de tabela é o de 3x, então a taxa real pode divergir do preço | Conciliar meio/parcelas reais; decidir se trava a escolha |
| 5 | Receita diferida do passe incompleta no P1 | Média | Só 1/3 reconhecido na ativação; 2/3 ficam em receita diferida sem job | Fechar reconhecimento por período na fase seguinte |
| 6 | Reembolso da assinatura olha o último ciclo | Baixa | Com mais de um ciclo, o cálculo precisaria somar ciclos | P1 entrega um ciclo; revisar junto com a recorrência |
| 7 | Fiscal/NFS-e ausentes | Alta | Autuação e imposto acumulado | Provisionar; parecer e emissão antes de escalar |

### Critérios de aceite e evidência de gates

Critérios já verificados no P1:

1. Flag desligada → 404 com sessão autenticada (sem sessão, 401 do auth antes
   do guard); nunca 403.
2. Preço sempre do banco; `POST` sem valor; snapshot congelado.
3. Assinatura recusa parcela > 1; passe recusa parcela fora de 1/3; 6x recusado
   nos dois.
4. Webhook e `sync` repetidos não duplicam ciclo, tickets, passe ou lançamento.
5. Reembolso: cotação sem efeito, unique por contrato, retry de `failed` na
   mesma linha, `pending` em 409 e auditoria com IP hash.
6. Migração sobe e desce preservando o piloto.

Evidência de gates do P1: `pytest` **1388 passed**; `ruff check`,
`ruff format --check` e `mypy app` limpos; mobile **186 testes** e
`expo export` concluídos.

## Alternativas

1. **Cartão transparente (dados no backend).** Recusado: exigiria PCI e
   armazenamento de dado sensível; o Checkout Pro mantém o cartão no PSP.
2. **Recorrência já no P1.** Adiada: depende de decisão do dono e do contrato
   de card-on-file do Mercado Pago, que a ADR 0079 condiciona.
3. **Reembolso só por atendimento, sem endpoint.** Recusado: a decisão do dono
   na ADR 0079 §6 manda a regra proporcional para o app; a cotação e o
   consentimento são a forma auditável de fazê-lo.
4. **Reembolso sem linha congelada, recalculando a cada chamada.** Recusado:
   valor exibido ao jogador mudaria entre cotação e execução; a linha única
   congela e impede segundo estorno.
5. **6x no passe.** Mantido fora, como na ADR 0079 §2; reabrir exige análise
   financeira nova.
6. **Reconhecer o passe inteiro como receita na compra.** Recusado: o passe é
   benefício de 3 meses; a receita é diferida (1/3 por período), ainda que o P1
   só reconheça o primeiro período.

## Pendências

| # | Pendência | Gravidade | Depende de |
|---|---|---|---|
| 1 | Recorrência/card-on-file do cartão: decidir se liga e sob qual contrato | **P0** | Dono + contrato/painel do Mercado Pago |
| 2 | Parecer jurídico: reembolso proporcional × CDC art. 49 | **P0** | Jurídico |
| 3 | Parecer fiscal: 6% sobre comissão × 15,5%, base e NFS-e | **P0** | Contador/advogado tributarista |
| 4 | Conciliação manual de refund `pending` e definição de rotina | **P0** | Operação + PSP |
| 5 | Checkout Pro em 3x não trava a escolha de parcelas; conciliar a parcela real | P1 | Produto + financeiro + MP |
| 6 | Reconhecimento dos períodos 2 e 3 do passe e entrega dos ciclos seguintes | P1 | Backend/worker de receita |
| 7 | App consumir `/me/catalog` (Pix, 1x/3x, cotação e consentimento) | P1 | App mobile |
| 8 | Painel consumir catálogo, receita diferida e reembolsos para conciliação | P1 | Painel/site |
| 9 | Guard da flag virar dependency de router para 404 mesmo sem sessão | P2 | Backend |
| 10 | Ajustar contrato do app (`docs/CONTRATO_RESERVAS_APP.md`) e documentação técnica | P2 | Documentação |
| 11 | Ligar a flag em ambiente controlado e definir critério de rollout | P2 | Operação |
