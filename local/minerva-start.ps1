param(
    [Alias("check")][switch]$CheckOnly,
    [switch]$RestoreMigration,
    [switch]$Stop,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$LauncherArguments
)

$ErrorActionPreference = "Stop"
$checkOnly = $CheckOnly -or $LauncherArguments -contains "--check"
$webRoot = Join-Path $PSScriptRoot "Minerva"
$backendRoot = Join-Path $webRoot "backend"
$runtime = Join-Path $PSScriptRoot "runtime"
$logs = Join-Path $runtime "logs"
$webPort = 30142
$apiPort = 18000
$dbPort = 15432
$wikiPort = 13002
$webUrl = "http://127.0.0.1:$webPort"
$apiUrl = "http://127.0.0.1:$apiPort"
$wikiUrl = "http://127.0.0.1:$wikiPort"
$nodeRoot = Join-Path $runtime "node"
$node = Join-Path $nodeRoot "node.exe"
$gitRoot = Join-Path $runtime "git"
$venv = Join-Path $backendRoot ".venv"
$python = Join-Path $venv "Scripts\python.exe"
$pythonHome = Join-Path $backendRoot ".runtime\python\cpython-3.12.13-windows-x86_64-none"
$pgBin = Join-Path $backendRoot ".runtime\pgsql\bin"
$dbRoot = Join-Path $backendRoot ".data\postgres"
$wikiRoot = Join-Path $webRoot "services\wikijs\runtime"
$nextEntry = Join-Path $webRoot "node_modules\next\dist\bin\next"
$systemRoot = $env:SystemRoot
$stamp = Get-Date -Format yyyyMMdd-HHmmssfff
$startupLock = $null

function Require-File([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required file missing: $Path" }
}

function Set-LocalEnvironment {
    $env:USERPROFILE = Join-Path $runtime "home"
    $env:HOME = $env:USERPROFILE
    $env:APPDATA = Join-Path $env:HOME "AppData\Roaming"
    $env:LOCALAPPDATA = Join-Path $env:HOME "AppData\Local"
    $env:TEMP = Join-Path $runtime "tmp"
    $env:TMP = $env:TEMP
    $env:PI_CODING_AGENT_DIR = Join-Path $env:HOME ".pi\agent"
    $env:MINERVA_STATE_DIR = Join-Path $env:HOME ".pi\minerva"
    $env:NPM_CONFIG_CACHE = Join-Path $runtime "npm-cache"
    $env:NPM_CONFIG_PREFIX = Join-Path $runtime "npm-global"
    $env:PATH = @($nodeRoot, "$gitRoot\cmd", "$gitRoot\bin", "$pgBin", "$venv\Scripts",
        $systemRoot, "$systemRoot\System32", "$systemRoot\System32\WindowsPowerShell\v1.0") -join ";"
    $env:PI_TELEMETRY = "0"
    $env:NEXT_TELEMETRY_DISABLED = "1"
    $env:NODE_ENV = "development"
    $env:PYTHONHOME = $null
    $env:PYTHONPATH = $null
    $env:NODE_PATH = $null
    $env:MINERVA_WORKBENCH_STORE_PATH = $null
    $env:DATABASE_URL = "postgresql+psycopg://minerva@127.0.0.1:$dbPort/minerva"
    $env:MINERVA_DATA_API_URL = $apiUrl
    $env:WIKIJS_URL = $wikiUrl
    $env:WIKIJS_PUBLIC_URL = $wikiUrl
    $env:WIKIJS_API_TOKEN = $null
    $env:PGCONNECT_TIMEOUT = "4"
    foreach ($directory in @($env:APPDATA, $env:LOCALAPPDATA, $env:TEMP, $env:PI_CODING_AGENT_DIR, $env:MINERVA_STATE_DIR)) {
        New-Item -ItemType Directory -Path $directory -Force | Out-Null
    }
}

function Get-LocalListener([int]$Port) {
    $lines = & "$systemRoot\System32\netstat.exe" -ano -p tcp
    foreach ($line in $lines) {
        if ($line -match "^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0):$Port\s+0\.0\.0\.0:0\s+\S+\s+(\d+)\s*$") {
            $owner = Get-Process -Id ([int]$Matches[1]) -ErrorAction SilentlyContinue
            if ($owner) {
                if (-not $owner.Path -or -not $owner.Path.StartsWith("$PSScriptRoot\", [StringComparison]::OrdinalIgnoreCase)) {
                    throw "Port $Port belongs to a different installation (PID $($owner.Id))."
                }
                return $owner
            }
        }
    }
}

function Test-Ready([string]$Url) {
    try {
        (Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 4).StatusCode -eq 200
    } catch {
        $false
    }
}

function Start-LocalService([string]$Name, [int]$Port, [string]$ReadyUrl,
    [string]$Executable, [string]$Directory, [string[]]$Arguments, [int]$TimeoutSeconds) {
    $process = Get-LocalListener $Port
    if ($process -and (Test-Ready $ReadyUrl)) { return }
    if (-not $process) {
        $process = Start-Process -FilePath $Executable -WorkingDirectory $Directory -WindowStyle Hidden -ArgumentList $Arguments `
            -RedirectStandardOutput (Join-Path $logs "$stamp-$Name.stdout.log") `
            -RedirectStandardError (Join-Path $logs "$stamp-$Name.stderr.log") -PassThru
    }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if ((Get-LocalListener $Port) -and (Test-Ready $ReadyUrl)) { return }
        if ($process.HasExited) { throw "$Name exited with code $($process.ExitCode). See $logs" }
        Start-Sleep -Milliseconds 750
    } while ((Get-Date) -lt $deadline)
    throw "$Name did not become ready: $ReadyUrl. See $logs"
}

function Invoke-Postgres([string]$Database, [string]$Query) {
    $result = & "$pgBin\psql.exe" -X -w -h 127.0.0.1 -p $dbPort -U minerva -d $Database -tAc $Query
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL query failed for $Database." }
    return $result
}

function Start-LocalDatabase {
    $listener = Get-LocalListener $dbPort
    if (-not (Test-Path -LiteralPath (Join-Path $dbRoot "PG_VERSION"))) {
        if ($listener) { throw "PostgreSQL is listening before the local cluster was initialized." }
        & "$pgBin\initdb.exe" -D $dbRoot -U minerva --encoding=UTF8 --locale=C --auth-local=trust --auth-host=trust
        if ($LASTEXITCODE -ne 0) { throw "PostgreSQL cluster initialization failed." }
    }
    if (-not $listener) {
        & "$pgBin\pg_ctl.exe" -D $dbRoot -l (Join-Path $logs "postgres.log") -o "-h 127.0.0.1 -p $dbPort" -w start
        if ($LASTEXITCODE -ne 0) { throw "PostgreSQL start failed. See $logs" }
    }
    $dataDirectory = Invoke-Postgres "postgres" "SHOW data_directory"
    if ([IO.Path]::GetFullPath($dataDirectory) -ne [IO.Path]::GetFullPath($dbRoot)) {
        throw "The PostgreSQL listener does not use the application cluster."
    }
    foreach ($database in @("minerva", "minerva_wiki")) {
        if ((Invoke-Postgres "postgres" "SELECT 1 FROM pg_database WHERE datname='$database'") -ne "1") {
            & "$pgBin\createdb.exe" -w -h 127.0.0.1 -p $dbPort -U minerva $database
            if ($LASTEXITCODE -ne 0) { throw "Could not create $database." }
        }
        if ($RestoreMigration) {
            $dump = Join-Path $PSScriptRoot "migration\$database.dump"
            if ($database -eq "minerva") { Require-File $dump }
            if (-not (Test-Path -LiteralPath $dump)) { continue }
            $tableCount = Invoke-Postgres $database "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
            if ($tableCount -ne "0") { throw "Migration requires an empty local database: $database." }
            & "$pgBin\pg_restore.exe" -w -h 127.0.0.1 -p $dbPort -U minerva -d $database --single-transaction --no-owner --no-privileges $dump
            if ($LASTEXITCODE -ne 0) { throw "Could not restore $database." }
        }
    }
}

try {
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $startupLock = [IO.File]::Open((Join-Path $runtime "startup.lock"), "OpenOrCreate", "ReadWrite", "None")
    if ($Stop) {
        foreach ($port in @($webPort, $wikiPort, $apiPort)) {
            $owner = Get-LocalListener $port
            if ($owner) { Stop-Process -Id $owner.Id }
        }
        # A background Wiki may still be loading before the listener appears.
        $identity = Join-Path $runtime "wiki-process.txt"
        if (Test-Path -LiteralPath $identity) {
            $fields = [IO.File]::ReadAllText($identity).Split('|')
            if ($fields.Length -eq 2 -and $fields[0] -match '^[0-9]+$') {
                $pending = Get-Process -Id ([int]$fields[0]) -ErrorAction SilentlyContinue
                if ($pending -and $pending.Path -eq $node -and $pending.StartTime.ToUniversalTime().Ticks.ToString() -eq $fields[1]) {
                    $pending.Kill()
                    [void]$pending.WaitForExit(5000)
                }
            }
            Remove-Item -LiteralPath $identity
        }
        if (Get-LocalListener $dbPort) {
            & "$pgBin\pg_ctl.exe" -D $dbRoot -m fast -w stop
            if ($LASTEXITCODE -ne 0) { throw "PostgreSQL shutdown failed." }
        }
        exit 0
    }
    foreach ($file in @($node, $python, "$pythonHome\python.exe", "$gitRoot\cmd\git.exe", "$pgBin\postgres.exe", $nextEntry,
        (Join-Path $webRoot "vendor\pi-core\packages\coding-agent\package.json"))) {
        Require-File $file
    }
    Set-LocalEnvironment
    $venvConfig = Join-Path $venv "pyvenv.cfg"
    $config = @("home = $pythonHome", "include-system-site-packages = false", "version = 3.12.13") -join "`r`n"
    if (-not (Test-Path -LiteralPath $venvConfig) -or [IO.File]::ReadAllText($venvConfig).Trim() -ne $config) {
        [IO.File]::WriteAllText($venvConfig, "$config`r`n", (New-Object Text.UTF8Encoding($false)))
    }
    if ($checkOnly) {
        & $python -c "import sys, fastapi, uvicorn, psycopg; print('Python:', sys.executable, 'Base:', sys.base_prefix)"
        if ($LASTEXITCODE -ne 0) { throw "Python dependency check failed." }
        Push-Location -LiteralPath $webRoot
        try {
            & $node --input-type=module -e "import {fileURLToPath} from 'node:url'; import {sep} from 'node:path'; const id='@earendil-works/pi-coding-agent'; const p=fileURLToPath(import.meta.resolve(id)); if (!p.toLowerCase().startsWith(process.cwd().toLowerCase() + sep)) throw Error(p); await import(id); console.log('Pi Core:', p)"
            if ($LASTEXITCODE -ne 0) { throw "Pi Core dependency check failed." }
        } finally { Pop-Location }
        & $node --version
        exit 0
    }
    & $python (Join-Path $PSScriptRoot "relocate-state.py")
    if ($LASTEXITCODE -ne 0) { throw "Could not relocate the application state." }
    Start-LocalDatabase
    if ($RestoreMigration) { exit 0 }
    $wikiConfig = @"
port: $wikiPort
bindIP: 127.0.0.1
db:
  type: postgres
  host: 127.0.0.1
  port: $dbPort
  user: minerva
  pass: ''
  db: minerva_wiki
  ssl: false
  schema: public
logLevel: info
logFormat: default
offline: true
ha: false
dataPath: ./data
bodyParserLimit: 5mb
"@
    if (Test-Path -LiteralPath (Join-Path $wikiRoot "server\index.js")) {
        $wikiConfigPath = Join-Path $wikiRoot "config.yml"
        if (-not (Test-Path -LiteralPath $wikiConfigPath)) {
            [IO.File]::WriteAllText($wikiConfigPath, $wikiConfig, (New-Object Text.UTF8Encoding($false)))
        }
        $wikiToken = Join-Path $wikiRoot "..\api-token.txt"
        if (Test-Path -LiteralPath $wikiToken) { $env:WIKIJS_API_TOKEN = [IO.File]::ReadAllText($wikiToken).Trim() }
        try {
            Start-LocalService "wiki" $wikiPort "$wikiUrl/healthz" $node $wikiRoot @("server") 15
        } catch {
            Write-Warning "Wiki.js is unavailable. $($_.Exception.Message)"
        }
    }
    Start-LocalService "api" $apiPort "$apiUrl/api/health" $python $backendRoot @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$apiPort") 60
    $existingWeb = Get-LocalListener $webPort
    Start-LocalService "web" $webPort $webUrl $node $webRoot @(".\node_modules\next\dist\bin\next", "dev", "-H", "127.0.0.1", "-p", "$webPort") 240
    if (-not $existingWeb) { [IO.File]::WriteAllText((Join-Path $runtime "web-mode.txt"), "development") }
    Write-Output "Minerva is ready: $webUrl"
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($startupLock) { $startupLock.Dispose() }
}
