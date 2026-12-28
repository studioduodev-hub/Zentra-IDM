@echo off
title Zentra Download Manager
cd /d "%~dp0"

echo [1/3] Starting Zentra Real Download Engine (http://127.0.0.1:49322)...
start "Zentra Engine" cmd /k "node server\zentra-server.mjs"

echo [2/3] Waiting for engine to be ready...
powershell -NoProfile -Command "for ($i=0; $i -lt 15; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 'http://127.0.0.1:49322/api/platform'; if ($r.StatusCode -eq 200) { Write-Host 'Engine READY!'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }"

echo [3/3] Starting Zentra UI (http://localhost:1420)...
start "" "http://localhost:1420"
npm run dev
