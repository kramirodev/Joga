---
title: Documentação do JOGA
status: IMPLEMENTED
domain: meta
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Documentação do JOGA

Cartão de roteamento. Uma linha por intenção; o detalhe fica no arquivo apontado.
O produto é mobile; não há site público.

## Roteamento

| Se você quer… | Vá direto a |
|---|---|
| Entender o produto e os pilares | [`product/PRODUCT_CONTEXT.md`](product/PRODUCT_CONTEXT.md) |
| Ver o que está implementado | [`features/FEATURES_INDEX.md`](features/FEATURES_INDEX.md) |
| Achar o código de uma feature | [`features/FEATURES_INDEX.md`](features/FEATURES_INDEX.md) + `/token query` |
| Entender um fluxo entre módulos | [`architecture/DATA_FLOW.md`](architecture/DATA_FLOW.md) |
| Saber uma regra de negócio | [`product/BUSINESS_RULES.md`](product/BUSINESS_RULES.md) |
| Saber o que é futuro | [`product/ROADMAP.md`](product/ROADMAP.md) |
| Ver estado + plano de um domínio | [`views/README.md`](views/README.md) |
| Ver uma decisão/ADR (92 ADRs canônicas) | [`decisions/INDEX.md`](decisions/INDEX.md) e [`ADR/`](ADR/) |
| Resolver um conflito doc × doc/código | [`_meta/OPEN_QUESTIONS.md`](_meta/OPEN_QUESTIONS.md) |
| Ver o schema as-built | [`DATA_MODEL.md`](DATA_MODEL.md) |
| Ver módulos e dependências | [`architecture/MODULES.md`](architecture/MODULES.md) |
| Rodar o projeto local | [`RUNBOOK.md`](RUNBOOK.md) |
| Testar | [`development/TESTING.md`](development/TESTING.md) |
| Fazer deploy/build | [`ops/DEPLOY.md`](ops/DEPLOY.md) |
| Segurança e privacidade | [`THREAT_MODEL.md`](THREAT_MODEL.md), [`security/PRIVACY.md`](security/PRIVACY.md) |
| Jurídico/fiscal | [`legal/PENDENCIAS.md`](legal/PENDENCIAS.md), [`research/fiscal.md`](research/fiscal.md) |
| Glossário | [`_meta/GLOSSARY.md`](_meta/GLOSSARY.md) |
| Continuar a UI editorial mobile | [`development/HANDOFF_EDITORIAL_MOBILE.md`](development/HANDOFF_EDITORIAL_MOBILE.md) |
| Consumir o design system visual | [`brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md`](brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md) |
| Recuperar contexto como agente | [`ai/CONTEXT_GUIDE.md`](ai/CONTEXT_GUIDE.md) |
| Configurar o mapa de código | [`development/SETUP.md`](development/SETUP.md) |

## Protocolo

1. Pergunta de conhecimento: comece por este README.
2. Tarefa de código: `AGENTS.md` → `/token query "<pergunta>"` → só os paths apontados.
3. Arquivo >400 linhas: `grep -n` primeiro; leia **±40 linhas** ao redor do alvo.
4. Pare ao ter os paths e um exemplo; não leia “por segurança”.
5. Conflito: registre “atual: comprovado em X; futuro: definido em Y” em
   [`_meta/OPEN_QUESTIONS.md`](_meta/OPEN_QUESTIONS.md).

## Estrutura

```text
docs/
  README.md · index.json
  _meta/          OPEN_QUESTIONS (main) · INVENTORY · GLOSSARY
  architecture/   OVERVIEW · SYSTEM_MAP · MODULES · DATA_FLOW
  features/       FEATURES_INDEX + 7 fluxos complexos
  product/        PRODUCT_CONTEXT · ROADMAP · BUSINESS_RULES · CHANGELOG_DECISOES_2026-12
  development/    SETUP · TESTING
  ops/            DEPLOY
  security/       PRIVACY
  legal/          PENDENCIAS · PARECERES
  research/       fiscal · pagamentos · financeiro · usuarios · competitors
  decisions/      INDEX · ACTIVE · OPEN_QUESTIONS
  views/          estado-e-plano por domínio (geradas)
  ai/             CONTEXT_GUIDE · AGENTS_DETAIL
  ADR/            registros canônicos
  brand/          ASSETS · JOGA_EDITORIAL_DESIGN_SYSTEM

# fora do novo tree (na raiz de docs/, como está na main):
#   DATA_MODEL.md · RUNBOOK.md · THREAT_MODEL.md · PENDENCIAS.md · JURIDICO_PENDENCIAS.md
```

## Estado

Todo doc novo tem front-matter com `status`:
`IMPLEMENTED` · `PARTIAL` · `PLANNED_CONFIRMED` · `PROPOSED` · `SUPERSEDED` · `HANDOFF` · `UNKNOWN`.
Os canônicos que já vieram da main seguem o padrão de lá (H1 + `**Status:**`), sem
front-matter, e entram no índice com `status: UNKNOWN`.

`docs/index.json` lista `{path, title, status, domain, code_paths}` dos 168 docs
canônicos, sem abrir arquivo.

## Comandos

```powershell
powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1
powershell -ExecutionPolicy Bypass -File .opencode/skills/token/scripts/token.ps1 status
powershell -ExecutionPolicy Bypass -File .opencode/skills/token/scripts/token.ps1 query "onde o matchmaking e formado"
```

## Regras

- `docs/archive/...` citado em alguns docs de síntese é o arquivo integral preservado no
  backup editorial de 2026-12-10; não faz parte deste PR. Quando o original já existe na
  main, a referência aponta para o caminho versionado (`docs/...` ou `harness/...`).
- Conflito doc × código: vale o código para o estado atual; o futuro fica registrado.
- Documento em `archive/` não é fonte de estado atual.
- `GOALS.md` e `PLANS.md` continuam na raiz (objetivos e ordem).
