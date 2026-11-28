# run-all.ps1
# Menjalankan seluruh pengujian beban k6 untuk satu sistem target secara berulang.
#
# Penggunaan:
#   .\run-all.ps1 -Target nestjs -Repeat 5                 # Default: Restart Isolation aktif
#   .\run-all.ps1 -Target laravel -Repeat 5                # Default: Restart Isolation aktif
#   .\run-all.ps1 -Target nestjs -Repeat 5 -Isolate:$false # Mode manual (server tidak direstart)

param (
    [ValidateSet('nestjs', 'laravel')]
    [string]$Target = 'nestjs',

    [int]$Repeat = 5,
    [string]$BaseUrl = '',
    [switch]$SkipReset = $false,
    [switch]$Isolate = $true
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  PENGUJIAN BEBAN K6 - KOMPARASI LARAVEL VS NESTJS" -ForegroundColor Cyan
Write-Host "  Target Sistem : $Target" -ForegroundColor Yellow
Write-Host "  Jumlah Run    : $Repeat kali per skenario" -ForegroundColor Yellow
Write-Host "  Isolasi Proses: $(if ($Isolate) { 'AKTIF (Restart process per run)' } else { 'NONAKTIF (Keep-alive)' })" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Cari binary k6 (PATH atau lokal k6/bin)
$K6_BIN = "k6"
$LocalK6 = Join-Path $PSScriptRoot "..\bin\k6-v2.4.0-windows-amd64\k6.exe"
if (-not (Get-Command k6 -ErrorAction SilentlyContinue)) {
    if (Test-Path $LocalK6) {
        $K6_BIN = (Resolve-Path $LocalK6).Path
        Write-Host "Menggunakan k6 lokal: $K6_BIN" -ForegroundColor DarkGray
    }
}

# 2. Catat Versi k6
try {
    $K6_VERSION_RAW = & $K6_BIN version
    Write-Host "Versi k6: $K6_VERSION_RAW" -ForegroundColor Green
} catch {
    Write-Host "[WARNING] binary k6 tidak dapat dijalankan. Pastikan k6 telah diinstal." -ForegroundColor Red
    $K6_VERSION_RAW = "unknown"
}

# Hindari error config.json k6 pada lingkungan Windows
$env:K6_NO_USAGE_REPORT = "true"
if (-not $env:APPDATA) {
    $env:APPDATA = $PSScriptRoot
}

# 3. Tentukan Port dan Base URL
$TargetPort = if ($Target -eq 'nestjs') { 3000 } else { 8000 }
if (-not $BaseUrl) {
    $BaseUrl = "http://localhost:$TargetPort/api"
}
Write-Host "Base URL: $BaseUrl (Port: $TargetPort)" -ForegroundColor Gray

# Folder backend
$NestBackendDir = Resolve-Path (Join-Path $PSScriptRoot "..\..\main_project\esensi-backend")
$LaravelBackendDir = Resolve-Path (Join-Path $PSScriptRoot "..\..\absensi-app-v1-production\esensi-backend")
$BackendDir = if ($Target -eq 'nestjs') { $NestBackendDir } else { $LaravelBackendDir }
$ResetScript = Resolve-Path (Join-Path $PSScriptRoot "..\seed\reset-k6.ts")

# Helper: Matikan proses pada port target
function Stop-BackendProcess([int]$Port) {
    try {
        $conns = Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue
        if ($conns) {
            $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
            foreach ($p in $pids) {
                if ($p -gt 0) {
                    Write-Host "Menghentikan proses lama di port $Port (PID: $p)..." -ForegroundColor DarkGray
                    Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
                }
            }
            Start-Sleep -Seconds 1
        }
    } catch {}
}

# Helper: Tunggu port target siap menerima koneksi
function Wait-BackendPortReady([int]$Port, [int]$TimeoutSeconds = 30) {
    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    while ($stopwatch.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        try {
            $tcp = New-Object System.Net.Sockets.TcpClient
            $async = $tcp.BeginConnect("127.0.0.1", $Port, $null, $null)
            $wait = $async.AsyncWaitHandle.WaitOne(1000, $false)
            if ($wait -and $tcp.Connected) {
                $tcp.EndConnect($async)
                $tcp.Close()
                Start-Sleep -Milliseconds 800  # Beri jeda bootstrap framework selesai
                return $true
            }
            $tcp.Close()
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    return $false
}

# Helper: Mulai proses backend baru
function Start-BackendProcess([string]$TargetSys, [int]$Port) {
    Stop-BackendProcess $Port

    Write-Host "Menyalakan backend $TargetSys bersih (cold state)..." -ForegroundColor Cyan
    if ($TargetSys -eq 'nestjs') {
        # Cek apakah file build dist/main.js tersedia (start:prod), jika belum gunakan start:dev
        $distMain = Join-Path $BackendDir "dist\main.js"
        if (Test-Path $distMain) {
            $p = Start-Process -FilePath "node" -ArgumentList "dist\main.js" -WorkingDirectory $BackendDir -PassThru -WindowStyle Hidden
        } else {
            $p = Start-Process -FilePath "npm.cmd" -ArgumentList "run", "start" -WorkingDirectory $BackendDir -PassThru -WindowStyle Hidden
        }
    } else {
        $p = Start-Process -FilePath "php" -ArgumentList "artisan", "serve", "--port=$Port" -WorkingDirectory $BackendDir -PassThru -WindowStyle Hidden
    }

    $ready = Wait-BackendPortReady $Port 30
    if (-not $ready) {
        Write-Host "[ERROR] Backend $TargetSys gagal siap di port $Port dalam 30 detik!" -ForegroundColor Red
        return $null
    }
    Write-Host "Backend $TargetSys siap di port $Port (PID: $($p.Id))." -ForegroundColor Green
    return $p
}

# Pastikan folder results ada
$ResultsDir = Join-Path $PSScriptRoot "..\results"
if (-not (Test-Path $ResultsDir)) {
    New-Item -ItemType Directory -Path $ResultsDir -Force | Out-Null
}

$Scripts = @(
    @{ Name = "login"; File = "..\scripts\01-login.js" },
    @{ Name = "kegiatan"; File = "..\scripts\02-kegiatan.js" },
    @{ Name = "registrasi"; File = "..\scripts\03-registrasi.js" },
    @{ Name = "scan"; File = "..\scripts\04-scan.js" },
    @{ Name = "statistik"; File = "..\scripts\05-statistik.js" }
)
if ($Target -eq 'nestjs') {
    $Scripts += @{ Name = "registrasi-publik"; File = "..\scripts\03-registrasi-publik.js" }
}

# 4. Loop Pengujian
for ($r = 1; $r -le $Repeat; $r++) {
    Write-Host "`n>>> [RUN #$r DARI $Repeat] TARGET: $Target <<<" -ForegroundColor Magenta

    foreach ($item in $Scripts) {
        $scriptPath = Join-Path $PSScriptRoot $item.File
        $endpointName = $item.Name

        Write-Host "`n----------------------------------------------------------"
        Write-Host "Mengeksekusi: $endpointName (Run #$r)" -ForegroundColor Yellow
        Write-Host "----------------------------------------------------------"

        $proc = $null

        # Mode Restart Isolation: matikan proses lama, reset DB, lalu start proses baru
        if ($Isolate) {
            Stop-BackendProcess $TargetPort
        }

        # Reset dataset sebelum setiap sekali jalan untuk menjaga kondisi awal idempoten
        if (-not $SkipReset) {
            Write-Host "Mereset kondisi dataset..." -ForegroundColor DarkGray
            try {
                Push-Location $NestBackendDir
                $env:NODE_PATH = Join-Path $NestBackendDir "node_modules"
                $env:TS_NODE_PROJECT = Join-Path $NestBackendDir "tsconfig.json"
                $env:TS_NODE_TRANSPILE_ONLY = "true"
                node -r ts-node/register/transpile-only $ResetScript | Out-Null
                Pop-Location
            } catch {
                Write-Host "[NOTE] Reset via ts-node gagal atau DB offline; melanjutkan run..." -ForegroundColor DarkYellow
            }
        }

        if ($Isolate) {
            $proc = Start-BackendProcess $Target $TargetPort
            if (-not $proc) {
                Write-Host "[SKIP] Melewati pengujian $endpointName run #$r karena backend tidak aktif." -ForegroundColor Red
                continue
            }
        }

        # Jalankan k6
        $repeatTag = if ($Isolate) { "isolated-$r" } else { "$r" }
        $env:TARGET_SYSTEM = $Target
        $env:BASE_URL = $BaseUrl
        $env:RUN_REPEAT = $repeatTag
        $env:K6_VERSION = $K6_VERSION_RAW
        $env:K6_RESULTS_DIR = (Resolve-Path $ResultsDir).Path

        & $K6_BIN run $scriptPath
        if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 99) {
            Write-Host "[ERROR] Skenario $endpointName run #$r menghasilkan exit code $LASTEXITCODE" -ForegroundColor Red
        }

        # Selesai skenario: matikan proses jika mode isolasi aktif
        if ($Isolate) {
            Write-Host "Mengisolasi proses: mematikan backend..." -ForegroundColor DarkGray
            if ($proc -and -not $proc.HasExited) {
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            }
            Stop-BackendProcess $TargetPort
        }
    }
}

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host "Pengujian k6 untuk $Target selesai! Hasil tersimpan di k6/results/" -ForegroundColor Green
Write-Host "Jalankan 'node report/make-table.js' untuk membuat Tabel 4.13." -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan
