#requires -Version 5.1
<#
  Gate 1 — build reexecutável do mapa de código do JOGA.
  Uso:
    powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1
    powershell -ExecutionPolicy Bypass -File scripts/knowledge/build-map.ps1 -Force
  Escopo (D4): backend/app, backend/workers, mobile/src, web/src.
  Nunca usa LLM/API externa. Segredos são lidos apenas para o scan e nunca impressos.
#>
param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$graphify = Join-Path $root '.tools\graphify-venv\Scripts\graphify.exe'
$py = Join-Path $root '.tools\graphify-venv\Scripts\python.exe'
$outDir = Join-Path $root 'graphify-out'
$log = Join-Path $outDir 'build.log'
$info = Join-Path $outDir 'BUILD_INFO.txt'

if (-not (Test-Path $graphify)) {
  throw "Graphify não encontrado em $graphify. Rode scripts/knowledge/setup-graphify.ps1."
}
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$env:GRAPHIFY_BACKEND = 'none'
$env:GRAPHIFY_NO_CTA = '1'
$env:GRAPHIFY_NO_TIPS = '1'

"=== build $(Get-Date -Format o) ===" | Set-Content -Encoding utf8 $log
$forceArg = @()
if ($Force) { $forceArg = @('--force') }

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& $graphify update $root @forceArg --no-cluster 2>&1 | Tee-Object -FilePath $log -Append | Out-Null
$updateExit = $LASTEXITCODE
& $graphify cluster-only $root --no-label --no-viz 2>&1 | Tee-Object -FilePath $log -Append | Out-Null
$clusterExit = $LASTEXITCODE
$ErrorActionPreference = $prevEap

# Scan de segredos: compara valores reais dos .env com o conteúdo gerado, sem imprimir valores.
$leaks = 0
$checked = 0
foreach ($envFile in @('.env', '.env.supabase', '.env.deploy')) {
  $path = Join-Path $root $envFile
  if (-not (Test-Path $path)) { continue }
  foreach ($line in Get-Content $path) {
    if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.+)$') {
      $value = $matches[2].Trim().Trim('"').Trim("'")
      if ($value.Length -ge 6 -and $value -notmatch '^(true|false|localhost|development|production|test)$') {
        $checked++
        Get-ChildItem $outDir -Recurse -File | ForEach-Object {
          if (Select-String -Path $_.FullName -SimpleMatch -Pattern $value -Quiet -ErrorAction SilentlyContinue) {
            Write-Warning "Possível segredo de $envFile ($($matches[1])) em $($_.Name)"
            $script:leaks++
          }
        }
      }
    }
  }
}

$gitHead = (& git -C $root rev-parse HEAD)
$graphJson = Join-Path $outDir 'graph.json'
$statusPy = Join-Path $PSScriptRoot 'map_status.py'
$stat = & $py $statusPy $graphJson 2>&1 | Out-String
$graphMtime = (Get-Item $graphJson).LastWriteTimeUtc
$codeExt = @('.py', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.sql')
$newer = @(Get-ChildItem $root -Recurse -File -ErrorAction SilentlyContinue | Where-Object {
  $_.Extension -in $codeExt -and
  $_.FullName -notmatch '\\(node_modules|\.venv|\.tools|graphify-out|dist|build|\.git)\\' -and
  $_.LastWriteTimeUtc -gt $graphMtime
})
$freshness = if ($newer.Count -gt 0) { "STALE: $($newer.Count) arquivo(s) mais novo(s) que o mapa" } else { 'fresh' }
@(
  "built_at=$(Get-Date -Format o)"
  "git_head=$gitHead"
  "update_exit=$updateExit"
  "cluster_exit=$clusterExit"
  "secret_candidates_checked=$checked"
  "secret_leaks=$leaks"
  "scope=backend/app,backend/workers,backend/scripts,backend/migrations,mobile/src,web/src"
  "freshness=$freshness"
  ""
  $stat.Trim()
) | Set-Content -Encoding utf8 $info

Get-Content $info
if ($leaks -gt 0) { throw "Build abortado: $leaks possível(is) segredo(s) no graphify-out." }
if ($updateExit -ne 0 -and -not (Test-Path (Join-Path $outDir 'graph.json'))) { throw "Build falhou (update_exit=$updateExit)." }
