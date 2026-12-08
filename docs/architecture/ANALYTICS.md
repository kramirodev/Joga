---
title: Analytics de produto
status: PLANNED_CONFIRMED
domain: architecture
verified_against: 07d1182
verified_at: 2026-12-08
code_paths:
  - backend/app/modules/matchmaking/
  - backend/app/modules/closed_lobbies/
  - mobile/src/screens/queue.tsx
adr_refs: [ADR-0078]
supersedes: []
---

# Analytics de produto

Instrumentação de produto via **PostHog**: fatos de domínio são gravados pelo servidor em uma
outbox transacional e enviados por um worker idempotente. O app só emite **intenção** e erro
de UX; nunca é fonte autoritativa. Receita **nunca** vem do PostHog.

**Fonte:** decisão do dono + mapa de eventos aprovado em 08/12/2026. **Estado:**
`PLANNED_CONFIRMED` — a lane de backend implementa `analytics_outbox`, worker e eventos P0.
No `main` em `07d1182` ainda não existe `analytics_outbox` nem worker de analytics.

---

## 1. Princípio

- **Fato de domínio = servidor.** Entrou na fila, casou, criou lobby, criou partida, cancelou
  ou expirou: quem sabe é o PostgreSQL, na transação do fato.
- **App = intenção/erro.** O app pode registrar que abriu a tela, tentou enviar ou recebeu
  erro. Não existe evento de "sucesso" vindo do app; sucesso é derivado do fato de servidor.
- **Mesma transação.** O evento de servidor é escrito na outbox **na mesma transação** do
  fato. Se a outbox falhar, o fato não é confirmado; não há evento sem fato.
- **PostHog não é autoridade.** Vale para funil, retenção e leitura de produto. Divergência
  com o banco é pipeline quebrado, nunca correção de dado.
- **Receita não vem do PostHog.** Valor pago, taxa, reembolso e repasse vêm do ledger e da
  especificação financeira (`../ESPECIFICACAO_DADOS_FINANCEIROS.md`). PostHog pode receber,
  no máximo, um marcador de funil; nunca o valor financeiro oficial.

---

## 2. Outbox e worker

### 2.1 Tabela `analytics_outbox`

| Campo | Tipo | Regra |
|---|---|---|
| `id` | uuid | PK; desempate da ordem. |
| `event_id` | text | **único**; chave de idempotência da transição. |
| `event_name` | text | Nome do catálogo (§3). |
| `distinct_id` | uuid | `user_id` interno. |
| `properties` | jsonb | Só o allowlist da §4. |
| `occurred_at` | timestamptz | Timestamp do **banco** na transição. Nunca relógio do cliente. |
| `created_at` | timestamptz | `now()` do banco. |
| `sent_at` | timestamptz | `NULL` enquanto pendente; preenchido no envio bem-sucedido. |
| `attempts` | int | Começa em 0; incrementa a cada falha. |
| `last_error` | text | Última falha, sanitizada; `NULL` quando não há. |

Índices:

- Parcial em `(occurred_at, id) WHERE sent_at IS NULL` — leitura do worker na ordem.
- `(event_name, occurred_at)` — reconciliação e diagnóstico.

### 2.2 Regras de escrita

- `event_id` = `<entidade>:<transição>` (`entry_id:joined`, `lobby_id:created`, …), **estável**
  no retry. Nunca UUID aleatório por tentativa.
- `occurred_at` = timestamp do banco na transição (`created_at`, `matched_at`, `closed_at` ou
  o `now` do servidor na própria transação).
- Uma requisição pode gerar **N eventos**; a outbox preserva a ordem por `(occurred_at, id)`.
- O `event_id` único é a garantia local: reprocessar a transição não cria segunda linha.

### 2.3 Worker

- Lote configurável; lê `sent_at IS NULL` com `ORDER BY occurred_at, id` e
  `FOR UPDATE SKIP LOCKED` para permitir mais de um worker.
- Envia em lote ao PostHog; sucesso grava `sent_at`; falha incrementa `attempts`, grava
  `last_error` e **mantém pendente** (nada é descartado).
- Retry com backoff entre ciclos; evento antigo pendente entra no alerta de volume/idade (§5).
- Entrega **at-least-once**: o `event_id` vai no payload para deduplicação quando o destino
  suportar; o que escapar é detectado na reconciliação.
- Sem `POSTHOG_PROJECT_API_KEY`, o worker é **no-op**: registra uma linha de diagnóstico e não
  falha o processo nem a API.

---

## 3. Catálogo P0

P0 é o funil da fila e do lobby: eventos de fila são **por entrada**; eventos de lobby e
partida são por id do recurso. O ciclo da partida e a intenção do app ficam para a próxima
etapa (§6). Os 9 eventos P0 são:

| Evento | Quando | Propriedades mínimas | `event_id` |
|---|---|---|---|
| `queue_joined` | entrada criada como `waiting` | `entry_id`, `format_id`, `mode`, `level`, `court_preference`, `radius_km`, `region_bucket` | `entry_id:joined` |
| `queue_updated` | par preservado com nível/quadra alterados | `entry_id`, `changed[]` (`level`, `court_preference`) | `entry_id:updated:<hash>` |
| `queue_cancelled` | `waiting → cancelled` | `entry_id`, `reason` (`user_leave` ou `replaced`) | `entry_id:cancelled` |
| `queue_expired` | `waiting → expired` | `entry_id`, `waited_seconds` | `entry_id:expired` |
| `queue_matched` | `waiting → matched` | `entry_id`, `match_id` (se houver), `lobby_id`/`closed_lobby_id`, `via` (`new_lobby` ou `closed_lobby`), `waited_seconds` | `entry_id:matched` |
| `lobby_created` | lobby de matchmaking criado | `lobby_id`, `format_id`, `mode`, `size`, `origin=matchmaking` | `lobby_id:created` |
| `match_created` | partida do lobby de matchmaking criada | `match_id`, `lobby_id`, `format_id`, `mode`, `participants` | `match_id:created` |
| `lobby_cancelled` | lobby cancelado | `lobby_id`, `reason`, `had_match` | `lobby_id:cancelled` |
| `queue_match_invalidated` | lobby de uma entrada `matched` foi cancelado | `entry_id`, `lobby_id`, `match_id` (se houver), `reason` | `entry_id:match_invalidated` |

`distinct_id` é sempre o `user_id`: nas entradas, o dono da entrada; em `lobby_created`,
`match_created` e `lobby_cancelled`, o `user_id` do primeiro participante que compôs o lobby.
`waited_seconds` = `matched_at`/`closed_at` − `created_at`; em `queue_updated`, `<hash>` é o
hash estável dos campos alterados, não do payload inteiro. `match_created` cobre a partida do
fluxo de matchmaking; o ciclo do lobby fechado entra no bloco C (§6).

### 3.1 Ordem

- **PUT da fila:** `queue_cancelled` (saídas) → `queue_updated` (preservadas) →
  `queue_joined` (novas).
- **Worker:** `queue_expired` (todas) → `queue_matched` via lobby fechado →
  `lobby_created` → `match_created`.
- **Ciclo do lobby:** `queue_matched` por entrada → `lobby_created` → `match_created` uma vez.
- **Cancelamento do lobby:** `lobby_cancelled` e, para cada entrada `matched` daquele lobby,
  `queue_match_invalidated`.

### 3.2 Regras

- **`matched` é terminal.** Nunca emitir `queue_cancelled`/`queue_expired` depois de
  `queue_matched` para a mesma entrada.
- **Expirar antes de casar.** Entrada expirada no mesmo ciclo **não** pode emitir
  `queue_matched`.
- **Replace preservado não é join novo.** Par mantido (mesma linha/`id`/`created_at`) com
  nível ou quadra alterados emite `queue_updated`; `queue_joined` só para linha nova.
- **Lobby fechado AUTO:** preenche a vaga e emite `queue_matched` com `via=closed_lobby`; não
  emite `lobby_created` (o lobby já existia).
- **Lobby cancelado não muda `queue_entries.status`.** A entrada continua `matched`; o app
  deixa de listá-la e o funil recebe `queue_match_invalidated`.
- **`queue_updated`** só existe para par preservado; não é um novo `queue_joined`.
- **Dependência de schema:** `queue_cancelled.reason` e `queue_expired` auditáveis exigem
  `queue_entries.closed_at` + `close_reason` (`user_leave`, `replaced`, `expired`), migração
  aprovada em 08/12 e ainda ausente no `main` (`07d1182`). A migração entra depois da
  `e3f4a5b6c7d8` para não criar dois heads.

---

## 4. Privacidade

- **`distinct_id` = `user_id`** (UUID interno). Nada de e-mail, telefone, CPF, nome, tag.
- **Permitido:** ids internos, enums, contagens, durações, `radius_km`, `region_bucket`,
  timestamps e versões de formato.
- **Proibido:** e-mail, telefone, CPF, nome, tag, conteúdo de chat, token, IP, coordenada
  precisa e texto livre.
- `radius_km` e `region_bucket` são faixas, não a posição do jogador. `center_lat`/`center_lng`
  nunca saem do banco para o PostHog.
- **Sem autocapture, sem session replay** e sem captura automática de toque/tela no projeto.
  Só eventos nomeados do catálogo.
- PostHog **não** é arquivo de dados: a retenção segue a política de privacidade
  (`../PRIVACIDADE_CPF_E_RETENCAO.md`) e a ADR 0078; o dado canônico continua no PostgreSQL.
- Um evento com campo fora do allowlist é bug de instrumentação, não "propriedade extra".

---

## 5. Configuração e operação

### 5.1 Variáveis

| Variável | Uso |
|---|---|
| `POSTHOG_HOST` | Host de ingestão da **US Cloud** (ex.: `https://us.i.posthog.com`). |
| `POSTHOG_PROJECT_API_KEY` | Chave de projeto **write-only** (ingestão), só no ambiente do worker. |

- A chave nunca entra no bundle mobile, em log, em CSV ou no Git. `.env.example` só com
  placeholder.
- O worker não sobe envio sem as duas variáveis; a API continua funcionando (no-op).
- A chave do SDK mobile futuro também é write-only; nunca uma chave pessoal/admin.

### 5.2 Reconciliação diária (PostgreSQL × PostHog)

| Evento | Fonte no PostgreSQL |
|---|---|
| `queue_joined` | `queue_entries` criadas no dia (`created_at`). |
| `queue_matched` | entradas `matched` com `matched_at` no dia. |
| `queue_expired` | entradas `expired` com `closed_at`/`expires_at` no dia. |
| `queue_cancelled` | entradas `cancelled` com `closed_at` no dia. |
| `lobby_created` | `lobbies` com `origin='matchmaking'` criados no dia. |
| `match_created` | partidas de lobbies `origin='matchmaking'` criadas no dia. |
| `lobby_cancelled` | lobbies cancelados no dia. |
| `queue_match_invalidated` | entradas `matched` cujo lobby foi cancelado. |
| `queue_updated` | sem contagem direta; conferir por amostra/referência (não pode exceder joins preservados). |

- Rotina **diária**: conta por evento/dia nos dois lados e compara.
- **Divergência > 2% = pipeline quebrado**, não correção de dado. Abre alerta e mantém o
  PostgreSQL como verdade.
- **Alerta de volume e de idade:** ausência de eventos, queda abrupta contra a mediana dos
  últimos dias e evento pendente antigo; limiares configuráveis.
- **CSV diário:** `event_name, count_postgres, count_posthog, delta_pct`; guardado para
  auditoria. Nenhum PII no CSV.

---

## 6. O que falta

- **SDK mobile** com wrapper próprio (`anonymous_id` e `session_id`), sem autocapture/replay.
  Os eventos de intenção do app (`queue_screen_viewed`, `queue_selection_step_completed`,
  `queue_submit_attempted`, `queue_submit_failed`) são **P1** e não autoritativos;
  `queue_submit_succeeded` não existe.
- **Push receipts e deep link** (atribuição de retorno).
- **Insights no painel web:** as 6 famílias de leitura ainda sem definição de produto.
- **Ciclo da partida (bloco C):** `match_confirmed`, `check_in_completed`, `match_finalized`,
  `no_show` — mesma cadeia, depois do P0.
- **Migração `closed_at`/`close_reason`** em `queue_entries` (aprovada em 08/12) antes da
  reconciliação de cancelados/expirados.
- **Backend no `main`:** `analytics_outbox` e worker ainda não existem em `07d1182`.

---

## 7. Critérios de aceite

- [ ] Evento de servidor e fato commitam/rollbackam juntos; não existe evento sem fato.
- [ ] `event_id` é único e estável no retry; reprocessar não duplica.
- [ ] A ordem de leitura é `(occurred_at, id)`; o worker não inverte a ordem.
- [ ] `matched` é terminal: nenhum `queue_cancelled`/`queue_expired` depois dele.
- [ ] Entrada expirada no ciclo não emite `queue_matched`.
- [ ] Replace preservado emite `queue_updated`, nunca `queue_joined`.
- [ ] Lobby cancelado emite `lobby_cancelled` e `queue_match_invalidated` por entrada.
- [ ] Worker sem chave é no-op; com chave, grava `sent_at`, `attempts` e `last_error`.
- [ ] `distinct_id` é o `user_id`; nenhum campo fora do allowlist chega ao PostHog.
- [ ] Receita, quando existir no funil, não vem do PostHog.
- [ ] Reconciliação diária roda, gera CSV e alerta acima de 2%.
- [ ] A chave não aparece em log, bundle, CSV ou Git.
- [ ] Testes cobrem: rollback, retry idempotente, concorrência de worker, ordem terminal,
      replace preservado, no-op sem chave e divergência de reconciliação.

---

## 8. O que NÃO se faz

- Não usar PostHog como fonte de receita, saldo, partida, rating ou fila.
- Não aceitar "sucesso" de fila/lobby/partida vindo do app.
- Não emitir evento de servidor em callback do cliente ou fora da transação.
- Não usar `event_id` aleatório, relógio do cliente ou UUID novo no retry.
- Não emitir `queue_cancelled`/`queue_expired` depois de `queue_matched`.
- Não instrumentar PII, texto livre, chat, token, IP ou coordenada precisa.
- Não ligar autocapture, session replay ou captura automática de tela.
- Não chamar o PostHog de forma síncrona no caminho da requisição.
- Não "corrigir" dado no PostHog para bater com o banco; corrigir o pipeline.
- Não fazer backfill inventando eventos: replay é da outbox, com `event_id` estável.

---

## 9. Referências

- [`../OBSERVABILIDADE.md`](../OBSERVABILIDADE.md) — logs, segurança e auditoria (trilhas
  separadas do analytics).
- [`../ADR/0078-observabilidade-logs-auditoria-e-retencao-de-ip.md`](../ADR/0078-observabilidade-logs-auditoria-e-retencao-de-ip.md)
  — retenção e IP.
- [`../PRIVACIDADE_CPF_E_RETENCAO.md`](../PRIVACIDADE_CPF_E_RETENCAO.md) — PII e retenção.
- [`../ESPECIFICACAO_DADOS_FINANCEIROS.md`](../ESPECIFICACAO_DADOS_FINANCEIROS.md) — receita
  canônica no ledger.
- [`../PENDENCIAS.md`](../PENDENCIAS.md) — fila de implementação.
- Código de origem dos eventos: `backend/app/modules/matchmaking/models.py`,
  `backend/app/modules/matchmaking/service.py`,
  `backend/app/modules/closed_lobbies/service.py`, `mobile/src/screens/queue.tsx`.
