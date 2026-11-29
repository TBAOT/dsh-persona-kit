param(
  [string]$Url = "file:///C:/A/work/%E4%BC%98%E8%B4%A8%E9%A1%B9%E7%9B%AE/dsh-persona-kit/design/panel-sample.html",
  [string]$Out = "$env:TEMP\panel-sample.png",
  [string]$Title = "persona-panel-sample",
  [int]$Width = 1080,
  [int]$Height = 880,
  [int]$CropTop = 26
)

Add-Type -AssemblyName System.Drawing

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win {
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

$edge = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $edge) { Write-Error "no Edge/Chrome found"; exit 1 }

$proc = Start-Process -FilePath $edge -PassThru -ArgumentList @(
  "--app=$Url",
  "--window-size=$Width,$Height",
  "--window-position=40,40",
  "--disable-features=Translate",
  "--force-device-scale-factor=1",
  "--no-first-run",
  "--no-default-browser-check",
  "--user-data-dir=$env:TEMP\dsh-sample-profile"
)

$hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 250
  $candidate = Get-Process msedge, chrome -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$Title*" } |
    Select-Object -First 1
  if ($candidate) { $hwnd = $candidate.MainWindowHandle; break }
}

if ($hwnd -eq [IntPtr]::Zero) {
  Write-Error "window not found"
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  exit 1
}

[void][Win]::SetForegroundWindow($hwnd)
[void][Win]::MoveWindow($hwnd, 40, 40, $Width, $Height, $true)

$rect = New-Object Win+RECT
[void][Win]::GetWindowRect($hwnd, [ref]$rect)
$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top

$attempt = 0
$size = 0
$ok = $true
do {
  $attempt++
  Start-Sleep -Milliseconds 900
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $gfx.GetHdc()
  $ok = [Win]::PrintWindow($hwnd, $hdc, 2)
  $gfx.ReleaseHdc($hdc)
  $gfx.Dispose()

  if ($CropTop -gt 0 -and ($h - $CropTop) -gt 100) {
    $cropRect = New-Object System.Drawing.Rectangle(0, $CropTop, $w, ($h - $CropTop))
    $cropped = $bmp.Clone($cropRect, $bmp.PixelFormat)
    $cropped.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $cropped.Dispose()
  } else {
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  }
  $bmp.Dispose()

  $size = (Get-Item $Out).Length
  if ($size -lt 15000 -and $attempt -lt 3) { Start-Sleep -Milliseconds 1600 }
} while ($size -lt 15000 -and $attempt -lt 3)

Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Get-Process msedge, chrome -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowTitle -like "*$Title*" } |
  Stop-Process -Force -ErrorAction SilentlyContinue

if (-not $ok) { Write-Error "PrintWindow failed"; exit 1 }
Write-Output ("saved " + $Out + " (" + $size + " bytes, attempt " + $attempt + ")")
