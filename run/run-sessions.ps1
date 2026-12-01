[CmdletBinding()]
param(
    [ValidateSet('all', 'laravel', 'nestjs')]
    [string]$Target = 'all',
    [string]$Levels = '25,50,100',
    [int]$Repeat = 5,
    [int]$Cooldown = 30,
    [string]$MatrixId = '',
    [switch]$DisableThrottle
)

$ErrorActionPreference = 'Stop'
$Runner = Join-Path $PSScriptRoot 'run-matrix.js'
$Node = Get-Command node -ErrorAction Stop
$Endpoints = @('login', 'kegiatan', 'registrasi', 'scan', 'statistik')
if (-not $MatrixId) { $MatrixId = 'k6-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ') }

foreach ($Endpoint in $Endpoints) {
    Write-Host "=== Sesi $Endpoint; matrix_id=$MatrixId ===" -ForegroundColor Cyan
    $Arguments = @(
        $Runner, '--target', $Target, '--vus', $Levels, '--repeat', "$Repeat",
        '--cooldown', "$Cooldown", '--endpoint', $Endpoint, '--matrix-id', $MatrixId,
        '--resume', '--yes'
    )
    if ($DisableThrottle) { $Arguments += '--disable-throttle' }
    if ($env:CONDITION) { $Arguments += @('--condition', $env:CONDITION) }

    & $Node.Source @Arguments
    $Status = $LASTEXITCODE
    if ($Status -eq 2) {
        Write-Error "Berhenti: sesi $Endpoint memiliki lebih dari 10% run tidak valid."
        exit 2
    }
    if ($Status -ne 0) {
        Write-Error "Berhenti: runner sesi $Endpoint gagal dengan exit code $Status."
        exit $Status
    }

    if ($Endpoint -ne 'statistik') {
        Write-Host 'Jeda 5 menit sebelum sesi berikutnya...' -ForegroundColor DarkGray
        Start-Sleep -Seconds 300
    }
}

Write-Host "Semua sesi endpoint selesai. matrix_id=$MatrixId" -ForegroundColor Green
