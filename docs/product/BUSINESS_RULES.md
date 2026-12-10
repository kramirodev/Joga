---
title: Regras de negócio transversais
status: IMPLEMENTED
domain: product
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules
adr_refs: [ADR-0008, ADR-0023, ADR-0025, ADR-0039, ADR-0040, ADR-0041, ADR-0049, ADR-0065]
supersedes: []
---

# Regras de negócio transversais

Regras que atravessam mais de um módulo. O detalhe de implementação está nos paths
indicados; a decisão está na ADR.

## Rating e ranking

- Só o backend calcula e aplica MMR; nenhum cliente ou painel edita.
- Aplicação **uma vez** por partida/versão: lock na partida + `rating_events`
  `(match_id, user_id, algorithm_version)` único.
- Histórico é append-only; correções são eventos compensatórios.
- Casual não altera rating ranqueado; partida disputada não altera MMR.
- MMR bruto não é exposto ao jogador (divisão/progresso).
- Paths: `backend/app/modules/ratings/`, `backend/app/modules/matches/`,
  `backend/app/modules/results/`, `backend/scripts/apply_ratings.py`.
- ADR: 0025.

## Resultados e disputas

- Três resultados possíveis: equipe A, equipe B ou empate esportivo quando o formato permite.
- Janela de 10 min controlada pelo backend; quórum `ceil(elegíveis/2)`.
- Regra de 50%: abaixo finaliza; exatamente 50% abre segunda rodada de 5 min; acima abre disputa.
- Votos ausentes/anulados não entram no denominador; não há terceira rodada.
- Evidência textual privada, até 2.000 caracteres, uma por participante por disputa.
- Decisão humana auditável; MMR congelado durante o processo.
- Paths: `backend/app/modules/results/`, `backend/app/api/v1/results.py`.
- ADRs: 0008, 0023, 0024.

## Trust Factor

- Separado do MMR; score oculto.
- Eventos: no-show -30, cancelamento pós-confirmação -7, pré-pagamento -2 (ADR 0041).
- Recuperação não linear; restrição ranqueada de 7/30 dias.
- Denúncia isolada não gera punição automática.
- Paths: `backend/app/modules/ratings/trust.py`, `backend/app/modules/moderation/`.
- ADR: 0041.

## Temporada, passe e tickets

- Temporada trimestral, trilha de 30 níveis, XP append-only e idempotente por `ref_id`.
- Passe é franquia mensal **não acumulável**. A regra de revogar item de passe ao fim do
  ciclo está definida na ADR, mas a revogação automática **não foi comprovada no código**
  (`backend/app/modules/visual/` só adiciona unlock); registrar como pendência.
- Ticket é unidade de exibição/consumo 1:1, **não** unidade contábil (ADR 0049).
- Ordem de consumo: passe → nível → tickets comprados; saldo nunca negativo.
- Catálogo de preço está em transição (ADR 0094 × decisão de 28/11); ver OPEN_QUESTIONS.
- Paths: `backend/app/modules/season/`, `passes/`, `tickets/`, `pricing/`, `visual/`.
- ADRs: 0042, 0043, 0049, 0094.

## Pagamento, ledger e repasse

- Toda obrigação financeira nasce no ledger em reais (dupla entrada).
- Preço em duas linhas: `venue_price_cents` + `fee_cents`; `total_cents` persistido.
- Repasse à quadra em `starts_at + 2h` (ADR 0040), independente do resultado declarado.
- Webhook é autenticado e idempotente por `(provider, provider_event_id)`.
- Reembolso devolve principal e taxa; não deduz tarifa do jogador.
- Custódia B no protótipo; C na produção (bloqueada).
- Paths: `backend/app/modules/payments/`, `ledger/`, `bookings/`,
  `backend/scripts/release_payments.py`.
- ADRs: 0035, 0037, 0039, 0040, 0049.

## Reservas e temporizadores

- T1 (participação), T2 (resposta da quadra) e T3 (confirmação/acesso) são independentes.
- Substituição não reinicia T3 nem duplica vaga/cobrança.
- Fluxo de crédito não cobra na reserva; consome na confirmação.
- Fluxo avulso exige todas as vagas pagas para confirmar.
- Dois usuários não bloqueiam o mesmo intervalo (constraints + transação).
- Paths: `backend/app/modules/bookings/`, `venues/`, `pricing/`.
- ADRs: 0033, 0039.

## CPF e privacidade

- Um CPF = uma conta; hash com índice único.
- CPF cifrado (AES-256-GCM) com `cpf_key_id`; nunca exposto.
- Remover CPF do perfil preserva o snapshot fiscal.
- Paths: `backend/app/modules/profile/cpf.py`, `backend/app/modules/fiscal/`.
- ADR: 0065; detalhe em `docs/security/PRIVACY.md`.

## Identidade e autorização

- UUID interno; telefone verificado é contato, não identidade civil.
- Autorização por recurso no servidor; UUID não substitui autorização.
- Refresh rotativo/revogável, armazenado só como hash.
- Painel web usa cookie HttpOnly + CSRF.
- Paths: `backend/app/modules/identity/`, `backend/app/api/v1/auth.py`, `web_auth.py`.
- ADRs: 0013–0016, 0058, 0059.

## Moderação

- Denúncia não pune automaticamente; triagem determinística + decisão humana.
- Medidas automáticas são reversíveis e proporcionais.
- Contexto limitado (até 5 mensagens + janela); retenção provisória.
- Operador autorizado e auditoria.
- Paths: `backend/app/modules/moderation/`, `backend/app/api/v1/moderation.py`.
- ADRs: 0041, 0047.

## Quadra pública

- **PLANNED_CONFIRMED, não implementado.** A regra é gratuita (sem valor, taxa, ticket ou
  repasse; `payout_ready=False`, sem `venue_release`).
- O código atual **rejeita** `price_cents <= 0` ao publicar
  (`backend/app/modules/catalog/platform_venues.py`), então a gratuidade ainda não está
  implementada. Não tratar como as-built.
- Paths: `backend/app/modules/catalog/platform_venues.py`, `venues/`.
- ADR: 0055 (substitui a decisão A da 0052).

## Clãs e troféus

- Clã de até 30 membros, entrada por aprovação, papéis e carência de 7 dias.
- Troféus por temporada/formato com os 10 melhores membros elegíveis e snapshot no
  fechamento; troféu pode considerar casuais conforme ADR 0046.
- Pontos nunca vêm do cliente; não há compra/venda de troféu.
- Paths: `backend/app/modules/clans/`, `backend/app/modules/season/`.
- ADRs: 0044, 0046.

## Identidade canônica e busca

- `nome#tag` é a identidade canônica; tag única e busca por nome/tag.
- Paths: `backend/app/modules/profile/`, `backend/app/api/v1/profile.py`.
- ADRs: 0071, 0072.

## Login alternativo e versão do app

- E-mail/senha é credencial alternativa do beta (ADR 0050).
- Versão mínima do app é verificada no servidor; resposta 426 quando bloqueado (ADR 0051).
- Paths: `backend/app/modules/identity/`, `backend/app/api/v1/app_config.py`,
  `backend/app/core/client_version.py`.
