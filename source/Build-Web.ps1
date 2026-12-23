$ErrorActionPreference='Stop'
$local=Join-Path (Split-Path -Parent $PSScriptRoot) 'local'
$web=Join-Path $local 'Minerva'
$runtime=Join-Path $local 'runtime'
$node=Join-Path $runtime 'node/node.exe'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:PI_TELEMETRY='0'
$env:NODE_ENV='production'
$env:USERPROFILE=Join-Path $runtime 'home'
$env:HOME=$env:USERPROFILE
$env:APPDATA=Join-Path $env:HOME 'AppData/Roaming'
$env:LOCALAPPDATA=Join-Path $env:HOME 'AppData/Local'
$env:TEMP=Join-Path $runtime 'tmp'
$env:TMP=$env:TEMP
$env:PI_CODING_AGENT_DIR=Join-Path $env:HOME '.pi/agent'
$env:MINERVA_STATE_DIR=Join-Path $env:HOME '.pi/minerva'
$env:MINERVA_DATA_API_URL='http://127.0.0.1:18000'
$env:DATABASE_URL='postgresql+psycopg://minerva@127.0.0.1:15432/minerva'
$env:WIKIJS_URL='http://127.0.0.1:13002'
$env:WIKIJS_PUBLIC_URL=$env:WIKIJS_URL
$env:MINERVA_WORKBENCH_STORE_PATH=$null
$env:NODE_PATH=$null
$env:PATH=(Join-Path $runtime 'node')+';'+(Join-Path $runtime 'git/cmd')+';'+$env:SystemRoot+';'+(Join-Path $env:SystemRoot 'System32')
Push-Location $web
try {
  & $node node_modules/next/dist/bin/next build --webpack
  if($LASTEXITCODE -ne 0) { throw "Production build failed ($LASTEXITCODE)"}
  'Production build completed'
} finally { Pop-Location }
