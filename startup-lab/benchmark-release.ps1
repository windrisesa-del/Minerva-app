param([int]$Count=5,[switch]$Resident,[switch]$Dev,[switch]$Capture,[switch]$KeepLast,[switch]$StopOnly,[string]$Label='release')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$exe=Join-Path $root 'Minerva.exe'
$log=Join-Path $root 'local/runtime/logs/startup.tsv'
$env:MINERVA_STARTUP_TRACE='1'
function Close-Desktop {
    foreach($p in @(Get-Process Minerva -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $exe})){
        if(!$p.CloseMainWindow() -or !$p.WaitForExit(15000)){throw 'Window did not close'}
    }
}
function Stop-Desktop {
    Close-Desktop
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$root/local/minerva-start.ps1" -Stop
    if($LASTEXITCODE){throw 'Stop failed'}
    for($i=0;$i -lt 20;$i++){
        $listeners=@(netstat.exe -ano -p tcp | Where-Object {$_ -match '\s(?:127\.0\.0\.1|0\.0\.0\.0):(30142|18000|15432|13002)\s+0\.0\.0\.0:0\s+LISTENING'})
        $children=@(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='postgres.exe' OR Name='python.exe' OR Name='msedgewebview2.exe' OR Name='Minerva.exe'" | Where-Object {$_.ExecutablePath -like "$root\local\*" -or $_.ExecutablePath -eq $exe -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like "*$root\local\runtime\profiles\*")})
        if(!$listeners.Count -and !$children.Count){'Stopped: 0 processes, 0 listeners';return}
        Start-Sleep -Milliseconds 250
    }
    throw 'Not fully stopped'
}
if($StopOnly){Stop-Desktop;return}
if($Capture){
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices; public class CaptureWindow {
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h,IntPtr dc,uint f);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    public struct Rect {public int left,top,right,bottom;} }'
    [void][CaptureWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
}
function Save-Frame($name){
    $p.Refresh()
    $h=$p.MainWindowHandle
    $rect=New-Object CaptureWindow+Rect
    if(![CaptureWindow]::GetWindowRect($h,[ref]$rect)){throw 'Missing window'}
    $b=New-Object Drawing.Bitmap (($rect.right-$rect.left),($rect.bottom-$rect.top))
    $g=[Drawing.Graphics]::FromImage($b)
    $dc=$g.GetHdc()
    $ok=[CaptureWindow]::PrintWindow($h,$dc,2)
    $g.ReleaseHdc($dc)
    $g.Dispose()
    if(!$ok){throw 'Missing screenshot'}
    $b.Save("$PSScriptRoot/$name.png",[Drawing.Imaging.ImageFormat]::Png)
    $b.Dispose()
}
$scenario=if($Resident){'resident'}else{'cold'}
for($j=0;$j -lt $Count;$j++){
    if($Resident){Close-Desktop}else{Stop-Desktop}
    $dir=Join-Path "$PSScriptRoot/results" ("$Label-$scenario-"+(Get-Date -Format yyyyMMdd-HHmmssfff))
    New-Item -ItemType Directory $dir | Out-Null
    if(Test-Path $log){Copy-Item $log "$dir/previous.txt"; Clear-Content $log}
    $launch=@{FilePath=$exe;WorkingDirectory=$root;PassThru=$true}
    if($Dev){$launch.ArgumentList='--dev'}
    $timer=[Diagnostics.Stopwatch]::StartNew()
    $t0=[Diagnostics.Stopwatch]::GetTimestamp()
    $p=Start-Process @launch
    $freq=[Diagnostics.Stopwatch]::Frequency
    [IO.File]::WriteAllText("$dir/driver.tsv",("$t0"+[char]9+"$freq"+[char]9+"driver.launch"+[Environment]::NewLine))
    $before=$false
    $fade=$false
    do {
        Start-Sleep -Milliseconds 20
        if($p.HasExited){throw 'Window exited'}
        $events=@(Get-Content $log -ErrorAction SilentlyContinue)
        if($events -match 'host.startup-error'){throw ($events -join ' ')}
        if($Capture -and !$before -and ($events -match 'host.splash-ready')){
            Start-Sleep -Milliseconds 850
            Save-Frame 'release-splash'
            $before=$true
        }
        if($Capture -and !$fade -and ($events -match 'host.reveal')){
            Start-Sleep -Milliseconds 70
            Save-Frame 'release-fade'
            $fade=$true
        }
        if($timer.Elapsed.TotalSeconds -gt 270){throw 'No ready and interactive pair'}
    }until(($events -match 'host.startup-ready') -and ($events -match 'host.interactive'))
    $end=[long](($events -match 'host.interactive')[0].Split([char]9)[0])
    "$dir $([math]::Round(($end-$t0)*1000/$freq,3)) ms"
    if($Capture){Start-Sleep -Milliseconds 900;Save-Frame 'release-workspace'}
    Copy-Item $log "$dir/host.tsv"
}
if(!$KeepLast){Stop-Desktop}
