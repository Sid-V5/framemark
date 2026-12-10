$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

# Deploys the judge build to the production environment that the sharing link installs.
# The token is read hidden and lives only in this PowerShell process.
if (-not $env:FORGE_EMAIL) { $env:FORGE_EMAIL = Read-Host 'Atlassian account email' }
if (-not $env:FORGE_API_TOKEN) {
  $secure = Read-Host 'Forge API token (hidden)' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $env:FORGE_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
forge whoami
if ($LASTEXITCODE -ne 0) { throw 'login check failed: check the email and token' }

Write-Host '== 1/4 judge manifest and build ==' -ForegroundColor Cyan
npm.cmd run variant:judge
if ($LASTEXITCODE -ne 0) { throw 'manifest variant failed' }
npm.cmd run build:forge
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
Write-Host '== 2/4 lint ==' -ForegroundColor Cyan
forge lint
if ($LASTEXITCODE -ne 0) { throw 'lint failed' }
Write-Host '== 3/4 deploy to production ==' -ForegroundColor Cyan
forge deploy --environment production --non-interactive --approve MAJOR_VERSION_RULE
if ($LASTEXITCODE -ne 0) { throw 'deploy failed' }
Write-Host '== 4/4 Runs on Atlassian check ==' -ForegroundColor Cyan
forge eligibility --environment production
Write-Host '== done. Tell Claude it finished. ==' -ForegroundColor Green
