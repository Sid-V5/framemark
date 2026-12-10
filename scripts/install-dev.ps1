. (Join-Path $PSScriptRoot 'forge.ps1') whoami
Write-Host '== install on demo site (answer the prompts) ==' -ForegroundColor Cyan
forge install --environment development --site one-atlas-zmfw.atlassian.net --product jira
Write-Host '== Runs on Atlassian eligibility ==' -ForegroundColor Cyan
forge eligibility --environment development
Write-Host '== done. Tell Claude it finished. ==' -ForegroundColor Green
