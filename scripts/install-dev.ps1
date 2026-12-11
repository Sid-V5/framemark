param([string]$Site = $env:FORGE_SITE)
if (-not $Site) { $Site = Read-Host 'Target Jira Cloud site (e.g. your-site.atlassian.net)' }
. (Join-Path $PSScriptRoot 'forge.ps1') whoami
Write-Host '== install on target site (answer the prompts) ==' -ForegroundColor Cyan
forge install --environment development --site $Site --product jira
Write-Host '== Runs on Atlassian eligibility ==' -ForegroundColor Cyan
forge eligibility --environment development
Write-Host '== Development install complete ==' -ForegroundColor Green
