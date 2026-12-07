# Especificação de dados financeiros

- **Status:** especificação canônica. Parte do extrato analítico já está implementada; ver **Status atual** abaixo.
- **Data:** 2026-11-29 (status atualizado em 2026-12-07).
- **Objetivo:** garantir que, daqui a duas temporadas, seja possível responder
  quanto cada produto deu de margem, quanto custou o free tier, quanto o passe
  deixou de passivo e qual foi a conversão, sem reconstruir nada.
- **Regra:** todo dado financeiro é append-only, em centavos, com `occurred_at`
  e `recorded_at`, fuso `America/Sao_Paulo` na exibição e UTC no banco.

## Status atual (2026-12-07)

Esta seção atualiza o estado da especificação. As seções 1–6 continuam sendo a
referência canônica; onde houver conflito de ordem, vale a ordem deste status.

### Implementado e mergeado

- `finance_events` append-only, com a migração `fa1e2d3c4b5a`, RLS, `dedupe_key`
  único parcial e correção por novo evento (sem update/delete).
- `GET /api/v1/admin/finance/events` em JSON e CSV, restrito a platform admin,
  com filtros por tipo, período, usuário, referência e paginação.
- Emissores ativos: `payment.created`, `payment.approved`, `payment.failed`,
  `payment.refunded`, `ticket_lot.issued`, `ticket.consumed`,
  `pass.subscribed`, `pass.canceled`, `pass.refunded`, `claim.granted` e
  `venue.released`.
- Deduplicação por `dedupe_key` e `metadata` redigida, sem PII.

**Ainda não emitidos**, embora o schema aceite o tipo: `chargeback.opened`,
`chargeback.decided`, `pass.renewed`, `xp.capped` e `season.closed`.

### Pendente, nesta ordem

A ordem abaixo é a prioridade de execução: 1 é o próximo item.

| # | Item | O que falta |
|---:|---|---|
| **1** | `payment_fees` | Campos `payment_id`, `method`, `installments`, `psp_fee_cents`, `psp_fee_rate_bps`, `net_amount_cents`, `settlement_date` e `fee_source`; extrair do Mercado Pago `fee_details`, `net_received_amount` e `money_release_date`; simulador determinístico; `payment.approved` passa a levar `method`, `installments`, `psp_fee_cents`, `net_amount_cents`, `settlement_date` e `fee_source`. |
| 2 | `chargebacks` | Campos `payment_id`, `opened_at`, `reason_code`, `amount_cents`, `outcome`, `evidence_ref` e `decided_at`; eventos `chargeback.opened` e `chargeback.decided`. |
| 3 | Metadata v1 | Schema versionado por `event_type` (`schema_version`), com chaves obrigatórias por evento, em vez de metadata livre. |
| 4 | Eventos faltantes | Emitir `pass.renewed`, `chargeback.*`, `xp.capped` e `season.closed` com os dados da §3. |
| 5 | Papel `finance_read`/serviço | Papel de leitura financeira separado do platform admin e credencial de serviço para exportação, sem ampliar o poder de escrita. |
| 6 | Cursor | Paginação por `after_id`/`before_id` para exportação estável, sem depender de `offset`. |
| 7 | CSV mensal imutável | Fechamento mensal imutável; **não há CSV diário**. |
| 8 | Critério de aceite | `receita − psp_fee − custo de quadra − reembolsos − chargebacks = ledger`, conferido no fechamento. |
| 9 | Privacidade e retenção | Nos eventos financeiros, só `user_id`; 5 anos para pagamento/fiscal; 2 temporadas para ticket/XP; nunca e-mail, CPF, telefone, nome ou chat. |

### Lacunas de modelo

- **Reembolso parcial:** `payment_refunds` aceita `PARTIAL`, mas o fluxo não
  existe.
- **`kind = 'plan'`:** planos 12/24/48/72 ainda não são um tipo de compra
  distinto de pacote e passe.
- **Origem do lote:** faltam `season_id`, `track`, `track_level`, `claim_id` e
  `unit_cost_cents` em `ticket_lots`.
- **`season_rules`:** faltam `daily_xp_cap`, `free_tickets_enabled`,
  `pass_track_window_days`, `free_track_window_days`, `ticket_cost_cents` e
  `tax_rate_bps`.
- **`xp_daily`:** falta a agregação diária com `xp_earned` e `cap_hit`.
- **`finance_monthly`:** falta o snapshot mensal imutável.
- **`season.closed`:** falta o evento com os agregados do fechamento.

A ordem original da §6 é histórica; a ordem vigente é a da tabela acima.

---

## 1. O que já existe e precisa estar correto

Não criar de novo. Estas tabelas já cobrem o núcleo:

| Tabela | Uso financeiro |
|---|---|
| `ledger_accounts`, `ledger_transactions`, `ledger_entries` | Dupla entrada, imutável. É a fonte contábil. |
| `purchase_payments` | Cobrança de pacote e passe, `kind` e `reference_id` |
| `payment_events`, `psp_webhook_events` | Histórico do PSP e idempotência |
| `payment_refunds` | Reembolso por cobrança |
| `ticket_lots` | Lote de tickets, `source`, `period`, `unit_price_cents`, `remaining` |
| `ticket_ledger`, `ticket_lot_consumptions` | Emissão e consumo, idempotentes |
| `pricing_bands`, `pricing_band_tickets` | Tabela 2D, o mapa quadra para tickets |
| `pass_subscriptions`, `pass_deliveries` | Assinatura e entrega mensal |
| `seasons`, `season_track_levels` | Temporada, trilha free e pass, `free_tickets` por nível |
| `season_claims`, `xp_events`, `mission_progress` | Progresso e recompensa |
| `bookings`, `venue_releases` | Custo real da quadra e repasse |
| `fiscal_documents` | Intenção fiscal |

O que precisa estar preenchido e hoje pode estar vazio: `bookings.venue_price_cents`
(custo real da quadra), `venue_releases.amount_cents` e `paid_at`, e
`ticket_lots.period` em todo lote de passe.

## 2. Lacunas a adicionar

### 2.1 Taxa do PSP por cobrança

`purchase_payments` guarda o valor, não o custo do meio. Sem isso, a margem por
método é estimativa para sempre.

Campos (tabela nova `payment_fees` ou colunas em `purchase_payments`):

| Campo | Tipo | Por quê |
|---|---|---|
| `payment_id` | UUID | Liga à cobrança |
| `method` | `pix`, `credit_card`, `boleto` | Margem por método |
| `installments` | smallint | 1, 3 |
| `psp_fee_cents` | int | Custo real cobrado pelo PSP |
| `psp_fee_rate_bps` | int | Taxa em pontos-base, para auditar reajuste |
| `net_amount_cents` | int | O que entrou de fato |
| `settlement_date` | date | Na hora, 14 dias, 30 dias |
| `fee_source` | `webhook`, `statement`, `manual` | Confiança do número |
| `raw` | jsonb | Payload do PSP, sem PII |

O núcleo do Mercado Pago devolve a taxa no detalhe do pagamento. Guardar o
payload permite recalcular quando a tabela mudar.

### 2.2 Planos mensais como tipo de compra

`purchase_payments.kind` aceita só `ticket_pack` e `pass`. Os planos 12/24/48/72
precisam de `kind = 'plan'` e de `pricing_bands` versionado. Sem isso, plano e
pacote ficam indistinguíveis no relatório.

### 2.3 Origem da recompensa no lote

`ticket_lots.source` já separa `free_level`, `pass`, `purchase`, `admin`,
`refund`. Falta saber **qual nível e qual temporada** geraram o lote.

Campos: `season_id`, `track` (`free`/`pass`), `track_level`, `claim_id`.

Sem isso, o custo do free tier só é estimável por data, não por nível.

### 2.4 Regras da temporada

`seasons` tem `track_version`, mas não as regras que mudam o custo:

| Campo | Exemplo |
|---|---|
| `daily_xp_cap` | XP máximo por dia |
| `free_tickets_enabled` | `false` nas temporadas 1 e 2 |
| `pass_track_window_days` | 75 |
| `free_track_window_days` | 69 |
| `ticket_cost_cents` | 250, a premissa de custo da quadra |
| `tax_rate_bps` | 1550, versionada |

Temporadas 1 e 2: `free_tickets_enabled = false` e `free_tickets = 0` em todos
os níveis da trilha free. Registrar a flag evita comparar coortes incomparáveis.

### 2.5 XP diário e hardcap

`xp_events` é append-only e suficiente para reconstruir. Para medir o cap sem
varrer tudo, uma view ou tabela `xp_daily`: `user_id`, `season_id`, `date`,
`xp_earned`, `cap_hit` (bool).

`cap_hit` é a prova de que o jogador bateu no teto e a evidência de que o track
não podia ser concluído mais rápido.

### 2.6 Contestação de cartão

`financial_disputes` é disputa de fornecedor, não chargeback. Criar
`chargebacks`: `payment_id`, `opened_at`, `reason_code`, `amount_cents`,
`outcome` (`won`, `lost`, `pending`), `evidence_ref`, `decided_at`.

Sem isso, o custo de contestação some do P&L.

### 2.7 Reembolso parcial

`payment_refunds` aceita `PARTIAL` no schema, mas o fluxo não existe. A regra de
7 dias com consumo comprovado exige reembolso parcial. Implementar antes de
prometer a regra nos Termos.

### 2.8 Snapshot mensal

Tabela `finance_monthly`, imutável após fechamento:

`month`, `active_users`, `free_completers`, `paying_by_sku` (jsonb),
`revenue_cents`, `psp_fees_cents`, `court_cost_cents`, `refunds_cents`,
`chargebacks_cents`, `ticket_liability_cents`, `contribution_cents`,
`computed_at`, `formula_version`.

É o que sobrevive a mudança de schema e permite comparar temporadas.

## 3. Eventos que precisam ser registrados

Append-only, com `id`, `occurred_at`, `recorded_at`, `user_id`, `ref_type`,
`ref_id`, `amount_cents` quando houver valor.

| Evento | Dados |
|---|---|
| `payment.created` | método, parcelas, valor, sku |
| `payment.approved` | taxa, líquido, liquidação |
| `payment.failed` | motivo do PSP |
| `payment.refunded` | valor, motivo, consumo comprovado |
| `chargeback.opened` / `.decided` | valor, resultado, evidência |
| `ticket_lot.issued` | origem, temporada, nível, quantidade, custo unitário |
| `ticket.consumed` | lote, reserva, partida, quantidade, custo |
| `pass.subscribed` / `.renewed` / `.canceled` | plano, ciclo, motivo |
| `claim.granted` | temporada, trilha, nível, recompensa |
| `xp.capped` | dia, XP bruto, XP creditado |
| `venue.released` | reserva, valor, data do repasse |
| `season.closed` | temporada, agregados do fechamento |

## 4. Métricas que ficam calculáveis

Com o acima, estas contas deixam de ser estimativa:

1. Contribuição por produto e por temporada, por método de pagamento.
2. Custo real do free tier: tickets concedidos por nível vezes custo da quadra.
3. Completion do track e correlação com conversão.
4. Mix de planos e teto de free que o mix paga.
5. Passivo de tickets não conquistados, dia a dia.
6. Exposição de reembolso nos 7 dias, por consumo comprovado.
7. Custo real da quadra por ticket, contra a premissa de R$ 2,50.
8. Chargeback por método e por safra.
9. Margem do passe por método: Pix, 1x, 3x, 30 dias.

## 5. Privacidade e retenção

- CPF, telefone, e-mail e nome nunca entram em evento analítico. Só `user_id`.
- `payer_email` fica em `purchase_payments` por necessidade do PSP, fora do
  extrato analítico.
- CPF fiscal continua cifrado em `fiscal_document_takers`, como já está.
- Retenção: evento de pagamento e fiscal por 5 anos; agregado mensal sem prazo;
  ticket e XP por 2 temporadas, depois agregado.

## 6. Ordem de implementação

1. `payment_fees` e `kind = 'plan'` (sem isso, nenhuma margem é real).
2. `ticket_lots` com temporada, trilha e nível (sem isso, o free tier não fecha).
3. `season_rules` com cap e janela das trilhas (sem isso, o pacing não é auditável).
4. Reembolso parcial e `chargebacks` (sem isso, a política dos 7 dias não tem lastro).
5. `xp_daily` e `finance_monthly` (sem isso, a análise depende de varredura).

Os quatro primeiros são pré-requisito para a temporada 3, quando o free tier
começa a distribuir ticket. O quinto pode entrar no fechamento da temporada 3.
