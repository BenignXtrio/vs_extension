# Package safety settings for the Searcheek web app and VS Code extension only.
# Writes a .npmrc inside each project. Global npm settings are not changed.
#
# Run:  powershell -ExecutionPolicy Bypass -File .\harden-searcheek.ps1
param(
    [string[]]$Projects = @('D:\searcheek_with_landing', 'E:\Tunip\extensions\vscode'),
    [switch]$Audit
)

$ErrorActionPreference = 'Stop'

$Settings = [ordered]@{
    'save-exact'      = 'true'
    'min-release-age' = '3'     # days; needs npm 11.10 or later
    'engine-strict'   = 'true'
    'audit-level'     = 'high'
}

$npmVersion = [version]((npm --version) -replace '-.*$', '')
if ($npmVersion -lt [version]'11.10.0') {
    Write-Warning "npm $npmVersion ignores min-release-age. Upgrade: npm install -g npm@latest"
}

foreach ($project in $Projects) {
    if (-not (Test-Path (Join-Path $project 'package.json'))) {
        Write-Warning "Skipped $project (no package.json)"
        continue
    }

    $file = Join-Path $project '.npmrc'
    $lines = @()
    if (Test-Path $file) { $lines = @(Get-Content $file) }

    # Keep any other lines you already have; replace only the keys managed here.
    foreach ($key in $Settings.Keys) {
        $lines = @($lines | Where-Object { $_ -notmatch "^\s*$([regex]::Escape($key))\s*=" })
    }
    foreach ($key in $Settings.Keys) { $lines += "$key=$($Settings[$key])" }

    Set-Content -Path $file -Value $lines -Encoding Ascii
    Write-Host "Updated $file"

    if (-not (Test-Path (Join-Path $project 'package-lock.json'))) {
        Write-Warning "$project has no package-lock.json. Run npm install and commit the lock file."
        continue
    }

    if ($Audit) {
        Push-Location $project
        try {
            npm audit --omit=dev --audit-level=high
            if ($LASTEXITCODE -ne 0) { Write-Warning "$project has audit findings or the audit failed." }
        } finally {
            Pop-Location
        }
    }
}