#requires -Version 5.1
<#
  Gate 1 — instalação local do Graphify (sem global, sem admin).
  Cria .tools/graphify-venv e instala a versão pinada em .tools/graphify-requirements.txt.
  Uso: powershell -ExecutionPolicy Bypass -File scripts/knowledge/setup-graphify.ps1
#>
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$venv = Join-Path $root '.tools\graphify-venv'
$req = Join-Path $root '.tools\graphify-requirements.txt'

if (-not (Test-Path $req)) { throw "Requirements não encontrado: $req" }
if (-not (Test-Path $venv)) {
  python -m venv $venv
  if ($LASTEXITCODE -ne 0) { throw "Falha ao criar venv em $venv" }
}

$pip = Join-Path $venv 'Scripts\pip.exe'
$py = Join-Path $venv 'Scripts\python.exe'
& $py -m pip install --upgrade pip --quiet
& $py -m pip install --requirement $req --quiet
if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar dependências de $req" }

& $py -m pip freeze | Set-Content -Encoding ascii (Join-Path $root '.tools\graphify-lock.txt')
& (Join-Path $venv 'Scripts\graphify.exe') --version
Write-Host "Graphify instalado em $venv (local, sem privilégio administrativo)."
