---
title: Testes
status: IMPLEMENTED
domain: development
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/tests
  - mobile/src
  - web/src
adr_refs: []
supersedes: []
---

# Testes

Comandos reais, extraídos das configurações do repositório. Não invente comandos.

## Backend

Configuração em `backend/pyproject.toml` (`testpaths = ["tests"]`, `pythonpath = ["."]`).

```powershell
cd backend
.\.venv\Scripts\python -m pytest
```

- Testes de integração usam PostgreSQL de teste isolado; não aponte para produção.
- Cobertura crítica esperada: autorização negativa, idempotência, concorrência, replay,
  webhook, rating aplicado uma vez, ledger balanceado, CPF único.
- Não desabilite teste, type check ou lint para “fazer passar”.

## Mobile

Scripts em `mobile/package.json`:

```powershell
cd mobile
npm test
npm run typecheck
npm run lint
```

Testes de estado/UI usam `node --test` sobre arquivos `.test.mjs`.

## Painel web

Scripts em `web/package.json`:

```powershell
cd web
npm test
npm run typecheck
npm run build
```

`npm run build` inclui `tsc --noEmit`, `vite build` e `check-csp.mjs`.

## Mapa de código (não é teste de aplicação)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1
powershell -ExecutionPolicy Bypass -File .opencode/skills/token/scripts/token.ps1 status
```

## O que não foi executado nesta missão

A missão de documentação **não rodou** a suíte da aplicação para não alterar estado nem
gerar custos. Os números citados em `PLANS.md` (ex.: 595 passed) são históricos, não
medições desta entrega.
