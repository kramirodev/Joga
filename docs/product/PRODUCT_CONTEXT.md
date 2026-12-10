---
title: Contexto do produto
status: IMPLEMENTED
domain: product
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - mobile/src
  - web/src
  - backend/app/modules
adr_refs: [ADR-0004, ADR-0022, ADR-0042, ADR-0044, ADR-0049]
supersedes: []
---

# Contexto do produto

O JOGA conecta jogadores de esportes presenciais, forma partidas equilibradas e permite
reservar quadras com crédito pré-pago ou pagamento avulso. É um produto **mobile**
(Android/iOS); não há site público para jogadores.

> Referência máxima de produto: `docs/JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md`
> (arquivo integral). Este documento é a síntese canônica.

## Três pilares

1. **Competitividade** — matchmaking, partidas casuais/ranqueadas, MMR, rankings e
   troféus de clã por modalidade.
2. **Comunidade** — lobbies, chat por contexto, amigos, convites e clãs com moderação.
3. **Infraestrutura esportiva e reservas** — descoberta de locais, reserva, bloqueio,
   crédito em reais exibido em tickets, pagamento avulso, confirmação e repasse.

Confiança é transversal: identidade, autorização, auditoria, notificações, prazos do
servidor, prevenção de abuso e transparência de preço.

## O que o jogador consegue fazer (as-built)

| Capacidade | Estado | Onde |
|---|---|---|
| Criar conta com telefone + OTP, passkey ou e-mail/senha | IMPLEMENTED | `backend/app/modules/identity`, `mobile/src` |
| Configurar modalidades, formatos, nível, disponibilidade e região | IMPLEMENTED | `backend/app/modules/profile` |
| Entrar na fila, ser pareado e confirmar partida | IMPLEMENTED | `backend/app/modules/matchmaking`, `matches` |
| Relatar resultado, contestar e ter decisão auditável | IMPLEMENTED | `backend/app/modules/results` |
| Ver divisão/progresso sem MMR bruto | IMPLEMENTED | `backend/app/modules/ratings`, `stats` |
| Reservar quadra, pagar por Pix/crédito e receber repasse | PARTIAL (protótipo) | `bookings`, `payments`, `ledger` |
| Temporada, passe, XP, missões e cosméticos | PARTIAL | `season`, `passes`, `tickets`, `visual` |
| Clãs, chat, troféus e moderação | PARTIAL | `clans`, `social`, `moderation` |
| Painel de gestão e moderação | PARTIAL | `web/src` |

## Fora de escopo

- Site público para consumidores; app nativo separado para gestores.
- Marketplace de produtos, estoque, pedidos, logística.
- Processador de pagamento próprio ou carteira custodial.
- Chat global universal, upload livre de mídia.
- Premium/publicidade com vantagem competitiva.
- Microserviços, Kafka, Kubernetes.
- Localização contínua em segundo plano.

Fonte: `GOALS.md` e ADR 0022.

## Decisões de produto que mudam a leitura

- **ADR 0049:** saldo/ledger em reais; ticket é unidade de exibição 1:1, sem efeito
  jurídico/contábil/fiscal. Preço em duas linhas (espaço + taxa). Dinheiro real bloqueado
  até pareceres.
- **ADR 0042:** tabela 2D e natureza de intermediação.
- **ADR 0044:** clãs e troféus entram no MVP.
- **ADR 0094 + decisão de 28/11:** catálogo de assinatura em transição; há conflito
  registrado em `docs/_meta/OPEN_QUESTIONS.md` (C1–C4).
- **ADR 0055:** quadra pública é gratuita, sem repasse (substitui 0052).

## Onde continuar

- Regras: `docs/product/BUSINESS_RULES.md`.
- Futuro: `docs/product/ROADMAP.md`.
- Features: `docs/features/FEATURES_INDEX.md`.
- Arquitetura: `docs/architecture/OVERVIEW.md`.
