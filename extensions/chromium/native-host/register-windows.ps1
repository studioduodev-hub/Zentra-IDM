param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionId,
  [string]$ZentraExePath = "C:\Program Files\Zentra\zentra.exe"
)

$ErrorActionPreference = "Stop"

$manifestDir = Join-Path $env:LOCALAPPDATA "Zentra\NativeMessaging"
New-Item -ItemType Directory -Force -Path $manifestDir | Out-Null

$manifestPath = Join-Path $manifestDir "app.zentra.desktop.json"
$manifest = @{
  name = "app.zentra.desktop"
  description = "Zentra Download Manager Native Messaging Host"
  path = $ZentraExePath
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json -Depth 4

Set-Content -Path $manifestPath -Value $manifest -Encoding UTF8

# Register for Google Chrome and Microsoft Edge (current user only — no admin required)
$regKeys = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\app.zentra.desktop",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\app.zentra.desktop"
)

foreach ($key in $regKeys) {
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name "(Default)" -Value $manifestPath
}

Write-Host "Registered Zentra Native Messaging host at: $manifestPath"
Write-Host "Allowed origin: chrome-extension://$ExtensionId/"
