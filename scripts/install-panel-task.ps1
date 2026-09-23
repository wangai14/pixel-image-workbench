# Registers (or re-registers) the "PixelForge Panel" scheduled task.
# The task owns the panel process, so closing a terminal or this Codex chat
# does not stop it. It starts at logon and is kept alive by a repeating
# trigger plus restart-on-failure.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-panel-task.ps1
# Remove: Unregister-ScheduledTask -TaskName 'PixelForge Panel' -Confirm:$false
# ASCII-only comments on purpose: PowerShell 5.1 reads BOM-less .ps1 files as ANSI.

param(
  [string]$TaskName = 'PixelForge Panel',
  [int]$KeepAliveMinutes = 2,
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'

$scriptsDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$projectDir = Split-Path -Parent $scriptsDir
$vbs = Join-Path $scriptsDir 'run-panel-hidden.vbs'
if (-not (Test-Path -LiteralPath $vbs)) { throw "Launcher not found: $vbs" }

$user = "$env:USERDOMAIN\$env:USERNAME"
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'

$action = New-ScheduledTaskAction -Execute $wscript -Argument ('//B "' + $vbs + '"') -WorkingDirectory $projectDir
$triggers = @(
  (New-ScheduledTaskTrigger -AtLogOn -User $user),
  (New-ScheduledTaskTrigger -AtStartup),
  (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $KeepAliveMinutes))
)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -DontStopOnIdleEnd `
  -StartWhenAvailable -MultipleInstances IgnoreNew `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

$task = New-ScheduledTask -Action $action -Trigger $triggers -Principal $principal -Settings $settings `
  -Description 'PixelForge image workbench: auto-start at logon, kept alive in the background, independent of terminals and Codex chats.'
Register-ScheduledTask -TaskName $TaskName -InputObject $task -Force | Out-Null

if (-not $NoStart) { Start-ScheduledTask -TaskName $TaskName }

Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State
