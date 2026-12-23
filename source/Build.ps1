param(
    [Parameter(Mandatory = $true)][string]$OutputPath,
    [switch]$WinUIPreview,
    [string]$DotNet = 'dotnet',
    [string]$ProjectDirectory
)

$ErrorActionPreference = 'Stop'
$appDirectory = Split-Path -Parent $PSScriptRoot
if (-not $ProjectDirectory) {
    $ProjectDirectory = [IO.File]::ReadAllText((Join-Path $appDirectory 'minerva-source.txt')).Trim()
}
if (-not [IO.Path]::IsPathRooted($projectDirectory)) {
    $projectDirectory = Join-Path $appDirectory $projectDirectory
}
$webRoot = Join-Path $projectDirectory 'Minerva'
$theme = [IO.File]::ReadAllText((Join-Path $webRoot 'app/globals.css'))
$themeRules = @(
    foreach ($selector in @(':root', 'html.dark')) {
        $rule = [regex]::Match($theme, '(?m)^' + [regex]::Escape($selector) + '\s*\{[^}]+\}')
        if (-not $rule.Success) { throw "Theme tokens missing for $selector." }
        $rule.Value
    }
)
$styles = [IO.File]::ReadAllText((Join-Path $webRoot 'app/startup-splash.css'))
$page = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'startup.html'))
$page = $page.Replace('/* web-theme-tokens */', ($themeRules -join "`n"))
$page = $page.Replace('/* web-startup-styles */', $styles)

$resourcePath = Join-Path ([IO.Path]::GetTempPath()) ('minerva-startup-' + [guid]::NewGuid() + '.html')
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$manifest = Join-Path $PSScriptRoot 'Minerva.manifest'
$icon = Join-Path $webRoot 'app\favicon.ico'
$webViewCore = Join-Path $appDirectory 'Microsoft.Web.WebView2.Core.dll'
$webViewForms = Join-Path $appDirectory 'Microsoft.Web.WebView2.WinForms.dll'
$sources = @((Join-Path $PSScriptRoot 'Minerva.cs'), (Join-Path $PSScriptRoot 'WindowTitleBar.cs'), (Join-Path $PSScriptRoot 'NativeStartup.cs'))
try {
    [IO.File]::WriteAllText($resourcePath, $page, [Text.Encoding]::UTF8)
    if ($WinUIPreview) {
        $project = Join-Path $PSScriptRoot 'Minerva.WinUI.csproj'
        & $DotNet publish $project -c Release --no-self-contained -o $OutputPath `
            "-p:MinervaStartupPage=$resourcePath" "-p:MinervaIcon=$icon"
        if ($LASTEXITCODE -ne 0) { throw "Minerva WinUI preview build failed ($LASTEXITCODE)." }
        [IO.File]::WriteAllText((Join-Path $OutputPath 'minerva-source.txt'), (Resolve-Path -LiteralPath $projectDirectory).Path)
        return
    }
    & $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$OutputPath" `
        "/win32manifest:$manifest" "/win32icon:$icon" `
        "/resource:$resourcePath,Minerva.Startup.html" `
        "/reference:$webViewCore" "/reference:$webViewForms" "/reference:System.Web.Extensions.dll" @sources
    if ($LASTEXITCODE -ne 0) { throw "Minerva compilation failed ($LASTEXITCODE)." }
} finally {
    Remove-Item -LiteralPath $resourcePath -ErrorAction SilentlyContinue
}
