$failed = $false

git check-ignore -q .env
if ($LASTEXITCODE -ne 0) { Write-Host "FAIL: .env is not ignored"; $failed = $true }

$tracked = git ls-files | Where-Object { $_ -match '(^|/)\.env($|\.)' -and $_ -notmatch '\.env\.example$' }
if ($tracked) { Write-Host "FAIL: tracked env files: $tracked"; $failed = $true }

npm audit --audit-level=high
if ($LASTEXITCODE -ne 0) { Write-Host "FAIL: npm audit"; $failed = $true }

if ($failed) { exit 1 }
Write-Host "All checks passed"
