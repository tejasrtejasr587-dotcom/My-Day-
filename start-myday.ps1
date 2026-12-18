param(
    [switch]$LanSync
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoRoot

Write-Host "=== My-Day Spatial OS Launcher ===" -ForegroundColor Cyan

# 1. Ensure Python 3.11+ virtual environment
$VenvPy = Join-Path $RepoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    Write-Host "[1/5] Creating Python 3.11 virtual environment (.venv)..." -ForegroundColor Yellow
    if (Get-Command py -ErrorAction SilentlyContinue) {
        py -3.11 -m venv .venv
    } else {
        python -m venv .venv
    }
}

# 2. Ensure core Python dependencies are installed
$hasDeps = $true
& $VenvPy -c "import fastapi, uvicorn, pydantic_ai, mcp, yaml, pandas, rapidfuzz" 2>$null
if ($LASTEXITCODE -ne 0) { $hasDeps = $false }
if (-not $hasDeps) {
    Write-Host "[2/5] Installing Python dependencies from requirements.txt..." -ForegroundColor Yellow
    & $VenvPy -m pip install -r requirements.txt
} else {
    Write-Host "[2/5] Python dependencies verified." -ForegroundColor Green
}

# 3. Bootstrap ./config/ from ./config.templates/ if missing
$ConfigDir = Join-Path $RepoRoot "config"
$TemplatesDir = Join-Path $RepoRoot "config.templates"
New-Item -ItemType Directory -Force -Path (Join-Path $ConfigDir "skills") | Out-Null
foreach ($fname in @("USER.md", "MEMORY.md", "RULES.yaml", "mcp_servers.json")) {
    $dst = Join-Path $ConfigDir $fname
    $src = Join-Path $TemplatesDir $fname
    if (-not (Test-Path $dst) -and (Test-Path $src)) {
        Copy-Item $src $dst
        Write-Host "  Bootstrapped config\$fname"
    }
}
Get-ChildItem (Join-Path $TemplatesDir "skills\*.md") -ErrorAction SilentlyContinue | ForEach-Object {
    $dstSkill = Join-Path (Join-Path $ConfigDir "skills") $_.Name
    if (-not (Test-Path $dstSkill)) {
        Copy-Item $_.FullName $dstSkill
    }
}

# 4. Seed ./data/chronos.db if missing or empty
$DbPath = Join-Path $RepoRoot "data\chronos.db"
if (-not (Test-Path $DbPath) -or (Get-Item $DbPath).Length -lt 4096) {
    Write-Host "[3/5] Seeding 14-day synthetic behavioral dataset into data\chronos.db..." -ForegroundColor Yellow
    & $VenvPy scripts\seed_demo_data.py
} else {
    Write-Host "[3/5] Local SQLite database found (data\chronos.db)." -ForegroundColor Green
}

# 5. Ensure frontend dependencies exist
$NodeModules = Join-Path $RepoRoot "frontend\node_modules"
if (-not (Test-Path $NodeModules)) {
    Write-Host "[4/5] Installing frontend npm dependencies..." -ForegroundColor Yellow
    Push-Location (Join-Path $RepoRoot "frontend")
    npm install
    Pop-Location
} else {
    Write-Host "[4/5] Frontend dependencies verified." -ForegroundColor Green
}

$BindHost = if ($LanSync) { "0.0.0.0" } else { "127.0.0.1" }
if ($LanSync) {
    if (-not $env:MYDAY_SYNC_TOKEN) {
        Write-Host "LAN Sync requires MYDAY_SYNC_TOKEN (fail-closed binding on $BindHost)." -ForegroundColor Red
        Write-Host 'Set it first, e.g.: $env:MYDAY_SYNC_TOKEN = "<long random token>"' -ForegroundColor Yellow
        exit 1
    }
    $env:VITE_MYDAY_SYNC_TOKEN = $env:MYDAY_SYNC_TOKEN
}
$env:MYDAY_BIND_HOST = $BindHost
Write-Host "[5/5] Launching FastAPI ($BindHost`:8000) and Vite (localhost:5173)..." -ForegroundColor Cyan

if ($LanSync) {
    $lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
        Select-Object -First 1 -ExpandProperty IPAddress)
    if ($lanIp) {
        Write-Host "  Android Companion LAN Sync URL: http://$lanIp`:8000" -ForegroundColor Magenta
    }
    Write-Host "  LAN token auth: enabled (X-MyDay-Token header required)." -ForegroundColor Magenta
}

$beProc = Start-Process -FilePath $VenvPy -ArgumentList "-m", "uvicorn", "backend.main:app", "--host", $BindHost, "--port", "8000" -PassThru -NoNewWindow
$feProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev -- --port 5173" -WorkingDirectory (Join-Path $RepoRoot "frontend") -PassThru -NoNewWindow

Write-Host ""
Write-Host "  My-Day Spatial OS UI : http://localhost:5173" -ForegroundColor Green
Write-Host "  My-Day API Docs      : http://localhost:8000/docs" -ForegroundColor Green
Write-Host "  Press Ctrl+C to stop both servers." -ForegroundColor DarkGray
Write-Host ""

try {
    while (-not $beProc.HasExited -and -not $feProc.HasExited) {
        Start-Sleep -Seconds 1
    }
} finally {
    if ($beProc -and -not $beProc.HasExited) {
        Stop-Process -Id $beProc.Id -Force -ErrorAction SilentlyContinue
    }
    if ($feProc -and -not $feProc.HasExited) {
        Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
            Where-Object { $_.ParentProcessId -eq $feProc.Id } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Stop-Process -Id $feProc.Id -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Stopped My-Day servers cleanly." -ForegroundColor Yellow
}
