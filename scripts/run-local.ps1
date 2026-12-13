# ВАЖНО: этот файл должен оставаться в UTF-8 **с BOM** и с переводами строк CRLF.
# run-local.cmd запускает Windows PowerShell 5.1, а он без BOM читает кириллицу как ANSI
# и падает с синтаксическими ошибками («Unexpected token»). Не сохраняйте его «UTF-8 без BOM».
<#
.SYNOPSIS
    Запуск «Дорожного Контроля» на Windows без Docker одной командой.

.DESCRIPTION
    Нужны установленные PostgreSQL 16, Python 3.12+ и Node.js 22 LTS. Скрипт сам:
      1) проверяет программы;
      2) при первом запуске создаёт в PostgreSQL пользователя dk и базу dk (спросит пароль postgres);
      3) ставит зависимости бэкенда в отдельное окружение %LOCALAPPDATA%\dorozhny-kontrol\venv
         (короткий путь — иначе Windows не загружает библиотеки, если проект лежит глубоко);
      4) применяет миграции и заливает демо-данные (только в пустую базу);
      5) собирает фронтенд (если менялся) и запускает всё на одном порту: http://localhost:8000.
    Повторный запуск пропускает уже сделанные шаги. Остановить — Ctrl+C.

.EXAMPLE
    .\run-local.cmd
    .\run-local.cmd -Port 8080
    .\run-local.cmd -ResetDemo      # удалить все заявки и создать демо-данные заново
    .\run-local.cmd -Lan            # открыть доступ с других устройств в сети (телефон)
#>
[CmdletBinding()]
param(
    [int]$Port = 8000,
    [string]$DbHost = "localhost",
    [int]$DbPort = 5432,
    [string]$DbPassword = "dk-local-password",
    [string]$DataDir = (Join-Path $env:LOCALAPPDATA "dorozhny-kontrol"),
    [switch]$ResetDemo,
    [switch]$Lan,
    [switch]$NoBrowser,
    [switch]$SetupOnly
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Frontend = Join-Path $Root "frontend"
$VenvDir = Join-Path $DataDir "venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$LocalDb = Join-Path $PSScriptRoot "local_db.py"

function Write-Step([string]$Text) {
    Write-Host ""
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Write-Ok([string]$Text) {
    Write-Host "    $Text" -ForegroundColor Green
}

function Stop-WithError([string]$Text) {
    Write-Host ""
    Write-Host "ОШИБКА: $Text" -ForegroundColor Red
    exit 1
}

function Invoke-Native([string]$Exe, [string[]]$Arguments, [string]$What) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { Stop-WithError "$What (код выхода $LASTEXITCODE)" }
}

function Test-Command([string]$Exe, [string[]]$Arguments) {
    # $true, если команда отработала с кодом 0. try/catch обязателен: в Windows PowerShell 5.1
    # при $ErrorActionPreference = "Stop" любой вывод в stderr при перенаправлении (2>$null)
    # превращается в исключение, даже если это безобидное предупреждение.
    try { & $Exe @Arguments 2>$null | Out-Null } catch { return $false }
    return $LASTEXITCODE -eq 0
}

function Find-Python {
    $candidates = @()
    if (Get-Command py -ErrorAction SilentlyContinue) {
        foreach ($v in @("3.13", "3.12", "3.14")) { $candidates += , @("py", "-$v") }
    }
    if (Get-Command python -ErrorAction SilentlyContinue) { $candidates += , @("python") }
    foreach ($c in $candidates) {
        $exe = $c[0]
        $pyArgs = @()
        if ($c.Count -gt 1) { $pyArgs = @($c[1..($c.Count - 1)]) }
        try {
            $out = & $exe @pyArgs -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
        } catch {
            continue
        }
        if ($LASTEXITCODE -eq 0 -and $out) {
            $ver = [version]("$out".Trim())
            if ($ver -ge [version]"3.12") {
                return @{ Exe = $exe; Args = $pyArgs; Version = "$out".Trim() }
            }
        }
    }
    return $null
}

function Get-NewestWrite([string[]]$Paths) {
    $newest = [datetime]::MinValue
    foreach ($p in $Paths) {
        if (Test-Path $p) {
            $items = @(Get-Item $p) + @(Get-ChildItem $p -Recurse -File -ErrorAction SilentlyContinue)
            foreach ($i in $items) { if ($i.LastWriteTime -gt $newest) { $newest = $i.LastWriteTime } }
        }
    }
    return $newest
}

Write-Host "Дорожный Контроль — запуск без Docker" -ForegroundColor White
Write-Host "Проект: $Root"

# --- 1. Программы ------------------------------------------------------------------------------
Write-Step "Проверяю Python, Node.js и PostgreSQL"
$python = Find-Python
if (-not $python) {
    Stop-WithError "Не найден Python 3.12 или новее. Установите с https://www.python.org/downloads/ (галочка «Add python.exe to PATH») и откройте новое окно."
}
Write-Ok "Python $($python.Version)"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Stop-WithError "Не найден Node.js. Установите Node.js 22 LTS с https://nodejs.org/ и откройте новое окно."
}
$nodeVersion = [version](((& node --version) -replace "^v", "").Trim())
$nodeOk = ($nodeVersion.Major -eq 20 -and $nodeVersion.Minor -ge 19) -or ($nodeVersion.Major -eq 22 -and $nodeVersion.Minor -ge 12) -or ($nodeVersion.Major -ge 23)
if (-not $nodeOk) {
    Stop-WithError "Node.js $nodeVersion слишком старый: нужен 22.12 или новее (лучше 22 LTS) с https://nodejs.org/"
}
Write-Ok "Node.js $nodeVersion"

$portBusy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($portBusy -and -not $SetupOnly) {
    Stop-WithError "Порт $Port уже занят (возможно, проект уже запущен). Закройте другое окно или укажите другой порт: .\run-local.cmd -Port 8080"
}

# --- 2. Окружение бэкенда ----------------------------------------------------------------------
Write-Step "Готовлю окружение бэкенда ($VenvDir)"
New-Item -ItemType Directory -Force $DataDir | Out-Null
$needVenv = -not (Test-Path $VenvPython)
if (-not $needVenv) {
    # Окружение могло остаться от прерванного первого запуска: без pip оно бесполезно.
    if (-not (Test-Command $VenvPython @("-m", "pip", "--version"))) {
        Write-Host "    В готовом окружении нет pip — доставляю..." -ForegroundColor Yellow
        [void](Test-Command $VenvPython @("-m", "ensurepip", "--upgrade", "--default-pip"))
        if (-not (Test-Command $VenvPython @("-m", "pip", "--version"))) { $needVenv = $true }
    }
}
if ($needVenv) {
    # Сначала обычный способ: venv сам ставит pip
    & $python.Exe (@($python.Args) + @("-m", "venv", $VenvDir))
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPython)) {
        # На части машин встроенный ensurepip не запускается (антивирус, ограничения
        # временных папок, нестандартная сборка Python). Тогда создаём окружение без pip
        # и ставим его отдельным шагом — результат тот же.
        Write-Host "    Обычное создание окружения не удалось, пробую без встроенного pip..." -ForegroundColor Yellow
        if (Test-Path $VenvDir) { Remove-Item -Recurse -Force $VenvDir -ErrorAction SilentlyContinue }
        Invoke-Native $python.Exe (@($python.Args) + @("-m", "venv", "--without-pip", $VenvDir)) "Не удалось создать виртуальное окружение"
        Invoke-Native $VenvPython @("-m", "ensurepip", "--upgrade", "--default-pip") "Не удалось установить pip в виртуальное окружение"
    }
    if (-not (Test-Command $VenvPython @("-m", "pip", "--version"))) {
        if (Test-Path $VenvDir) { Remove-Item -Recurse -Force $VenvDir -ErrorAction SilentlyContinue }
        Stop-WithError "Окружение Python создано, но pip в нём не запускается. Удалите папку $VenvDir и запустите снова; если повторится — проверьте антивирус."
    }
}
$requirements = Join-Path $Backend "requirements.txt"
$hashFile = Join-Path $VenvDir ".requirements.sha256"
$reqHash = (Get-FileHash $requirements -Algorithm SHA256).Hash
$installedHash = ""
if (Test-Path $hashFile) { $installedHash = (Get-Content $hashFile -Raw).Trim() }
if ($installedHash -ne $reqHash) {
    Write-Host "    Ставлю зависимости (первый раз — несколько минут)..."
    Invoke-Native $VenvPython @("-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", "pip") "Не удалось обновить pip"
    Invoke-Native $VenvPython @("-m", "pip", "install", "--disable-pip-version-check", "--quiet", "-r", $requirements) "Не удалось установить зависимости бэкенда"
    Set-Content -Path $hashFile -Value $reqHash -Encoding ascii
}
Write-Ok "Зависимости бэкенда на месте"

# Настройки бэкенда — через переменные окружения (файл backend\.env не нужен)
$encodedPassword = [uri]::EscapeDataString($DbPassword)
$env:DATABASE_URL = "postgresql+asyncpg://dk:$encodedPassword@${DbHost}:$DbPort/dk"
$env:UPLOAD_DIR = Join-Path $DataDir "uploads"
$env:SMTP_ENABLED = "false"
$env:FRONTEND_DIST = Join-Path $Frontend "dist"
$env:PUBLIC_BASE_URL = "http://localhost:$Port"
$env:CORS_ORIGINS = "http://localhost:$Port"
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"
$env:DK_DB_HOST = $DbHost
$env:DK_DB_PORT = "$DbPort"
$env:DK_DB_PASSWORD = $DbPassword

# --- 3. База данных ----------------------------------------------------------------------------
Write-Step "Проверяю базу данных PostgreSQL ($DbHost`:$DbPort)"
& $VenvPython $LocalDb check
$dbState = $LASTEXITCODE
if ($dbState -eq 4) {
    Stop-WithError "PostgreSQL не отвечает на $DbHost`:$DbPort. Установите PostgreSQL 16 (https://www.enterprisedb.com/downloads/postgres-postgresql-downloads) или запустите службу postgresql-x64-16 в «Службах»."
}
if ($dbState -eq 2 -or $dbState -eq 3) {
    Write-Host "    Пользователя или базы dk ещё нет — создам их."
    Write-Host "    Нужен пароль пользователя postgres, который вы задали при установке PostgreSQL."
    $secure = Read-Host "    Пароль postgres" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $env:DK_SUPERUSER_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        & $VenvPython $LocalDb setup
        $setupState = $LASTEXITCODE
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        Remove-Item Env:\DK_SUPERUSER_PASSWORD -ErrorAction SilentlyContinue
    }
    if ($setupState -ne 0) { Stop-WithError "Не удалось создать пользователя и базу dk. Проверьте пароль postgres и запустите снова." }
    & $VenvPython $LocalDb check
    if ($LASTEXITCODE -ne 0) { Stop-WithError "База dk по-прежнему недоступна." }
}
Write-Ok "База dk доступна"

if ($ResetDemo) {
    $answer = Read-Host "    Удалить ВСЕ заявки и пользователей в локальной базе и создать демо-данные заново? (да/нет)"
    if ($answer -match "^(да|д|yes|y)$") {
        Invoke-Native $VenvPython @($LocalDb, "reset") "Не удалось пересоздать базу"
        if (Test-Path $env:UPLOAD_DIR) { Remove-Item -Recurse -Force $env:UPLOAD_DIR }
    } else {
        Write-Host "    Пропускаю сброс."
    }
}

Push-Location $Backend
try {
    Write-Step "Применяю миграции и демо-данные"
    Invoke-Native $VenvPython @("-m", "alembic", "upgrade", "head") "Миграции не применились"
    Invoke-Native $VenvPython @("-m", "app.seed", "--if-empty", "--demo") "Не удалось залить демо-данные"
} finally {
    Pop-Location
}

# --- 4. Фронтенд -------------------------------------------------------------------------------
Write-Step "Готовлю фронтенд"
Push-Location $Frontend
try {
    $lock = Join-Path $Frontend "package-lock.json"
    $installedLock = Join-Path $Frontend "node_modules\.package-lock.json"
    if (-not (Test-Path $installedLock) -or (Get-Item $lock).LastWriteTime -gt (Get-Item $installedLock).LastWriteTime) {
        Write-Host "    Ставлю npm-пакеты (первый раз — пара минут)..."
        Invoke-Native "npm" @("ci", "--no-audit", "--no-fund", "--loglevel=error") "npm ci завершился с ошибкой"
    }
    $distIndex = Join-Path $Frontend "dist\index.html"
    $sources = @(
        (Join-Path $Frontend "src"), (Join-Path $Frontend "public"), (Join-Path $Frontend "index.html"),
        $lock, (Join-Path $Frontend "tailwind.config.ts"), (Join-Path $Frontend "vite.config.ts"),
        (Join-Path $Root "design\tokens.json")
    )
    if (-not (Test-Path $distIndex) -or (Get-NewestWrite $sources) -gt (Get-Item $distIndex).LastWriteTime) {
        Write-Host "    Собираю фронтенд..."
        Invoke-Native "npm" @("run", "build:app", "--silent") "Сборка фронтенда не удалась"
    }
    Write-Ok "Фронтенд собран"
} finally {
    Pop-Location
}

if ($SetupOnly) {
    Write-Host ""
    Write-Host "Подготовка завершена. Для запуска выполните .\run-local.cmd без -SetupOnly." -ForegroundColor Green
    exit 0
}

# --- 5. Запуск ---------------------------------------------------------------------------------
$url = "http://localhost:$Port"
$bindHost = "127.0.0.1"
if ($Lan) { $bindHost = "0.0.0.0" }

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  Дорожный Контроль: $url" -ForegroundColor Green
Write-Host "  Описание API:      $url/api/docs" -ForegroundColor Green
Write-Host "  Логины (пароль demo12345): resident@dk.local, manager@dk.local," -ForegroundColor Green
Write-Host "  executor@dk.local, admin@dk.local" -ForegroundColor Green
if ($Lan) {
    Write-Host "  С телефона: http://<IP этого ПК>:$Port (геопозиция по http не работает — точку отмечают на карте)" -ForegroundColor Yellow
}
Write-Host "  Остановить: Ctrl+C" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green

if (-not $NoBrowser) {
    # Откроем браузер, как только сервер ответит
    Start-Job -ScriptBlock {
        param($u)
        for ($i = 0; $i -lt 60; $i++) {
            try {
                Invoke-WebRequest "$u/api/health" -UseBasicParsing -TimeoutSec 2 | Out-Null
                Start-Process $u
                return
            } catch {
                Start-Sleep -Seconds 1
            }
        }
    } -ArgumentList $url | Out-Null
}

Push-Location $Backend
try {
    & $VenvPython -m uvicorn app.main:app --host $bindHost --port $Port
} finally {
    Pop-Location
}
