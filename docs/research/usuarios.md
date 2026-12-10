---
title: Inteligência de usuários
status: PROPOSED
domain: research
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/stats
  - backend/app/modules/season
adr_refs: [ADR-0045]
supersedes: []
---

# Inteligência de usuários

Síntese dos 11 documentos de `docs/archive/inteligencia-usuarios/` (preservados no backup
editorial de 2026-12-10, fora deste PR). É investigação proposta; **não altera
`PLANS.md` nem o código**.

## O que cobre

| Tema | Documento original |
|---|---|
| Diagnóstico do que se mede hoje | `A-DIAGNOSTICO.md` |
| Mapa de dados e eventos | `B-MAPA-DE-DADOS.md` |
| Segmentação acionável | `C-SEGMENTACAO.md` |
| Automações comportamentais | `D-AUTOMACOES.md` |
| Arquitetura e ferramentas | `E-ARQUITETURA.md` |
| Indicadores e dashboards | `F-INDICADORES-E-DASHBOARDS.md` |
| Privacidade e LGPD analítica | `G-PRIVACIDADE-LGPD.md` |
| Roadmap transversal | `H-ROADMAP.md` |
| Monetização/publicidade | `05-MONETIZACAO.md` |
| Experimentação | `11-EXPERIMENTACAO.md` |
| Índice | `README.md` |

## Princípios

- Backend é a autoridade dos eventos; nada crítico vem do cliente.
- Minimização de dados e base legal explícita.
- Não usar inteligência de rede como filtro de matchmaking.
- Não expor MMR bruto nem célula abaixo da amostra mínima.

## Limites

- Não é parecer LGPD.
- Publicidade (Fase 18) continua bloqueada por audiência e 19A.
- Nada aqui foi implementado além de `stats`/`season` existentes.

## Referências

- Arquivos integrais: `docs/archive/inteligencia-usuarios/`.
- Privacidade: `docs/security/PRIVACY.md`.
