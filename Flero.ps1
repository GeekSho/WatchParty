Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class FleroWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
  }

  [DllImport("user32.dll")] public static extern int SetDisplayConfig(uint numPathArrayElements, IntPtr pathArray, uint numModeInfoArrayElements, IntPtr modeInfoArray, uint flags);
  [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  public static RECT GetSecondaryMonitorBounds() {
    RECT found = new RECT();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMon, IntPtr hdc, ref RECT r, IntPtr data) {
      MONITORINFO mi = new MONITORINFO();
      mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
      if (GetMonitorInfo(hMon, ref mi) && (mi.dwFlags & 1) == 0) {
        found = mi.rcWork;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static List<IntPtr> GetChromeWindows() {
    List<IntPtr> list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd) || GetWindowTextLength(hWnd) == 0) return true;
      StringBuilder sb = new StringBuilder(64);
      GetClassName(hWnd, sb, sb.Capacity);
      if (sb.ToString() == "Chrome_WidgetWin_1") list.Add(hWnd);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

$script:fleroChromeHwnd = [IntPtr]::Zero

function Get-ChromePath {
  $paths = @(
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  foreach ($p in $paths) { if (Test-Path $p) { return $p } }
  $reg = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" -ErrorAction SilentlyContinue).'(default)'
  if ($reg -and (Test-Path $reg)) { return $reg }
  return $null
}

function Test-FleroRunning {
  $m = Get-Process -Name "mediamtx" -ErrorAction SilentlyContinue
  $o = Get-Process -Name "obs64" -ErrorAction SilentlyContinue
  $s = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
  return [bool]($m -or $o -or $s)
}

function Start-FleroServices {
  [void][FleroWin32]::SetDisplayConfig(0, [IntPtr]::Zero, 0, [IntPtr]::Zero, 0x00000084)

  $d2 = $null
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 250
    $rect = [FleroWin32]::GetSecondaryMonitorBounds()
    if (($rect.Right - $rect.Left) -gt 0) {
      $d2 = $rect
      break
    }
  }

  $chrome = Get-ChromePath
  if ($d2 -and $chrome) {
    $before = [FleroWin32]::GetChromeWindows()
    Start-Process -FilePath $chrome -ArgumentList "--new-window"
    for ($i = 0; $i -lt 24; $i++) {
      Start-Sleep -Milliseconds 250
      $after = [FleroWin32]::GetChromeWindows()
      $newHwnd = $after | Where-Object { $before -notcontains $_ } | Select-Object -First 1
      if ($newHwnd) {
        $script:fleroChromeHwnd = $newHwnd
        $w = $d2.Right - $d2.Left
        $h = $d2.Bottom - $d2.Top
        [void][FleroWin32]::ShowWindow($newHwnd, 9)
        [void][FleroWin32]::SetWindowPos($newHwnd, [IntPtr]::Zero, $d2.Left, $d2.Top, $w, $h, 0x0044)
        [void][FleroWin32]::ShowWindow($newHwnd, 3)
        break
      }
    }
  }

  if (-not (Get-Process -Name "mediamtx" -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath "D:\DEV\Projects\WatchParty\mediamtx\mediamtx.exe" -WorkingDirectory "D:\DEV\Projects\WatchParty\mediamtx" -WindowStyle Hidden
  }
  if (-not (Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath "D:\DEV\Projects\WatchParty\server\node_modules\.bin\tsx.cmd" -ArgumentList "src/index.ts" -WorkingDirectory "D:\DEV\Projects\WatchParty\server" -WindowStyle Hidden
  }
  Start-Sleep -Seconds 1
  if (-not (Get-Process -Name "obs64" -ErrorAction SilentlyContinue)) {
    Remove-Item -Path "$env:APPDATA\obs-studio\.sentinel" -Recurse -Force -ErrorAction SilentlyContinue
    Start-Process -FilePath "C:\Program Files\obs-studio\bin\64bit\obs64.exe" -WorkingDirectory "C:\Program Files\obs-studio\bin\64bit" -ArgumentList "--minimize-to-tray", "--startstreaming"
  }
}

function Stop-FleroServices {
  Stop-Process -Name "mediamtx", "obs64" -Force -ErrorAction SilentlyContinue
  Remove-Item -Path "$env:APPDATA\obs-studio\.sentinel" -Recurse -Force -ErrorAction SilentlyContinue
  $conns = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
  }
  if ($script:fleroChromeHwnd -ne [IntPtr]::Zero) {
    [void][FleroWin32]::PostMessage($script:fleroChromeHwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
    $script:fleroChromeHwnd = [IntPtr]::Zero
  }
  [void][FleroWin32]::SetDisplayConfig(0, [IntPtr]::Zero, 0, [IntPtr]::Zero, 0x00000081)
}

$form = New-Object System.Windows.Forms.Form
$form.Text = "Flero"
$form.Size = New-Object System.Drawing.Size(280, 155)
$form.StartPosition = "CenterScreen"
$form.FormBorderStyle = "FixedDialog"
$form.MaximizeBox = $false
$form.BackColor = [System.Drawing.Color]::FromArgb(24, 24, 27)
$form.ForeColor = [System.Drawing.Color]::White

$status = New-Object System.Windows.Forms.Label
$status.AutoSize = $false
$status.Size = New-Object System.Drawing.Size(244, 28)
$status.Location = New-Object System.Drawing.Point(12, 18)
$status.TextAlign = "MiddleCenter"
$status.Font = New-Object System.Drawing.Font("Segoe UI", 10, [System.Drawing.FontStyle]::Bold)
$form.Controls.Add($status)

$btn = New-Object System.Windows.Forms.Button
$btn.Size = New-Object System.Drawing.Size(140, 38)
$btn.Location = New-Object System.Drawing.Point(62, 58)
$btn.FlatStyle = "Flat"
$btn.FlatAppearance.BorderSize = 0
$btn.Font = New-Object System.Drawing.Font("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)
$btn.ForeColor = [System.Drawing.Color]::White
$btn.Cursor = [System.Windows.Forms.Cursors]::Hand
$form.Controls.Add($btn)

function Update-UI {
  if (Test-FleroRunning) {
    $status.Text = "Status: Running"
    $status.ForeColor = [System.Drawing.Color]::FromArgb(74, 222, 128)
    $btn.Text = "Stop Flero"
    $btn.BackColor = [System.Drawing.Color]::FromArgb(220, 38, 38)
  } else {
    $status.Text = "Status: Stopped"
    $status.ForeColor = [System.Drawing.Color]::FromArgb(161, 161, 170)
    $btn.Text = "Start Flero"
    $btn.BackColor = [System.Drawing.Color]::FromArgb(234, 88, 12)
  }
}

$btn.Add_Click({
  $btn.Enabled = $false
  if (Test-FleroRunning) {
    $status.Text = "Stopping..."
    $form.Refresh()
    Stop-FleroServices
    Start-Sleep -Milliseconds 600
  } else {
    $status.Text = "Starting..."
    $form.Refresh()
    Start-FleroServices
    Start-Sleep -Seconds 2
  }
  Update-UI
  $btn.Enabled = $true
})

Update-UI
[void]$form.ShowDialog()
