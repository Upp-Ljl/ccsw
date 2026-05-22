param(
    [Parameter(Mandatory=$true)][string]$Cwd,
    [Parameter(Mandatory=$true)][string]$SessionId,
    [switch]$DryRun
)

[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Continue'

if (-not (Test-Path -LiteralPath $Cwd)) {
    Write-Output "ERR cwd not found: $Cwd"
    exit 2
}

$inner = "claude --resume $SessionId"

# Prefer Windows Terminal. Use `& wt.exe @args` so args pass cleanly
# (Start-Process -ArgumentList joins by space without quoting -> footgun).
$wt = Get-Command wt.exe -ErrorAction SilentlyContinue
if ($wt) {
    # `-w new` forces a brand-new WT window (not a tab in an existing one).
    # This gives each cc its own hwnd → ccsw can later inject reliably.
    $wtArgs = @(
        '-w', 'new',
        'new-tab',
        '--startingDirectory', $Cwd,
        'powershell.exe', '-NoExit', '-Command', $inner
    )
    if ($DryRun) {
        Write-Output ("DRYRUN wt.exe " + ($wtArgs -join ' | '))
        exit 0
    }
    & wt.exe @wtArgs
    Write-Output "OK spawned wt (new window) cwd=$Cwd sid=$SessionId"
    exit 0
}

# Fallback: a plain PowerShell window with -NoExit.
$psArgs = @(
    '-NoExit',
    '-Command',
    "Set-Location -LiteralPath '$Cwd'; $inner"
)
if ($DryRun) {
    Write-Output ("DRYRUN powershell.exe " + ($psArgs -join ' | '))
    exit 0
}
Start-Process powershell.exe -ArgumentList $psArgs -WorkingDirectory $Cwd
Write-Output "OK spawned powershell window cwd=$Cwd sid=$SessionId"
exit 0
