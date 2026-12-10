---
title: Roadmap e itens futuros
status: PARTIAL
domain: product
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules
  - mobile/src
  - web/src
adr_refs: [ADR-0030, ADR-0031, ADR-0049, ADR-0055, ADR-0056, ADR-0068, ADR-0094]
supersedes: []
---

# Roadmap

A ordem normativa continua em `PLANS.md` (raiz). Este arquivo separa o que está
**planejado confirmado**, o que é **proposto** e o que está **pendente de definição**.
Sem datas inventadas.

## Planejado confirmado

| Item | Estado | Fonte | Dependência |
|---|---|---|---|
| Fase 10 — piloto real do núcleo esportivo (10A feito; piloto pendente) | PLANNED_CONFIRMED | `PLANS.md` | 10A + provedores/infra/LGPD |
| Fase 14B — hardening Mercado Pago (credenciais reais, reembolso, MED/chargeback, conciliação, métricas) | PLANNED_CONFIRMED | `PLANS.md` | 14E + pareceres |
| Fase 15B — painel financeiro consumindo os campos novos | PLANNED_CONFIRMED | `PLANS.md` | 15A |
| Fase 16 — UI mobile de clãs e administração | PARTIAL/PLANNED_CONFIRMED | `PLANS.md` | backend 16 |
| Fase 17 — classificador local/open-source e moderação completa | PLANNED_CONFIRMED | `PLANS.md` | 16 |
| Fase 18 — publicidade | PLANNED_CONFIRMED | `PLANS.md` | 15 + 19A |
| Fase 19A — jurídico, fiscal e LGPD | PLANNED_CONFIRMED | `PLANS.md` | 14E + 15 |
| Fase 19B — hardening final e lançamento comercial | PLANNED_CONFIRMED | `PLANS.md` | 10, 14B, 15, 18, 19A |
| Revisão/commit da Fase 14E | PLANNED_CONFIRMED | `PLANS.md` | pareceres |
| Catálogo mensal 20/40/70 + passe de R$ 42,50 | PLANNED_CONFIRMED | `docs/ADR/0079-catalogo-mensal-e-passe-de-temporada.md` | implementação faseada + migração de assinaturas |
| Assinatura com franquia mensal expirável | PLANNED_CONFIRMED | `docs/ADR/0094-assinatura-com-franquia-mensal-expiravel.md` | implementação (catálogo substituído pela 0079) |
| Quadra pública gratuita (sem valor/taxa/ticket/repasse) | PLANNED_CONFIRMED | `docs/ADR/0055-quadra-publica-gratuita.md` | design + implementação |
| Enquete de quadra no lobby | PLANNED_CONFIRMED | `docs/ADR/0056-enquete-de-quadra-em-lobby.md` | nenhuma parte implementada |
| Kit da partida / equipamento | PLANNED_CONFIRMED | `docs/ADR/0030-kit-da-partida-e-equipamento.md` | produto |
| Storage/revisão de fotos em produção | PLANNED_CONFIRMED | `docs/ADR/0031-armazenamento-e-revisao-de-fotos-de-quadra.md` | storage real |
| NFS-e: emissão, prazo, verificação e custo | PROPOSED (condicional) | `docs/ADR/0068-nfse-emissao-prazo-verificacao-e-custo.md` | parecer + aprovação |
| Retenção definitiva de resultados/comunicação | PLANNED_CONFIRMED | ADR 0024, ADR 0027 | LGPD/19A |
| Reembolso de pacote/passe e inventário/loadout | PLANNED_CONFIRMED | `PLANS.md` 14D | 14E |

## Proposto

| Item | Estado | Fonte | Observação |
|---|---|---|---|
| Provisão de fraude dinâmica por Trust Factor (`p_t`) | PROPOSED | `docs/ADR/0036-hipotese-provisao-fraude-trust-factor.md` | registrada, não aprovada |
| CEP/geocodificação: mapa, provedor pago e backfill | PARTIAL/PROPOSED | `docs/decisions/2026-11-15-cep-geocoding-venues.md` | fases 1–2 implementadas |
| Inteligência de usuários (eventos, segmentação, automações, dashboards) | PROPOSED | `docs/research/usuarios.md` | não altera `PLANS.md` |
| Comparativo de concorrentes e posicionamento | PROPOSED | `docs/research/competitors.md` | pesquisa de 29/11/2026 |
| Cadeia de NFS-e via provedor | PROPOSED | ADR 0068 | ver acima |

## Pendente de definição

| Tema | Bloqueio | Fonte |
|---|---|---|
| Pareceres fiscal e jurídico da ADR 0049 | dinheiro real bloqueado | ADR 0049, `docs/legal/` |
| Custódia C e contrato de intermediação | decisão comercial | ADR 0049, `PENDENCIAS` |
| PSP de produção (Inter/Pagar.me) | decisão + contrato | GOALS, ADR 0048 |
| KYC/CNPJ do fornecedor | fase comercial | ADR 0062, `PLANS.md` |
| Percentual final da taxa e política de reembolso de passe | parecer | ADR 0049 |
| Migração de assinaturas ativas para o catálogo novo | dependência de 14E | ADR 0094, decisão 28/11 (ADR 0079) |
| Retenção de mensagens, evidências e dados financeiros | LGPD/19A | ADR 0024, 0027, `PRIVACY` |
| Provedor de SMS, mapas e storage | custo/contrato | GOALS |
| Deploy do painel web | ambiente de produção | ADR 0028, `ops/DEPLOY` |

## Itens herdados de PENDENCIAS/BACKLOG

| Item | Estado | Fonte |
|---|---|---|
| SMS real (provedor e custo) | PLANNED_CONFIRMED | `docs/PENDENCIAS.md` |
| Push real (Expo/FCM/APNs) | PLANNED_CONFIRMED | `docs/PENDENCIAS.md`, ADR 0074 |
| Mapas/geocodificação paga e backfill | PROPOSED | `docs/decisions/2026-11-15-cep-geocoding-venues.md` |
| KYC/CNPJ do fornecedor | PLANNED_CONFIRMED | ADR 0062, `docs/PENDENCIAS.md` |
| Storage privado de fotos em produção | PLANNED_CONFIRMED | ADR 0031 |
| LGPD, retenção e exclusão de conta | PLANNED_CONFIRMED | 19A, ADR 0024/0027 |
| Conciliação externa e comprovante real | PLANNED_CONFIRMED | 14B/15B |
| Itens MP-01…MP-10 e C-01…C-09 | PLANNED_CONFIRMED | `docs/BACKLOG_MERCADO_PAGO_E_CONTRATOS.md` |

## Implementado (para não confundir com futuro)

- Fases 0–9; 10A; 11A–C; 12A; 13A–E (parte local); 14A/14C; 14D.1–16 (protótipo);
  15A; 16 backend; 17A–C.
- 14E implementada, **pendente de revisão/commit**.
- Itens marcados PARTIAL no `docs/features/FEATURES_INDEX.md` têm escopo real listado.

## Regra de leitura

Um item só sai deste documento quando o código comprovar a entrega ou uma ADR o
substituir. Não promover `PROPOSED` a `PLANNED_CONFIRMED` sem fonte explícita.
