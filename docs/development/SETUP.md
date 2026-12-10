---
title: Setup do ambiente e do mapa de código
status: IMPLEMENTED
domain: development
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - scripts/knowledge
adr_refs: []
supersedes: []
---

# Setup — ambiente e mapa de código

Este documento cobre a infraestrutura de conhecimento (Gates 1 e 2). Não substitui o
runbook da aplicação (`docs/RUNBOOK.md`).

## Versões medidas (2026-12-05)

| Ferramenta | Versão / caminho |
|---|---|
| Python | 3.13.14 (`python`); 3.13.12 (`py`) |
| pip | 25.3 |
| Git | 2.53.0.windows.1 |
| Git Bash | 5.2.37 (x86_64-pc-msys) em `C:\Program Files\Git\bin\bash.exe` |
| WSL | WSL2 instalado, **sem distribuição** |
| Node | 24.22.1 em `.tools/nodejs/node-v24.22.1-win-x64` (não está no PATH global) |
| uv / pipx | ausentes |
| Graphify | `graphifyy==0.9.127` em `.tools/graphify-venv` |

## Graphify (local, pinado)

Instalação **local**, sem privilégio administrativo:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/knowledge/setup-graphify.ps1
```

- Venv: `.tools/graphify-venv/`
- Pin: `.tools/graphify-requirements.txt` (`graphifyy==0.9.127`)
- Lock: `.tools/graphify-lock.txt` (31 pacotes)
- Nada é instalado globalmente e nenhum arquivo em `~/.claude/` é tocado.

## Build do mapa

```powershell
powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1
# reconstruir do zero:
powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1 -Force
```

Escopo (D4 estendido): `backend/app`, `backend/workers`, `backend/scripts`,
`backend/migrations`, `mobile/src`, `web/src`.
Exclusões explícitas em `.graphifyignore`: docs, harness, founder, prototypes, telas,
infra, deploy, `.tools`, `.opencode`, testes, caches, `node_modules`, `.venv`, `dist`,
`build` e todos os `.env*`.

O build é **AST local** (`GRAPHIFY_BACKEND=none`, `--no-cluster`/`--no-label`): nenhuma
chamada de LLM, nenhum código ou documento enviado a API externa.

Saída registrada em `graphify-out/BUILD_INFO.txt` e `graphify-out/build.log`.
Resumo do mapa: `python scripts/knowledge/map_status.py` (sem argumento usa
`graphify-out/graph.json`).

## Scripts de conhecimento

| Script | Função |
|---|---|
| `build-map.ps1` | build/atualização do mapa (D4 estendido) |
| `build_index.py` | gera `docs/index.json` |
| `build_adr_index.py` | gera `docs/decisions/INDEX.md` (75 ADRs) |
| `build_views.py` | gera `docs/views/*-estado-e-plano.md` |
| `build_disposition.py` | gera o manifesto de preservação |
| `verify_disposition.py` | gate: hash + frase + destino (bloqueia perda) |
| `check_docs.py` | links, front-matter, ADR único, views frescas, código intacto |
| `map_status.py` | resumo de nós/arestas/comunidades |

### Resultado medido do build

| Métrica | Valor |
|---|---|
| Arquivos-fonte no mapa | 482 |
| Nós | 7.147 |
| Arestas | 28.645 |
| Comunidades | 149 |
| `graph.json` | ≈ 10,3 MB |
| Fora do D4 | 0 arquivo |
| Candidatos a segredo verificados | 5 |
| Vazamentos encontrados | **0** |

`graphify-out/` é artefato regenerável e fica fora do Git via `.git/info/exclude` (D2),
sem editar `.gitignore`.

## Skill `/token`

- Skill: `.opencode/skills/token/SKILL.md`
- Comando: `.opencode/commands/token.md`
- Helper: `.opencode/skills/token/scripts/token.sh` (algoritmo upstream) +
  `.opencode/skills/token/scripts/token.ps1` (wrapper Windows)

Comandos:

| Comando | Efeito |
|---|---|
| `/token` | status; se não houver mapa, build |
| `/token status` | nós/arestas/comunidades, tokens, frescor |
| `/token build` | build/atualização AST |
| `/token from scratch` | rebuild com `--force` |
| `/token query "..."` | consulta ao mapa (atualiza se velho) |
| `/token strict` | checagem **advisory** de mapa desatualizado |

Frescor: compara `git_head` gravado em `BUILD_INFO.txt` com `git rev-parse HEAD` e,
também, arquivos de código mais novos que `graph.json`. O status informa
“mapa desatualizado desde `<sha>`”.

## Limitações no Windows

- `token.sh` exige Bash (Git Bash ou WSL). `bash` no PATH resolve para WSL sem distro;
  por isso o wrapper usa explicitamente o Git Bash.
- PowerShell 5.1 trata `stderr` de executáveis nativos como erro; os scripts capturam a
  saída e não abortam por warnings do Graphify.
- Node não está no PATH global; use `.tools/nodejs/...` quando precisar.
- O mapa não cobre migrações, testes nem docs; perguntas sobre eles exigem grep/leitura.

## Reproduzir a validação (AC-1 e AC-2)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1
powershell -ExecutionPolicy Bypass -File .opencode/skills/token/scripts/token.ps1 status
powershell -ExecutionPolicy Bypass -File .opencode/skills/token/scripts/token.ps1 query "onde o matchmaking e formado e quais arquivos executam"
```

Para testar o frescor, toque um arquivo de código e rode `status` (deve sair com 4 e
dizer “STALE”); depois `build` e `status` (deve voltar a 0).
