---
title: Guia de contexto para IA
status: IMPLEMENTED
domain: ai
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Guia de contexto para IA

Protocolo para um agente novo recuperar contexto sem reler o repositório.

## Dois caminhos (não uma escada de 5 saltos)

- **Código:** `/token query "<pergunta>"` → `arquivo:linha`. Não passe por README, índice
  ou doc de domínio antes; o mapa já devolve o path.
- **Conhecimento:** view do domínio em `docs/views/` → doc canônico. Não abra código.

## Disciplina de leitura

- **Arquivo com mais de 120 linhas:** `grep -n` primeiro; leia **±40 linhas** ao redor do
  alvo. Nunca abra o arquivo inteiro para responder “onde está X”.
- Pare ao ter os paths e um exemplo; não continue lendo “por segurança”.
- Registre `(path, offset, limit)` quando a leitura for medida.

## Regras

- Não leia `graphify-out/graph.json` inteiro.
- Não trate o mapa como prova de regra de negócio; ele indexa símbolos e paths.
- Para conflito doc × código: registre os dois estados (“atual: comprovado em X; futuro:
  definido em Y”) e não altere código para conformar doc.
- Para conflito entre fontes futuras: preserve ambas e registre em
  `docs/_meta/OPEN_QUESTIONS.md`.
- Não promova `PROPOSED` a `PLANNED_CONFIRMED` sem fonte.
- Estado de cada doc está no front-matter e em `docs/index.json`.

## Roteiros por pergunta

| Pergunta | Caminho |
|---|---|
| “Onde X é formado?” | `/token query` → `architecture/DATA_FLOW.md` → código |
| “Qual a regra de Y?” | `product/BUSINESS_RULES.md` → ADR → código |
| “O que é futuro?” | `product/ROADMAP.md` + `_meta/OPEN_QUESTIONS.md` |
| “Como rodar?” | `ops/RUNBOOK.md`, `development/SETUP.md` |
| “O que está implementado?” | `features/FEATURES_INDEX.md` + paths |
| “Por que essa decisão?” | `decisions/INDEX.md` → ADR |

## Limites do mapa

- Cobre `backend/app`, `backend/workers`, `backend/scripts`, `backend/migrations`,
  `mobile/src`, `web/src`.
- Migrações, testes e docs ficam fora; use grep/leitura para eles.
- Python/TS têm call edges; outras linguagens podem ser parciais.

## O que não fazer

- Não criar site público, não instalar ferramenta global, não tocar em `.env`.
- Não commitar/push sem autorização.
