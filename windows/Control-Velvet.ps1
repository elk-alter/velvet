param(
    [ValidateSet('start','open','stop','restart','status','rollback','backup-full','verify-full','restore-preview','restore-full')]
    [string]$Action = 'open',
    [string]$Archive,
    [switch]$IncludeCache,
    [string]$PlanId,
    [string]$PlanDigest
)

$ErrorActionPreference = 'Stop'
$State = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'active.json') | ConvertFrom-Json
$Current = $State.current
if (-not $Current) { throw 'Velvet has no active installation. Run Install-Velvet.cmd.' }
$env:VELVET_SERVER = '0'
$env:VELVET_BIND = '127.0.0.1'
$env:PYTHONUTF8 = '1'
Remove-Item Env:PYTHONPATH -ErrorAction SilentlyContinue

if ($Action -eq 'rollback') {
    $Controller = $Current
    $Setup = Join-Path $Current.program 'windows/setup_velvet.py'
    if (-not (Test-Path -LiteralPath $Setup) -and $State.previous) {
        $Controller = $State.previous
        $Setup = Join-Path $Controller.program 'windows/setup_velvet.py'
    }
    & $Controller.python $Setup rollback --home $PSScriptRoot
} elseif ($Action -in 'backup-full','verify-full','restore-preview','restore-full') {
    if (-not $Archive) { throw 'Supply -Archive with a full backup ZIP path.' }
    $Operation = @{ 'backup-full' = 'create'; 'verify-full' = 'verify'; 'restore-preview' = 'preview-restore'; 'restore-full' = 'restore' }[$Action]
    $Backup = Join-Path $Current.program 'full_backup.py'
    $Arguments = @($Backup, $Operation, '--data', $Current.data, '--archive', $Archive)
    if ($IncludeCache) { $Arguments += '--include-cache' }
    if ($PlanId -or $PlanDigest) { $Arguments += @('--plan-id', $PlanId, '--plan-digest', $PlanDigest) }
    & $Current.python @Arguments
} else {
    $Control = Join-Path $Current.program 'service_control.py'
    if ($Action -eq 'open') {
        & $Current.python $Control start --data $Current.data --port $Current.port --open
    } else {
        & $Current.python $Control $Action --data $Current.data --port $Current.port
    }
}
exit $LASTEXITCODE
