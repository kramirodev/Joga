---
title: Decisões ativas e superações
status: IMPLEMENTED
domain: decisions
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: [ADR-0049, ADR-0055, ADR-0094]
supersedes: []
---

# Decisões ativas e superações

## Vigentes (não superadas)

| ADR | Tema | Observação |
|---|---|---|
| 0005 | Repositório `kramirodev/Joga` | vigente |
| 0007 | Hierarquia documental | vigente |
| 0008 | Desempate 50% | vigente |
| 0009 | Expo development build | vigente |
| 0013–0016 | Sessões, WebAuthn, telefone | vigente |
| 0019 | Catálogo/perfil/região | vigente |
| 0020 | Fila casual | vigente |
| 0022 | Sem marketplace | vigente |
| 0023 | Resultados e disputas | vigente |
| 0024 | Retenção provisória | vigente até 19A |
| 0025 | MMR e Trust | vigente |
| 0026 | Outbox/tempo real | vigente |
| 0027 | Retenção de comunicação | vigente até 19A |
| 0028 | React + Vite | vigente |
| 0029 | Sem fotos de pessoas | vigente |
| 0030 | Kit da partida | PLANNED_CONFIRMED |
| 0031 | Fotos de quadra | vigente |
| 0032 | Vínculo perfil/local | vigente |
| 0033 | Reservas T1/T2/T3 | vigente |
| 0039 | Política consolidada | vigente |
| 0040 | Repasse starts_at+2h | vigente |
| 0041 | Trust Factor | vigente |
| 0042 | Tabela 2D | vigente onde não conflita com 0049/0079/0094 |
| 0043 | Temporada/trilha | vigente; §2 substituído pela 0094 e, no catálogo, pela 0079 |
| 0044 | Clãs no MVP | vigente |
| 0045 | Estatísticas/rede | vigente |
| 0046 | Clãs: entrada/troféus | vigente |
| 0047 | Painel de moderação | vigente |
| 0048 | Mercado Pago no protótipo | vigente; §5 condicionado pela 0049 |
| 0049 | Modelo tributário | vigente; dinheiro real bloqueado |
| 0050 | Login por e-mail | vigente |
| 0051 | Versão mínima | vigente |
| 0053 | Modo demo | vigente |
| 0054 | Cache/rate limit | vigente |
| 0055 | Quadra pública gratuita | vigente (substitui 0052) |
| 0056 | Enquete de quadra | PLANNED_CONFIRMED |
| 0057 | Fila multi-entrada | vigente |
| 0058 | Tolerância de refresh | vigente |
| 0059 | Sessão mobile | vigente |
| 0060–0067 | Clãs, CNPJ, moderação, perfil, CPF, admin, filtros | vigente |
| 0068 | NFS-e | PROPOSED |
| 0069 | Amizade | vigente |
| 0071–0073 | Identidade canônica, esporte, avatar | vigente |
| 0074 | Push Expo | vigente |
| 0070 | Pedido de entrada em clã | vigente |
| 0079–0080 | Catálogo 20/40/70, passe, P1 de checkout | PLANNED_CONFIRMED; implementação faseada |
| 0091 | LGPD do jogador e banimento anti-fuga | vigente |
| 0092 | Sistema de elos e OP | implementada no backend (fases A–D; PRs #269/#277/#282 e #284); no-show, endpoint de Lenda, conciliação e concorrência PostgreSQL pendentes |
| 0093 | Temporada, trilha e teto de XP | PLANNED_CONFIRMED; trilha de 8 e teto de 500 XP/dia valem a partir de 2027-Q1 |
| 0094 | Assinatura com franquia | PLANNED_CONFIRMED; catálogo substituído pela 0079 |

## Superadas e arquivadas

Triagem semântica de 2026-12-05. Só há `superseded_by` quando a substituição é total.

| Superada | Substituto | Destino |
|---|---|---|
| 0002 | 0004 + 0005 | `archive/0002-...` |
| 0006 | 0009 | `archive/0006-...` |
| 0038 | 0039 | `archive/0038-...` |

Parcialmente superadas que **permanecem ACTIVE**: 0001, 0003, 0004, 0007, 0013, 0021,
0026, 0029, 0034, 0035, 0037, 0040, 0042, 0043, 0048, 0052, 0057.

## Commitments (aceitos, não implementados)

0030 (kit da partida), 0055 (quadra pública gratuita), 0056 (enquete de quadra),
0094 (assinatura com franquia). Continuam ativos como compromisso de desenvolvimento.

## Índice consultável

`docs/decisions/INDEX.md` tem o índice completo, com `decision_status` e `superseded_by`.

## Pendente de formalização

- ~~**ADR 0076** — catálogo mensal 20/40/70 + passe R$ 42,50 + free tier.~~ Formalizada
  nas **ADRs 0079** (produto) e **0080** (P1 de checkout e reembolso); 0076 segue lacuna.
- Migração de assinaturas ativas (P1) — ADR 0094 com o catálogo da 0079.
- Pareceres fiscal/jurídico e custódia C.
- Conflitos C1–C4 resolvidos pelas ADRs 0079/0094; C8 (cartão 1x × passe 3x) segue aberto
  em `docs/_meta/OPEN_QUESTIONS.md`.
