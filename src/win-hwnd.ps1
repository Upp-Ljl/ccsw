param([string]$Action='get', [string]$Hwnd='')

# Ensure stdout is UTF-8 so node sees Chinese / unicode titles correctly.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinQuery {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@

function To-IntPtr([string]$s) {
    if ([string]::IsNullOrEmpty($s)) { return [IntPtr]::Zero }
    if ($s.StartsWith('0x') -or $s.StartsWith('0X')) {
        return [IntPtr]([Convert]::ToInt64($s.Substring(2), 16))
    }
    return [IntPtr]([int64]$s)
}

function Window-Info([IntPtr]$h) {
    if ($h -eq [IntPtr]::Zero -or -not [WinQuery]::IsWindow($h)) {
        return @{ alive = $false; hwnd = '0x0'; title = ''; pid = 0 }
    }
    $sb = New-Object System.Text.StringBuilder 512
    [WinQuery]::GetWindowTextW($h, $sb, 512) | Out-Null
    $proc = 0
    [WinQuery]::GetWindowThreadProcessId($h, [ref]$proc) | Out-Null
    return @{
        alive = $true
        hwnd = '0x' + $h.ToInt64().ToString('X')
        title = $sb.ToString()
        pid = [int]$proc
    }
}

if ($Action -eq 'get') {
    $fg = [WinQuery]::GetForegroundWindow()
    Window-Info $fg | ConvertTo-Json -Compress
    exit 0
}

if ($Action -eq 'check') {
    $h = To-IntPtr $Hwnd
    Window-Info $h | ConvertTo-Json -Compress
    exit 0
}

Write-Output '{"error":"unknown action"}'
exit 1
