# Global Windows hotkeys for Pomegranate, so the shortcuts work even when the app is closed:
#   Ctrl+Space      a small "Add a task" window at the top of the screen (quickadd-hotkey.pyw)
#   Ctrl+0          a small timer that stays on top of every window (quickadd-hotkey.pyw)
#   Ctrl+Alt+Space  add a task in the full app
#   Ctrl+Alt+0      start a 25/5 session
# Windows only lets Start Menu shortcuts have Ctrl+Alt / Ctrl+Shift hotkeys, so these are
# the in-app Ctrl+Space / Ctrl+0 with Alt added. They open the installed app (or bring the
# open window forward) on ./?do=add or ./?do=focus, which shortcuts.js handles.
#
# Install the app from Chrome or Edge first, then run:
#   powershell -ExecutionPolicy Bypass -File hotkeys\install-hotkeys.ps1
# Run with -Uninstall to remove the hotkeys.
# Ctrl+Space and Ctrl+0 need Python (pythonw.exe on PATH). They start when you sign in to Windows.

param([switch]$Uninstall, [string]$AppUrl = 'https://matthewtang29.github.io/pomodoro-timer/')

$appUrl = $AppUrl
$programs = [Environment]::GetFolderPath('Programs')
$folder = Join-Path $programs 'Pomegranate Hotkeys'
$startupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Pomegranate Ctrl+Space.lnk'
$script = Join-Path $PSScriptRoot 'quickadd-hotkey.pyw'

# stop the Ctrl+Space / Ctrl+0 helper if it's running (so a reinstall picks up the new settings)
Get-CimInstance Win32_Process -Filter "Name = 'pythonw.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*quickadd-hotkey.pyw*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($Uninstall) {
  Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $startupLnk -Force -ErrorAction SilentlyContinue
  Write-Host 'Removed the Pomegranate hotkeys.'
  return
}

# Find the shortcut Chrome / Edge made when the app was installed
$sh = New-Object -ComObject WScript.Shell
$app = Get-ChildItem $programs -Recurse -Filter 'Pomegranate.lnk' -ErrorAction SilentlyContinue |
  Where-Object { $_.DirectoryName -ne $folder } |
  ForEach-Object { $sh.CreateShortcut($_.FullName) } |
  Where-Object { $_.Arguments -match '--app-id=' } |
  Select-Object -First 1
if (-not $app) {
  Write-Host "Couldn't find the installed Pomegranate app. Install it from the browser (the install icon in the address bar), then run this again."
  exit 1
}

New-Item -ItemType Directory -Force $folder | Out-Null
$keys = @(
  @{ Name = 'Pomegranate - Add a task';     Do = 'add';   Key = 'Ctrl+Alt+Space' },
  @{ Name = 'Pomegranate - Start 25-5';     Do = 'focus'; Key = 'Ctrl+Alt+0' }
)
foreach ($k in $keys) {
  $lnk = $sh.CreateShortcut((Join-Path $folder "$($k.Name).lnk"))
  $lnk.TargetPath = $app.TargetPath
  $lnk.Arguments = "$($app.Arguments) --app-launch-url-for-shortcuts-menu-item=`"$($appUrl)?do=$($k.Do)`""
  $lnk.IconLocation = $app.IconLocation
  $lnk.Hotkey = $k.Key
  $lnk.Save()
  Write-Host "$($k.Key)  ->  $($k.Name)"
}

# Ctrl+Space: the small Add a task window, opened by quickadd-hotkey.pyw in the same browser
# and profile as the installed app (so it shares its tasks)
$pythonw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
$browser = $app.TargetPath -replace '_proxy\.exe$', '.exe'
if (-not (Test-Path $browser)) { $browser = $app.TargetPath }
$profileDir = if ($app.Arguments -match '--profile-directory=(?:"([^"]+)"|(\S+))') { if ($Matches[1]) { $Matches[1] } else { $Matches[2] } } else { 'Default' }
if (-not $pythonw) {
  Write-Host "Ctrl+Space and Ctrl+0 skipped: couldn't find pythonw.exe. Install Python, then run this again."
} else {
  @{ browser = $browser; profile = $profileDir; url = "$($appUrl)?popup=add" } | ConvertTo-Json |
    Set-Content -Encoding utf8 (Join-Path $PSScriptRoot 'quickadd-hotkey.json')
  $lnk = $sh.CreateShortcut($startupLnk)
  $lnk.TargetPath = $pythonw
  $lnk.Arguments = "`"$script`""
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.IconLocation = $app.IconLocation
  $lnk.Save()
  Start-Process $pythonw -ArgumentList "`"$script`"" -WorkingDirectory $PSScriptRoot
  Write-Host 'Ctrl+Space  ->  small Add a task window (starts with Windows)'
  Write-Host 'Ctrl+0      ->  small always-on-top timer (starts with Windows)'
}
Write-Host 'Done. The hotkeys work from anywhere in Windows (give it a few seconds after installing).'
