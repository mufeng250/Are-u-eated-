$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskDestination = Join-Path (Split-Path -Parent $taskRoot) ((Split-Path -Leaf $taskRoot) + '.zip')
$taskNames = @('docs','app','components','lib','mcp','cloudbase','public','scripts','tests','.env.example','.gitignore','AGENTS.md','README.md','DEMO.md','VALIDATION.md','next-env.d.ts','next.config.ts','package.json','package-lock.json','postcss.config.mjs','start-local.cmd','tsconfig.json','vitest.config.ts')
$taskPaths = $taskNames | ForEach-Object { Join-Path $taskRoot $_ }
Compress-Archive -LiteralPath $taskPaths -DestinationPath $taskDestination -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskArchive = [System.IO.Compression.ZipFile]::OpenRead($taskDestination)
try {
  if (-not ($taskArchive.Entries.FullName -match '^mcp[/\\]server\.ts$')) { throw 'MCP entry point missing.' }
  $taskSensitiveValues = @()
  $taskEnvPath = Join-Path $taskRoot '.env.local'
  if (Test-Path -LiteralPath $taskEnvPath) {
    $taskSensitiveValues = Get-Content -LiteralPath $taskEnvPath | Where-Object { $_ -match '^(AI_API_KEY|AI_VISION_API_KEY|CLOUDBASE_APIKEY|ADMIN_PASSWORD|SESSION_SECRET|TENCENTCLOUD_SECRETID|TENCENTCLOUD_SECRETKEY|TEST_USER_COOKIE)=' } | ForEach-Object { ($_ -split '=',2)[1].Trim().Trim('"') } | Where-Object { $_.Length -ge 20 }
  }
  foreach ($taskEntry in $taskArchive.Entries) {
    if ($taskEntry.FullName -match '(^|/)(\.env\.local|node_modules|\.next|\.git)(/|$)') { throw 'Excluded content found in source archive.' }
    $taskReader = [IO.StreamReader]::new($taskEntry.Open())
    try { $taskContent = $taskReader.ReadToEnd() } finally { $taskReader.Dispose() }
    foreach ($taskValue in $taskSensitiveValues) { if ($taskContent.Contains($taskValue)) { throw 'Credential detected in archive; do not distribute.' } }
  }
  Write-Output "Source archive ready: $taskDestination ($($taskArchive.Entries.Count) entries). Credential scan passed."
} finally { $taskArchive.Dispose() }
