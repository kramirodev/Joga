---
title: Privacidade e proteção de dados
status: PARTIAL
domain: security
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/profile/cpf.py
  - backend/app/modules/fiscal
  - backend/app/core/observability.py
adr_refs: [ADR-0024, ADR-0027, ADR-0049, ADR-0065]
supersedes: []
---

# Privacidade e proteção de dados

Síntese de `docs/PRIVACIDADE_CPF_E_RETENCAO.md`. Não é parecer jurídico.

## CPF

- Um CPF = uma conta: hash com índice único (ADR 0065).
- Valor cifrado com AES-256-GCM e `cpf_key_id`; nunca exposto em resposta ou log.
- Remover o CPF do perfil preserva o snapshot fiscal.
- Paths: `backend/app/modules/profile/cpf.py`,
  `backend/app/modules/fiscal/models.py`.

## Minimização

- Telefone é contato, não identidade civil.
- Localização só em primeiro plano; alternativa manual obrigatória.
- Sem rastreamento contínuo em segundo plano.
- Logs sem PII; request ID em vez de conteúdo sensível
  (`backend/app/core/observability.py`).

## Retenção

- Resultados e comunicação têm retenção **provisória** (ADR 0024 e 0027) até revisão LGPD
  na Fase 19A.
- Evidência de disputa é textual, privada e limitada.
- Contexto de moderação é limitado (até 5 mensagens + janela).
- Direitos do titular, exclusão de conta e devolução de saldo dependem de 19A.

## Dados financeiros

- CPF do tomador e valores ficam no documento fiscal como snapshot.
- Ledger e histórico são append-only; correção é evento compensatório.
- Custódia B no protótipo; C na produção, ainda não contratada.

## Pendências

- Política definitiva de retenção, bases legais e exclusão: `docs/legal/PENDENCIAS.md`.
- Parecer LGPD: `docs/legal/PARECERES.md`.
- Arquivo integral: `docs/PRIVACIDADE_CPF_E_RETENCAO.md`.
