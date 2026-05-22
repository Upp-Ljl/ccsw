# Find all cc CLI processes and their owning terminal windows.
# A "cc process" = node.exe whose command line contains 'claude' (CLI script path).
# Terminal window = first ancestor with non-zero MainWindowHandle (conhost.exe,
# WindowsTerminal.exe, pwsh.exe windowed mode, etc.).

[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$ErrorActionPreference = 'SilentlyContinue'

function Get-WindowedAncestor {
    param([int]$ProcId)
    $seen = @{}
    $cur = $ProcId
    while ($cur -gt 0 -and -not $seen.ContainsKey($cur)) {
        $seen[$cur] = $true
        $p = Get-Process -Id $cur -ErrorAction SilentlyContinue
        if ($null -eq $p) { return $null }
        if ($p.MainWindowHandle -ne [IntPtr]::Zero) { return $p }
        $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$cur" -ErrorAction SilentlyContinue
        if ($null -eq $cim) { return $null }
        $cur = [int]$cim.ParentProcessId
    }
    return $null
}

$nodeProcs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
$results = @()
foreach ($proc in $nodeProcs) {
    if (-not $proc.CommandLine) { continue }
    if ($proc.CommandLine -notmatch 'claude') { continue }
    $owner = Get-WindowedAncestor -ProcId ([int]$proc.ProcessId)
    if ($null -eq $owner) { continue }
    # Extract --resume <id> from cmdline, if present.
    $sid = $null
    $m = [regex]::Match($proc.CommandLine, '--resume\s+([0-9a-fA-F\-]{8,})')
    if ($m.Success) { $sid = $m.Groups[1].Value.ToLower() }
    $results += [PSCustomObject]@{
        ccPid             = [int]$proc.ProcessId
        ccCommand         = ($proc.CommandLine.Substring(0, [Math]::Min(200, $proc.CommandLine.Length)))
        currentSessionId  = $sid
        windowPid         = [int]$owner.Id
        windowName        = $owner.ProcessName
        hwnd              = '0x' + $owner.MainWindowHandle.ToInt64().ToString('X')
        title             = $owner.MainWindowTitle
    }
}

# De-dupe by ccPid only. Multiple cc tabs may share a single hwnd (Windows
# Terminal puts every tab under one window handle) — we still want to see
# each cc process individually so ccsw can map them to projects.
$unique = @{}
foreach ($r in $results) {
    if (-not $unique.ContainsKey($r.ccPid)) { $unique[$r.ccPid] = $r }
}
$out = @($unique.Values)
ConvertTo-Json -InputObject $out -Compress -Depth 4
