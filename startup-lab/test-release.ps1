$lab=$PSScriptRoot
$root=Split-Path -Parent $lab
$env:HOME=Join-Path $lab 'test-home'
$env:USERPROFILE=$env:HOME
$env:PI_CODING_AGENT_DIR=Join-Path $env:HOME '.pi/agent'
$env:MINERVA_STATE_DIR=Join-Path $env:HOME '.pi/minerva'
$env:APPDATA=Join-Path $env:HOME 'AppData/Roaming'
$env:LOCALAPPDATA=Join-Path $env:HOME 'AppData/Local'
$env:TEMP=Join-Path $env:HOME 'tmp'
$env:TMP=$env:TEMP
$env:PI_OFFLINE=$null
$env:PI_TELEMETRY='0'
$env:PATH="$root\local\runtime\node;$root\local\runtime\git\cmd;"+$env:PATH
foreach($dir in @($env:PI_CODING_AGENT_DIR,$env:MINERVA_STATE_DIR,$env:TEMP,$env:APPDATA,$env:LOCALAPPDATA)){New-Item -ItemType Directory -Path $dir -Force | Out-Null}
Push-Location "$root/local/Minerva"
try {
  & "$root/local/runtime/node/node.exe" --experimental-strip-types --test --test-timeout=60000 "app/**/*.test.mjs" "components/**/*.test.mjs" "hooks/**/*.test.mjs" "lib/**/*.test.mjs" "public/**/*.test.mjs" *> "$lab/release-tests.txt"
  Get-Content "$lab/release-tests.txt" | Select-String "^ℹ " | Select-Object -Last 8
} finally {Pop-Location}
