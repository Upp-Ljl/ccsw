# ccsw daemon — global Ctrl+Shift+V hotkey.
# On fire: read clipboard image -> save to ~/.claude/cache/ccsw/<ts>.png ->
# SendKeys the absolute path to the focused window.
# Idle: zero CPU (blocks on Win32 message loop).

$ErrorActionPreference = 'Continue'

Add-Type -AssemblyName System.Windows.Forms,System.Drawing | Out-Null

$cacheDir = Join-Path $env:USERPROFILE '.claude\cache\ccsw'
$logDir   = Join-Path $env:USERPROFILE '.claude\ccsw'
$logFile  = Join-Path $logDir 'daemon.log'

if (-not (Test-Path $cacheDir)) { New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null }
if (-not (Test-Path $logDir))   { New-Item -ItemType Directory -Force -Path $logDir   | Out-Null }

$pidFile = Join-Path $logDir 'daemon.pid'
Set-Content -LiteralPath $pidFile -Value $PID -Encoding ascii

function Write-Log($msg) {
    try {
        $line = "{0} [pid {1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $PID, $msg
        Add-Content -LiteralPath $logFile -Value $line -Encoding utf8
    } catch { }
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class CcswHotkeyForm : Form {
    [DllImport("user32.dll")]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id, int fsModifiers, int vk);
    [DllImport("user32.dll")]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    public const int WM_HOTKEY    = 0x0312;
    public const int MOD_CONTROL  = 0x2;
    public const int MOD_SHIFT    = 0x4;
    public const int VK_V         = 0x56;
    public const int HOTKEY_ID    = 0xC0DE;

    public event EventHandler HotkeyFired;

    public CcswHotkeyForm() {
        this.FormBorderStyle = FormBorderStyle.FixedToolWindow;
        this.ShowInTaskbar = false;
        this.Opacity = 0;
        this.Size = new System.Drawing.Size(1,1);
        this.StartPosition = FormStartPosition.Manual;
        this.Location = new System.Drawing.Point(-2000,-2000);
    }

        public bool HotkeyRegistered = false;
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        HotkeyRegistered = RegisterHotKey(this.Handle, HOTKEY_ID, MOD_CONTROL | MOD_SHIFT, VK_V);
    }

    protected override void SetVisibleCore(bool value) {
        if (!IsHandleCreated) CreateHandle();
        base.SetVisibleCore(false);
    }

    protected override void WndProc(ref Message m) {
        if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HOTKEY_ID) {
            if (HotkeyFired != null) HotkeyFired(this, EventArgs.Empty);
        }
        base.WndProc(ref m);
    }

    protected override void OnFormClosed(FormClosedEventArgs e) {
        try { UnregisterHotKey(this.Handle, HOTKEY_ID); } catch { }
        base.OnFormClosed(e);
    }
}
"@ -ReferencedAssemblies System.Windows.Forms,System.Drawing

function Escape-SendKeys($s) {
    # SendKeys reserves + ^ % ~ ( ) { } [ ]
    return ($s -replace '([+\^%~(){}\[\]])', '{$1}')
}

$form = New-Object CcswHotkeyForm
$form.add_HotkeyFired({
    try {
        $img = [System.Windows.Forms.Clipboard]::GetImage()
        if ($null -eq $img) {
            Write-Log "hotkey fired but clipboard has no image"
            return
        }
        # Sweep old clips — keep only the latest.
        try {
            Get-ChildItem -Path $cacheDir -Filter 'clip-*.*' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
        } catch { }
        $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
        $outPath = Join-Path $cacheDir ("clip-" + $stamp + ".png")
        $img.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
        $img.Dispose()
        # Replace clipboard contents: was an image, now is the path text.
        [System.Windows.Forms.Clipboard]::SetText($outPath)
        # Wait for user to release Ctrl+Shift before we synthesise Ctrl+V,
        # otherwise our Ctrl+V would actually be Ctrl+Shift+V and re-fire us.
        Start-Sleep -Milliseconds 220
        # Paste (Ctrl+V) — IME does NOT intercept paste, so the path lands
        # verbatim regardless of input language.
        [System.Windows.Forms.SendKeys]::SendWait("^v")
        Write-Log ("pasted path: " + $outPath)
    } catch {
        Write-Log ("error: " + $_.Exception.Message)
    }
})

# Force handle creation so OnHandleCreated runs and RegisterHotKey returns.
$null = $form.Handle
if (-not $form.HotkeyRegistered) {
    Write-Log "FATAL RegisterHotKey failed — Ctrl+Shift+V is held by another process. exiting."
    # Remove our stale pid file so the controller knows we're dead.
    try { Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue } catch {}
    exit 3
}

Write-Log "daemon started (Ctrl+Shift+V active)"
try {
    [System.Windows.Forms.Application]::Run($form)
} finally {
    Write-Log "daemon stopped"
    try { Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue } catch {}
}
