---
title: Perfil, card e temas
status: PARTIAL
domain: features
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/profile
  - backend/app/modules/avatar
  - backend/app/modules/visual
  - mobile/src
adr_refs: [ADR-0029, ADR-0032, ADR-0064, ADR-0071, ADR-0073]
supersedes: []
---

# Perfil, card e temas

Perfil esportivo, identidade visual, card compartilhável e temas. O detalhe de arte está
em `docs/brand/ASSETS.md`; o arquivo integral da especificação está em
`docs/archive/CARD_PERFIL_E_TEMAS_ESPECIFICACAO.md` (preservado no backup editorial de
2026-12-10, fora deste PR).

## Card de resposta

**O que é:** perfil esportivo, avatar, card 9:16 e cosméticos.
**Paths:** `backend/app/modules/profile/service.py` · `avatar/service.py` · `visual/service.py` · `docs/brand/ASSETS.md`.
**Regras:** (1) sem fotos de pessoas; (2) CPF cifrado e único; (3) identidade canônica `nome#tag`.
**Estado:** PARTIAL (vídeo/inventário pendentes).
**Ver:** [view de perfil e temas](../views/perfil-e-temas.md) · ADR 0029/0065/0071.

## Perfil

- Modalidades, formatos, nível autodeclarado, disponibilidade e região.
- Perfil esportivo pode ser derivado da escolha da fila (ADR 0064).
- Identidade canônica `nome#tag` e busca (ADR 0071).
- Sem fotos de pessoas; avatar é ícone de catálogo fechado (ADR 0029).
- Importação temporária de avatar do Instagram no beta (ADR 0073).
- Paths: `backend/app/modules/profile/`, `backend/app/modules/avatar/`,
  `backend/app/api/v1/profile.py`.

## Card do perfil

- Proporção 9:16, área segura, imagem e vídeo como etapa futura.
- Checklist de assets e recorte por slots.
- Path mobile: `mobile/src` (telas de perfil).
- Arquivo integral: `docs/archive/CARD_PERFIL_E_TEMAS_ESPECIFICACAO.md`.

## Temas e cosméticos

- Catálogo de itens em três estados; desbloqueios por temporada/passe.
- Nenhum item altera competitividade.
- Paths: `backend/app/modules/visual/`, `backend/app/modules/season/`.

## Lacunas

- Vídeo do card é etapa futura.
- Inventário/loadout e retrospectiva ainda não completos.
- Licenciamento de alguns assets pendente (ver `docs/brand/ASSETS.md`).
