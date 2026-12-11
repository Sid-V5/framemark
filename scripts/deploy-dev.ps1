param([string]$Site = $env:FORGE_SITE)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $Site) { $Site = Read-Host 'Target Jira Cloud site (e.g. your-site.atlassian.net)' }

# Forge did not persist the login on this machine, so use its documented env-var login.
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

Write-Host '== 1/5 build ==' -ForegroundColor Cyan
npm.cmd run build:forge
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
if ((Get-Content manifest.yml -Raw) -match 'REPLACE_ME') {
  Write-Host '== 2/5 register (answer the prompts) ==' -ForegroundColor Cyan
  forge register FrameMark
  if ($LASTEXITCODE -ne 0) { throw 'register failed' }
} else { Write-Host '== 2/5 already registered ==' -ForegroundColor Cyan }
Write-Host '== 3/5 lint ==' -ForegroundColor Cyan
forge lint
Write-Host '== 4/5 deploy ==' -ForegroundColor Cyan
forge deploy --environment development --non-interactive --approve MAJOR_VERSION_RULE
if ($LASTEXITCODE -ne 0) { throw 'deploy failed' }
Write-Host '== 5/5 upgrade the install on the target site (answer the prompts) ==' -ForegroundColor Cyan
forge install --upgrade --environment development --site $Site --product jira
forge eligibility --environment development
Write-Host '== Development deploy complete ==' -ForegroundColor Green
