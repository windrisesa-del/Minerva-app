$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$local=Join-Path $root 'local'
$pg=Join-Path $local 'Minerva/backend/.runtime/pgsql/bin/psql.exe'
$database=Join-Path $local 'Minerva/backend/.data/postgres'
$report=Join-Path $PSScriptRoot ("validation-release.txt")
& {
    $rows=@(& "$env:SystemRoot\System32\netstat.exe" -ano -p tcp | Where-Object {$_ -match '^\s*TCP\s+127\.0\.0\.1:(30142|18000|15432|13002)\s+0\.0\.0\.0:0\s+LISTENING\s+\d+'})
    if($rows.Count -lt 3){throw "Core listeners missing"}
    foreach($line in $rows){
        if($line -match '^\s*TCP\s+127\.0\.0\.1:(\d+)\s+0\.0\.0\.0:0\s+LISTENING\s+(\d+)'){
            $port=$Matches[1]; $owner=Get-Process -Id ([int]$Matches[2])
            if(-not $owner.Path.StartsWith($local+'\',[StringComparison]::OrdinalIgnoreCase)){throw "Foreign owner $port"}
            "Listener ${port}: local owner; loopback only"
        }
    }
    $public=@(& "$env:SystemRoot\System32\netstat.exe" -ano -p tcp | Where-Object {$_ -match '^\s*TCP\s+0\.0\.0\.0:(30142|18000|15432|13002)\s+0\.0\.0\.0:0\s+LISTENING'})
    if($public.Count){throw "Unexpected wildcard listener"}
    $actual=& $pg -X -w -h 127.0.0.1 -p 15432 -U minerva -d postgres -tAc 'SHOW data_directory'
    if($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($actual) -ne [IO.Path]::GetFullPath($database)){throw "Wrong database directory"}
    'Postgres data directory: local installation'
    $health=Invoke-RestMethod 'http://127.0.0.1:18000/api/health' -TimeoutSec 15
    if($health.status -ne 'ok' -or $health.database -ne 'minerva'){throw 'API database health failed'}
    'FastAPI /api/health: 200, minerva SQL query passed'
    foreach($path in @('http://127.0.0.1:18000/api/overview','http://127.0.0.1:18000/api/assignments','http://127.0.0.1:30142/','http://127.0.0.1:30142/api/sessions','http://127.0.0.1:30142/api/agent/running','http://127.0.0.1:30142/api/models')){
        $url=$path
        if($path.EndsWith('/api/models')){
            $folder=Get-ChildItem "$local/runtime/home/.pi/agent/minerva-chats" -Directory | Where-Object {$_.Name -match '^[0-9a-f-]{36}$'} | Select-Object -First 1
            if($folder){$url+='?cwd='+[uri]::EscapeDataString($folder.FullName)}
        }
        $response=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 30
        if($response.StatusCode -ne 200){throw "$path failed"}
        "$path 200"
    }
    try {
        $wikiHealth=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:13002/healthz' -TimeoutSec 5
        "Wiki /healthz HTTP $($wikiHealth.StatusCode)"
    } catch { "Wiki /healthz unavailable: $($_.Exception.Message)" }
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$local/minerva-start.ps1" -CheckOnly
    if($LASTEXITCODE -ne 0){throw 'Bundled Pi/Python dependency check failed'}
    $marker=Get-Content (Join-Path $local 'runtime/layout-root.txt') -Raw
    if($marker.Trim() -ne $local){throw 'Relocation marker incorrect'}
    'Relocation root marker: matches installation'
    'All core validation checks completed'
} | Tee-Object -FilePath $report
