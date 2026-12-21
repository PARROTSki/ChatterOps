# Installs ChatterOps on this PC the way a person does (an installer that came from the internet) and takes a picture of
# every step: pwsh scripts/install-check/windows.ps1 -Installer <the .exe> -Out <folder for the pictures>. For GitHub's
# machines only (.github/workflows/install-check.yml): it changes this PC's settings. It fails at the end when
# ChatterOps didn't open.
param([Parameter(Mandatory)][string]$Installer, [Parameter(Mandatory)][string]$Out, [string]$DownloadUrl = '')
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Installer = (Resolve-Path $Installer).Path
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$script:n = 0
$auto = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$any = [System.Windows.Automation.Condition]::TrueCondition

function Shot([string]$name) {
  $script:n++
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try { $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size) } catch { Write-Host "no picture: $_" }
  $bmp.Save((Join-Path $Out ('{0:00}-{1}.png' -f $script:n, $name)))
  $g.Dispose(); $bmp.Dispose()
  Write-Host "== picture $($script:n): $name"
}

function Words([string]$like = '*', [int]$most = 60) {
  foreach ($w in $auto::RootElement.FindAll($scope::Children, $any)) {
    $title = $w.Current.Name
    if ("$title|$($w.Current.ClassName)" -notlike $like) { continue }
    Write-Host "# window: $title ($($w.Current.ClassName)) $($w.Current.BoundingRectangle)"
    $i = 0
    foreach ($e in $w.FindAll($scope::Descendants, $any)) {
      if (-not $e.Current.Name) { continue }
      Write-Host "  $($e.Current.ControlType.ProgrammaticName -replace 'ControlType\.',''): $($e.Current.Name)"
      if (++$i -ge $most) { break }
    }
  }
}

function Press([string[]]$names) {
  foreach ($name in $names) {
    $c = New-Object System.Windows.Automation.PropertyCondition($auto::NameProperty, $name)
    $e = $auto::RootElement.FindFirst($scope::Descendants, $c)
    if (-not $e) { continue }
    try {
      $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      Write-Host "pressed $name"; return $true
    } catch { Write-Host "couldn't press ${name}: $_" }
  }
  Write-Host "not there: $($names -join ', ')"
  return $false
}

# Presses the first thing whose name matches, or points the mouse at it (what only shows while it's pointed at).
Add-Type -Namespace Check -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] static extern void mouse_event(uint what, int x, int y, uint data, System.IntPtr extra); public static void Click() { mouse_event(2, 0, 0, 0, System.IntPtr.Zero); mouse_event(4, 0, 0, 0, System.IntPtr.Zero); }'
function FindLike([string]$pattern) {
  foreach ($e in $auto::RootElement.FindAll($scope::Descendants, $any)) { if ($e.Current.Name -match $pattern -and -not $e.Current.BoundingRectangle.IsEmpty) { return $e } }
}
function PointAt([string]$pattern) {
  $e = FindLike $pattern
  if (-not $e) { Write-Host "not there: $pattern"; return $false }
  $r = $e.Current.BoundingRectangle
  foreach ($step in 5..0) { [Check.Mouse]::SetCursorPos([int]($r.X + $r.Width / 2 + $step * 3), [int]($r.Y + $r.Height / 2)) | Out-Null; Start-Sleep -Milliseconds 60 }
  Write-Host "pointing at: $($e.Current.Name)"
  return $true
}

Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, OSArchitecture | Format-List
$explorer = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer'
$policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System'
Write-Host "SmartScreen before: $((Get-ItemProperty $explorer -ErrorAction SilentlyContinue).SmartScreenEnabled), policy: $((Get-ItemProperty $policy -ErrorAction SilentlyContinue).EnableSmartScreen)"
Set-ItemProperty $explorer SmartScreenEnabled Warn
if (-not (Test-Path $policy)) { New-Item -Force $policy | Out-Null }
Set-ItemProperty $policy EnableSmartScreen 1 -Type DWord
Set-ItemProperty $policy ShellSmartScreenLevel Warn
# Windows 11's first-sign-in questions cover the screen on a fresh machine.
Get-Process WWAHost, UserOOBEBroker -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
foreach ($w in $auto::RootElement.FindAll($scope::Children, $any)) {
  if ($w.Current.ClassName -match 'Shell_OOBEProxy|ApplicationFrameWindow') {
    Write-Host "Closing: $($w.Current.Name) (process $($w.Current.ProcessId), $((Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue).ProcessName))"
    try { $w.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close() } catch { Write-Host "  $_" }
  }
}
(New-Object -ComObject Shell.Application).MinimizeAll()
Start-Sleep 2

# 1. The installer, marked as a browser marks a download, opened from the Explorer.
Set-Content -Path $Installer -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3`r`nHostUrl=https://github.com/"
Shot 'desktop'
Start-Process explorer.exe -ArgumentList "`"$Installer`""
Start-Sleep 12
Shot 'protected-your-pc'
Words
if (Press @('More info')) {
  Start-Sleep 2
  Shot 'more-info'
  Words '*SmartScreen*'
  Press @('Run anyway') | Out-Null
} else {
  Get-Process | Where-Object { $_.ProcessName -match 'smartscreen|ChatterOps' } | Format-Table ProcessName, Id
}

# 2. It installs by itself, then opens.
foreach ($i in 1..8) { Start-Sleep -Milliseconds 1200; Shot "installing-$i"; if (Get-Process ChatterOps -ErrorAction SilentlyContinue) { break } }
Words '*ChatterOps*'
$opened = $false
$started = Get-Date
$folder = "$env:LOCALAPPDATA\Programs\chatterops"
foreach ($i in 1..100) {
  if (Get-Process ChatterOps -ErrorAction SilentlyContinue | Where-Object MainWindowHandle) { $opened = $true; break }
  if ($i % 5 -eq 0) {
    $mb = [math]::Round(((Get-ChildItem $folder, "$env:TEMP\ns*" -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum) / 1MB)
    Write-Host "$([int]((Get-Date) - $started).TotalSeconds) s: $mb MB unpacked, installer running: $([bool](Get-Process ChatterOps-Setup* -ErrorAction SilentlyContinue))"
  }
  if ($i -eq 8) {
    Get-Process ChatterOps-Setup* -ErrorAction SilentlyContinue | Where-Object MainWindowHandle | ForEach-Object { [Check.Mouse]::SetForegroundWindow($_.MainWindowHandle) | Out-Null }
    Start-Sleep 1
    Shot 'still-installing'
  }
  Start-Sleep 4
}
Write-Host "Opened: $opened, $([int]((Get-Date) - $started).TotalSeconds) s after the last picture"
Start-Sleep 5
Shot 'opened'
Words '*ChatterOps*' 30
Get-Process ChatterOps -ErrorAction SilentlyContinue | Stop-Process -Force

# 3. What the browsers say about the download, and how to keep it.
if ($DownloadUrl) {
  $browsers = [ordered]@{ edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"; chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" }
  foreach ($b in $browsers.Keys) {
    if (-not (Test-Path $browsers[$b])) { Write-Host "no $b here"; continue }
    Start-Process $browsers[$b] -ArgumentList '--no-first-run', '--no-default-browser-check', '--force-renderer-accessibility', "--user-data-dir=$env:TEMP\$b", $DownloadUrl
    foreach ($i in 1..4) { Start-Sleep 4; Shot "$b-download-$i" }
    Words '*Chrome_WidgetWin*' 90
    if ($b -eq 'edge' -and (PointAt 'commonly downloaded')) {
      Start-Sleep 2; Shot 'edge-pointed-at'; Words '*Chrome_WidgetWin*' 90
      if (Press @('More actions', 'More actions for this download', 'More')) { Start-Sleep 2; Shot 'edge-more'; Words '*Chrome_WidgetWin*' 90 }
      if (Press @('Keep')) { Start-Sleep 3; Shot 'edge-keep'; Words '*Chrome_WidgetWin*' 90 }
      # "Keep anyway" is behind the arrow next to Delete.
      if (PointAt '^Open menu$') { [Check.Mouse]::Click(); Start-Sleep 2; Shot 'edge-delete-menu'; Words '*Chrome_WidgetWin*' 90 }
      if (Press @('Keep anyway')) { Start-Sleep 3; Shot 'edge-kept'; Words '*Chrome_WidgetWin*' 60 }
    }
    Get-Process msedge, chrome -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 2
  }
}

Write-Host "ChatterOps opened: $opened"
if (-not $opened) { exit 1 }
