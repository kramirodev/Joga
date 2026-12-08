# ADR 0089 — Analytics de produto com outbox transacional

- **Status:** Aprovada em 2026-12-08. Implementação em andamento na lane de
  backend; `analytics_outbox` e worker ainda **não** estão no `main` em
  `07d1182`.
- **Data:** 2026-12-08
- **Decisores:** responsável pelo produto e equipe técnica.
- **Numeração:** 0089. Conferência em `docs/ADR/`: o maior número é 0088 e
  0089 estava livre; nenhum arquivo existente foi renumerado.
- **Relaciona:** [`../architecture/ANALYTICS.md`](../architecture/ANALYTICS.md)
  (contrato da instrumentação), [ADR 0078](0078-observabilidade-logs-auditoria-e-retencao-de-ip.md)
  (logs, auditoria e retenção de IP), `backend/app/modules/matchmaking/`,
  `backend/app/modules/closed_lobbies/`, `mobile/src/screens/queue.tsx` e
  [`../ESPECIFICACAO_DADOS_FINANCEIROS.md`](../ESPECIFICACAO_DADOS_FINANCEIROS.md).
- **Substitui:** nenhuma ADR. Complementa a ADR 0078: as trilhas operacionais
  não respondem ao funil de produto.

## Contexto

O produto precisa medir **funil e liquidez**: quantas entradas entram na fila,
quantas casam, quantas cancelam ou expiram, onde a formação de lobby trava e
qual o efeito de cada mudança. Hoje não há instrumentação de produto; as trilhas
de `log_events`, `security_events` e `audit_logs` da ADR 0078 são operacionais e
não respondem a essas perguntas.

O caminho óbvio — o app enviar o evento — não serve como fonte. O app fica
offline, repete requisições, roda versões diferentes e não conhece a transição
autoritativa; um "sucesso" vindo do cliente pode ser falso, duplicado ou
perdido. A regra do repositório já é clara: fato de domínio é do servidor, e o
app só expressa intenção.

A fila tem uma máquina de estados real (`waiting → matched | cancelled |
expired`, sem volta) e um mapa de eventos aprovado em 08/12/2026. O schema atual
não distingue `leave` de `replaced`/`expired` (falta `closed_at` +
`close_reason`), e o cancelamento de um lobby não altera a entrada `matched`.
Sem registrar esses fatos, o funil não fecha.

O destino é o **PostHog Free**, na região **US Cloud**. Isso impõe custo e
volume controlados, e privacidade: nenhum dado pessoal, texto de chat ou
coordenada precisa pode sair do banco para a ferramenta.

## Alternativas consideradas

1. **Evento síncrono na requisição.** Chamar o PostHog dentro da transação ou do
   handler. Descartado: perde o evento no rollback, acopla a latência da API a
   um serviço externo, duplica em retry e transforma indisponibilidade do
   PostHog em falha de produto.
2. **SDK mobile enviando o fato de domínio.** Descartado: o cliente não é
   autoridade, não vê a transição do servidor, pode estar offline/desatualizado
   e consegue inflar ou perder eventos. O SDK pode enviar intenção, nunca fato.
3. **Tabela de eventos sem outbox.** Gravar o evento e enviar depois sem
   outbox/worker. Descartado: não há retry, ordem, idempotência nem
   reconciliação; vira escrita dupla sem garantia.
4. **Kafka (ou fila externa).** Descartado: custo operacional e complexidade
   sem necessidade comprovada no MVP; o AGENTS exige evidência e ADR para
   adicionar essa infraestrutura.
5. **PostHog como fonte de verdade/receita.** Descartado: o dado canônico é o
   PostgreSQL e o ledger; PostHog serve a funil e leitura de produto.

## Decisão

1. **Outbox transacional.** Toda transição de domínio grava uma linha em
   `analytics_outbox` **na mesma transação** do fato. Se a outbox falhar, o fato
   não é confirmado; não existe evento sem fato. A tabela guarda `event_id`
   único, `event_name`, `distinct_id` (`user_id`), `properties` (jsonb),
   `occurred_at` do banco, `created_at`, `sent_at`, `attempts` e `last_error`.
2. **`event_id` determinístico.** Formato `<entidade>:<transição>` — por exemplo
   `entry_id:joined`, `lobby_id:created`, `entry_id:matched`. Nunca UUID
   aleatório por tentativa; reprocessar a mesma transição não cria segunda
   linha.
3. **`occurred_at` do banco.** `created_at`, `matched_at`, `closed_at` ou o
   `now` do servidor na transação. O relógio do cliente nunca entra. A ordem de
   leitura é `(occurred_at, id)`.
4. **Worker separado e idempotente.** Processo fora da API; lote configurável;
   `FOR UPDATE SKIP LOCKED`; `ORDER BY occurred_at, id`; envia ao PostHog,
   grava `sent_at` no sucesso e, no erro, incrementa `attempts`, grava
   `last_error` e mantém pendente. Retry com backoff; entrega at-least-once. Sem
   `POSTHOG_PROJECT_API_KEY`, o worker é **no-op** e a API continua.
5. **Catálogo P0 por entrada.** Nove eventos de servidor, na ordem do mapa
   aprovado: `queue_joined`, `queue_updated`, `queue_cancelled`,
   `queue_expired`, `queue_matched`, `lobby_created`, `match_created`,
   `lobby_cancelled` e `queue_match_invalidated`, com as propriedades mínimas do
   contrato. Regras: `matched` é terminal; expirar vem antes de casar; par
   preservado com nível/quadra alterados emite `queue_updated`, não
   `queue_joined`; lobby fechado AUTO casa com `via=closed_lobby` sem
   `lobby_created`.
6. **Lobby cancelado invalida o match da fila.** O cancelamento emite
   `lobby_cancelled` e, para cada entrada `matched` daquele lobby,
   `queue_match_invalidated`. A entrada continua `matched` no banco; o app deixa
   de listá-la e o funil registra a invalidação.
7. **Configuração por ambiente.** `POSTHOG_HOST` (US Cloud) e
   `POSTHOG_PROJECT_API_KEY` **write-only**, só no ambiente do worker. A chave
   nunca entra no bundle mobile, em log, em CSV ou no Git; `.env.example` só com
   placeholder.
8. **Privacidade.** `distinct_id` é o `user_id` interno. Proibido e-mail,
   telefone, CPF, nome, tag, chat, token, IP e coordenada precisa; `radius_km` e
   `region_bucket` são faixas. Sem autocapture, sem session replay e sem captura
   automática de tela. Receita **nunca** vem do PostHog.
9. **Migração de auditoria.** Adicionar `queue_entries.closed_at` e
   `close_reason` (`user_leave`, `replaced`, `expired`) para que
   `queue_cancelled`/`queue_expired` sejam auditáveis e reconciliáveis. A
   migração entra depois da `e3f4a5b6c7d8` para não criar dois heads.

## Consequências

- **Atraso eventual é aceitável.** O evento chega segundos ou minutos depois do
  fato; o analytics não serve para decisão em tempo real nem para bloquear
  fluxo.
- **Reconciliação diária.** PostgreSQL × PostHog por evento/dia; divergência
  acima de **2% é pipeline quebrado**, não correção de dado. A rotina gera CSV
  (`event_name`, contagens, delta) e alerta de volume/idade.
- **Dependência de migração.** Sem `closed_at`/`close_reason`, cancelados e
  expirados não têm contagem confiável; a migração é pré-requisito da
  reconciliação completa.
- **Sem PII.** O PostHog não é arquivo de dados; a retenção segue a política de
  privacidade e a ADR 0078, e o dado canônico continua no PostgreSQL.
- **Custo e volume.** O PostHog Free limita volume; só o P0 entra agora, em
  lote, e o worker evita chamadas por evento. O catálogo cresce por decisão, não
  por autocapture.
- **Acoplamento controlado.** A outbox é uma escrita local barata na mesma
  transação; o risco aceito é que uma falha nessa escrita derrube o fato — de
  propósito, para não existir evento sem fato.
- **O que ainda falta.** SDK mobile com `anonymous_id`/`session_id`, eventos de
  intenção P1, push receipts/deep link, as 6 famílias de insights no painel web
  e o ciclo da partida (bloco C).
