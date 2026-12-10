---
title: Índice de features
status: IMPLEMENTED
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules
  - mobile/src
  - web/src
adr_refs: []
supersedes: []
---

# Índice de features

Uma linha por feature. Documento próprio só quando o fluxo atravessa 3+ módulos.
Toda linha tem pelo menos um path de código existente.

| Feature | Estado | Resumo | Módulo | Paths reais | Doc |
|---|---|---|---|---|---|
| Identidade e sessão | IMPLEMENTED | Telefone+OTP, passkey, e-mail/senha, refresh rotativo e revogação | `identity` | `backend/app/modules/identity/`, `backend/app/api/v1/auth.py` | — |
| Perfil e descoberta | IMPLEMENTED | Perfil esportivo, disponibilidade, região e busca de locais | `profile` | `backend/app/modules/profile/`, `backend/app/api/v1/profile.py` | — |
| Filas e matchmaking | IMPLEMENTED | Fila persistente, política e formação transacional de lobby/partida | `matchmaking` | `backend/app/modules/matchmaking/`, `backend/app/api/v1/matchmaking.py` | `features/matchmaking-e-partidas.md` |
| Ciclo de partidas | IMPLEMENTED | Confirmação, check-in, substituição, cancelamento e avanço | `matches` | `backend/app/modules/matches/`, `backend/app/api/v1/matches.py` | `features/matchmaking-e-partidas.md` |
| Resultados e disputas | IMPLEMENTED | Relatos, quórum, segunda rodada, disputa e revisão humana | `results` | `backend/app/modules/results/`, `backend/app/api/v1/results.py` | `features/resultados-e-rating.md` |
| Rating e Trust Factor | IMPLEMENTED | Glicko-2 idempotente, histórico append-only e Trust separado | `ratings` | `backend/app/modules/ratings/`, `backend/scripts/apply_ratings.py` | `features/resultados-e-rating.md` |
| Tempo real e notificações | IMPLEMENTED/PARTIAL | Outbox, central persistida, push Expo e WebSocket local | `notifications`, `outbox`, `push`, `realtime` | `backend/app/modules/notifications/`, `backend/workers/notification_dispatch.py` | `features/notificacoes-e-outbox.md` |
| Amigos e convites | IMPLEMENTED | Pedido, aceite, bloqueio e convite de lobby | `social` | `backend/app/modules/social/`, `backend/app/api/v1/social.py` | — |
| Organizações e painel | IMPLEMENTED/PARTIAL | Organizações, papéis, CNPJ e painel JOGA y GESTÃO | `organizations` | `backend/app/modules/organizations/`, `web/src/` | — |
| Quadras e agenda | IMPLEMENTED/PARTIAL | Espaços, disponibilidade, bloqueios, fotos e moderação | `venues` | `backend/app/modules/venues/`, `backend/app/api/v1/venues.py` | — |
| Reservas e temporizadores | PARTIAL | T1/T2/T3, hold, substituição, presença e cancelamento | `bookings` | `backend/app/modules/bookings/`, `backend/app/api/v1/bookings.py` | `features/reservas.md` |
| Pagamentos e ledger | PARTIAL | Pix/PSP, webhook idempotente, ledger em reais e repasse | `payments`, `ledger` | `backend/app/modules/payments/`, `backend/app/modules/ledger/` | `features/financeiro.md` |
| Temporada, passe e tickets | PARTIAL | XP, trilha, passe, franquia, tickets e cosméticos | `season`, `passes`, `tickets` | `backend/app/modules/season/`, `backend/app/modules/passes/` | `features/temporada-e-passe.md` |
| Clãs e troféus | PARTIAL | Clãs, papéis, chat, troféus e snapshot de temporada | `clans` | `backend/app/modules/clans/`, `backend/app/api/v1/clans.py` | — |
| Moderação e Trust & Safety | PARTIAL | Denúncia, triagem, medida reversível, apelação e auditoria | `moderation` | `backend/app/modules/moderation/`, `backend/app/api/v1/moderation.py` | — |
| Fiscal / NFS-e | PARTIAL | Intenção de NFS-e e snapshot de CPF; emissão não implementada | `fiscal` | `backend/app/modules/fiscal/`, `backend/app/api/v1/payments.py` | `features/financeiro.md` |
| Estatísticas e rede | PARTIAL | Estatísticas pessoais e leitura agregada de rede | `stats` | `backend/app/modules/stats/`, `backend/app/api/v1/stats.py` | — |
| Avatar e identidade visual | IMPLEMENTED/PARTIAL | Avatares, catálogo cosmético e desbloqueios | `avatar`, `visual` | `backend/app/modules/avatar/`, `backend/app/modules/visual/` | `features/perfil-e-temas.md` |
| Termos e legal | IMPLEMENTED | Versões de termos, aceite e verificação | `legal` | `backend/app/modules/legal/`, `backend/app/api/v1/legal.py` | — |
| Rate limit e idempotência | IMPLEMENTED | Janela fixa por escopo/chave e replay de POST | `ratelimit`, `idempotency` | `backend/app/modules/ratelimit/`, `backend/app/modules/idempotency/` | — |
| Catálogo de esportes/formatos | IMPLEMENTED | Esportes, formatos versionados e publicação de quadras | `catalog` | `backend/app/modules/catalog/`, `backend/app/api/v1/catalog.py` | — |
| Chat por lobby | IMPLEMENTED | Chat textual persistido, só para participantes do lobby | `chat` | `backend/app/modules/chat/`, `backend/app/api/v1/chat.py` | — |
| E-mail transacional | IMPLEMENTED/PARTIAL | Normalização, entregas, templates e drenagem da Outbox | `email` | `backend/app/modules/email/`, `backend/scripts/deliver_emails.py` | — |
| CEP e geocodificação | PARTIAL | CEP do estabelecimento com cache; mapa/provedor pago pendentes | `geo` | `backend/app/modules/geo/`, `backend/app/modules/profile/cep.py` | — |
| Faixas de preço | IMPLEMENTED | Faixas e ingressos por faixa/time | `pricing` | `backend/app/modules/pricing/`, `backend/app/api/v1/pricing.py` | — |
| Versão mínima do app | IMPLEMENTED | Gate de versão e resposta 426 | `app_config` | `backend/app/api/v1/app_config.py`, `backend/app/core/client_version.py` | — |

## Features planejadas (sem linha aqui)

Publicidade, enquete de quadra, kit da partida e quadra pública gratuita ainda não têm
código próprio; estão em `docs/product/ROADMAP.md` e nas ADRs 0030, 0055, 0056 e 18.
