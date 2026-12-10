# Usage: powershell -ExecutionPolicy Bypass -File scripts\forge.ps1 <forge args...>
# Forge does not persist logins on this machine, so read the token hidden for this process only.
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:FORGE_EMAIL) { $env:FORGE_EMAIL = Read-Host 'Atlassian account email' }
if (-not $env:FORGE_API_TOKEN) {
  $secure = Read-Host 'Forge API token (hidden)' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $env:FORGE_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
forge @args
