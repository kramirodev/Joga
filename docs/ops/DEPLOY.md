---
title: Deploy e build
status: IMPLEMENTED
domain: ops
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - deploy
  - Dockerfile
  - render.yaml
  - mobile/app.json
adr_refs: [ADR-0028, ADR-0053]
supersedes: []
---

# Deploy e build

Síntese de `docs/DEPLOY_DEMO.md` e `docs/BUILD_ANDROID.md`.
O passo a passo local está em `docs/ops/RUNBOOK.md`.

## Deploy de demonstração

- Um único serviço web Docker (`Dockerfile`, `render.yaml`) serve API e painel na mesma
  origem.
- `deploy/start.sh` roda `alembic upgrade head` e sobe `uvicorn app.main:app`; em seguida
  inicia `python -m workers.notification_dispatch`.
- Banco: PostgreSQL/PostGIS externo; variáveis em `.env` (nunca versionado).
- E-mail transacional tem workflow próprio em `.github/workflows/email-worker.yml`.
- Modo demo: `JOGA_DEMO_MODE`/flags equivalentes, sem PSP real (ADR 0053).

## Build Android

- Build local exige JDK 17 e Android SDK em `.tools/`.
- Caminho curto para evitar MAX_PATH no Windows.
- Alvo `arm64-v8a` para o APK de demonstração.
- Assinatura de demo; não usar credenciais reais em teste.
- Guarda de URL/ambiente para não apontar build de demo para produção.

## Limitações

- Não há worker service declarado no `render.yaml`; o worker sobe dentro do container.
- Push real depende de `JOGA_EXPO_PUSH_URL`; sem ele, nada é enviado.
- Deploy do painel web de produção ainda não tem ambiente dedicado.
- Dinheiro real permanece bloqueado até 14B e pareceres.

## Referências

- Runbook: `docs/ops/RUNBOOK.md`.
- Setup do mapa de código: `docs/development/SETUP.md`.
- Arquivos integrais: `docs/DEPLOY_DEMO.md`, `docs/BUILD_ANDROID.md`.
