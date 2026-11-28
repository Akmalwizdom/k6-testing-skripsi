param (
    [ValidateSet('all', 'laravel', 'nestjs')]
    [string]$Target = 'all',
    [int[]]$Levels = @(25, 50, 100),
    [int]$Repeat = 5,
    [string[]]$Endpoints = @('login', 'kegiatan', 'registrasi', 'scan', 'statistik'),
    [int]$Cooldown = 30,
    [switch]$ConditionExtra,
    [switch]$DisableThrottle,
    [switch]$Yes
)

$runner = Join-Path $PSScriptRoot 'run-matrix.js'
$runnerArgs = @('--target', $Target, '--vus', ($Levels -join ','), '--repeat', "$Repeat", '--cooldown', "$Cooldown", '--endpoint', ($Endpoints -join ','))
if ($ConditionExtra) { $runnerArgs += @('--condition-extra', 'laravel-indexed') }
if ($DisableThrottle) { $runnerArgs += '--disable-throttle' }
if ($Yes) { $runnerArgs += '--yes' }

& node $runner @runnerArgs
exit $LASTEXITCODE
