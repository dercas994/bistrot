@echo off
rem BiStrot - aggiornamento automatico dell'addon (WoW Forever).
rem Doppio clic: installa l'aggiornamento giornaliero e aggiorna subito l'addon.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText('%~f0'); $BiStrotCode=$s.Substring($s.LastIndexOf('#PS1#')+5); Invoke-Expression $BiStrotCode"
pause
exit /b
#PS1#
# ---- BiStrot: aggiornamento dell'addon ----
$ErrorActionPreference = 'Stop'
$api  = 'https://gnrkfohmrcjuakqyihxx.supabase.co/functions/v1/bistrot'
$auto = $args -contains '-Auto'
$dir  = Join-Path $env:LOCALAPPDATA 'BiStrot'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$cfg  = Join-Path $dir 'cartella-addons.txt'
$log  = Join-Path $dir 'ultimo-aggiornamento.txt'
function Say($t) { if (-not $auto) { Write-Host $t } ; Add-Content -Path $log -Value ("{0:yyyy-MM-dd HH:mm}  {1}" -f (Get-Date), $t) }

# 1. cartella AddOns di WoW Forever
$addons = $null
if (Test-Path $cfg) { $addons = (Get-Content $cfg -Raw).Trim() }
if (-not $addons -or -not (Test-Path $addons)) {
  if ($auto) { Say 'Cartella AddOns non trovata: rilancia BiStrot-Aggiornamento.cmd'; exit }
  $roots = @(${env:ProgramFiles(x86)}, $env:ProgramFiles, 'C:\Games', 'D:\', 'D:\Games', 'E:\', 'E:\Games') | Where-Object { $_ }
  $addons = $roots | ForEach-Object { Join-Path $_ 'World of Warcraft\_forever_\Interface\AddOns' } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $addons) {
    Write-Host 'Non trovo WoW Forever: scegli la cartella World of Warcraft\_forever_\Interface\AddOns'
    Add-Type -AssemblyName System.Windows.Forms
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = 'Scegli World of Warcraft\_forever_\Interface\AddOns'
    if ($d.ShowDialog() -ne 'OK') { Write-Host 'Annullato.'; exit }
    $addons = $d.SelectedPath
  }
  Set-Content -Path $cfg -Value $addons
}

# 2. versione installata e versione disponibile
$toc = Join-Path $addons 'BiStrot\BiStrot.toc'
$local = [int64]0
if (Test-Path $toc) {
  $m = Select-String -Path $toc -Pattern '## Version: (\d+)' | Select-Object -First 1
  if ($m) { $local = [int64]$m.Matches[0].Groups[1].Value }
}
try {
  $remote = [int64](Invoke-RestMethod -UseBasicParsing "$api`?action=addon-version").version
} catch { Say "Server non raggiungibile: $($_.Exception.Message)"; exit }

# 3. scarica ed estrai se c'è una versione nuova
if ($remote -gt $local) {
  $zip = Join-Path $env:TEMP "BiStrot-$remote.zip"
  Invoke-WebRequest -UseBasicParsing "$api`?action=addon-zip" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $addons -Force
  Remove-Item $zip -ErrorAction SilentlyContinue
  Say "Addon aggiornato alla versione $remote (prima: $local). In gioco fai /reload."
} else {
  Say "Addon già aggiornato (versione $local)."
}

# 4. primo avvio: copia di questo script e aggiornamento automatico (ogni giorno e a ogni accesso)
if (-not $auto) {
  $self = Join-Path $dir 'aggiorna.ps1'
  Set-Content -Path $self -Value $BiStrotCode -Encoding UTF8
  $arg = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$self`" -Auto"
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
  $triggers = @(New-ScheduledTaskTrigger -Daily -At '10:17')
  try { $triggers += New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME } catch { }
  try {
    Register-ScheduledTask -TaskName 'BiStrot - aggiornamento addon' -Action $action -Trigger $triggers -Settings $settings -Force | Out-Null
  } catch {
    Register-ScheduledTask -TaskName 'BiStrot - aggiornamento addon' -Action $action -Trigger (New-ScheduledTaskTrigger -Daily -At '10:17') -Settings $settings -Force | Out-Null
  }
  Write-Host ''
  Write-Host 'Fatto: BiStrot si aggiornera da solo ogni giorno e quando accendi il PC.'
  Write-Host "Cartella AddOns: $addons"
  Write-Host "Per toglierlo: Utilita di pianificazione -> 'BiStrot - aggiornamento addon' -> Elimina."
}
