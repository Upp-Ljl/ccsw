param(
    [Parameter(Mandatory=$true)][string]$Hwnd,
    [Parameter(Mandatory=$true)][string]$SessionId,
    [Parameter(Mandatory=$true)][int]$CcPid
)

$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing | Out-Null

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinHelper {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    public const int SW_RESTORE = 9;
}
"@

function To-IntPtr([string]$s) {
    if ($s.StartsWith('0x') -or $s.StartsWith('0X')) {
        return [IntPtr]([Convert]::ToInt64($s.Substring(2), 16))
    }
    return [IntPtr]([int64]$s)
}

function Bring-ToFront([IntPtr]$h) {
    if (-not [WinHelper]::IsWindow($h)) { return $false }
    if ([WinHelper]::IsIconic($h)) { [WinHelper]::ShowWindow($h, [WinHelper]::SW_RESTORE) | Out-Null }
    $fg = [WinHelper]::GetForegroundWindow()
    $curThread = [WinHelper]::GetCurrentThreadId()
    $fgPid = 0; $tgtPid = 0
    $fgThread = [WinHelper]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    $tgtThread = [WinHelper]::GetWindowThreadProcessId($h, [ref]$tgtPid)
    [WinHelper]::AttachThreadInput($curThread, $fgThread, $true) | Out-Null
    [WinHelper]::AttachThreadInput($curThread, $tgtThread, $true) | Out-Null
    $ok = [WinHelper]::SetForegroundWindow($h)
    [WinHelper]::AttachThreadInput($curThread, $fgThread, $false) | Out-Null
    [WinHelper]::AttachThreadInput($curThread, $tgtThread, $false) | Out-Null
    return $ok
}

# 1. Kill cc process tree (don't ask cc to /exit — just terminate). This brings
# the parent PS prompt back. taskkill /T traverses children (wrapper node →
# claude.exe), /F forces immediate exit.
$tk = & taskkill.exe /PID $CcPid /T /F 2>&1
Write-Output "kill cc pid=$CcPid : $tk"

# 2. Wait for PS prompt to redraw after the child process tree dies.
Start-Sleep -Milliseconds 500

# 3. Bring the target terminal window to the front.
$h = To-IntPtr $Hwnd
if (-not [WinHelper]::IsWindow($h)) {
    Write-Output "ERR window not alive: $Hwnd"
    exit 2
}
Bring-ToFront $h | Out-Null
Start-Sleep -Milliseconds 200

# 4. Put the resume command in the clipboard. SetText must run on STA thread —
# PowerShell 5.1 is STA by default. If empty after Set, retry once.
$cmd = "claude --resume $SessionId"
[System.Windows.Forms.Clipboard]::SetText($cmd)
if ([System.Windows.Forms.Clipboard]::GetText() -ne $cmd) {
    Start-Sleep -Milliseconds 80
    [System.Windows.Forms.Clipboard]::SetText($cmd)
}

# 5. SendKeys Ctrl+V (paste). IME does NOT intercept paste — the literal
# clipboard text lands in the terminal exactly as stored.
Start-Sleep -Milliseconds 100
[System.Windows.Forms.SendKeys]::SendWait("^v")
Start-Sleep -Milliseconds 150
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")

Write-Output "OK injected $SessionId via clipboard paste"
exit 0
