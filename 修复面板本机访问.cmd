@echo off
setlocal
cd /d "%SystemRoot%\System32"
echo PixelForge - allow only 127.0.0.1 to 127.0.0.1:4187 TCP for Node.js
echo This does NOT allow connections from your LAN or the Internet.
echo [A] Apply and test     [R] Remove this rule     [Q] Quit
choice /c ARQ /n /m "Select A, R or Q: "
if errorlevel 3 exit /b
if errorlevel 2 (set "PF_MODE=remove") else (set "PF_MODE=apply")
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference='Stop'; $name='PixelForge-Localhost-TCP-4187-v1'; $exe='C:\Program Files\nodejs\node.exe';" ^
  "if(-not ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Right-click the CMD file and select Run as administrator.'};" ^
  "$old=Get-NetFirewallRule -PolicyStore PersistentStore -Name $name -ErrorAction SilentlyContinue;" ^
  "if($env:PF_MODE -eq 'remove'){if($old){Remove-NetFirewallRule -PolicyStore PersistentStore -Name $name};Write-Host 'Rule removed or already absent.';exit 0};" ^
  "$listener=Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4187 -State Listen -ErrorAction SilentlyContinue;" ^
  "if(@($listener).Count -ne 1){throw 'Start the local panel first.'};" ^
  "$proc=Get-CimInstance Win32_Process -Filter ('ProcessId='+$listener.OwningProcess);" ^
  "if($proc.ExecutablePath -ne $exe -or $proc.CommandLine -notmatch '\bserver\.mjs\b'){throw 'Unexpected listener. No change.'};" ^
  "function ReadLocal($path){$req=[System.Net.HttpWebRequest]::Create('http://127.0.0.1:4187'+$path);$req.AllowAutoRedirect=$false;$req.Timeout=5000;$req.ReadWriteTimeout=5000;$req.KeepAlive=$false;$res=$req.GetResponse();try{if([int]$res.StatusCode -ne 200){throw 'Unexpected HTTP status'};$reader=New-Object System.IO.StreamReader($res.GetResponseStream());try{$reader.ReadToEnd()}finally{$reader.Dispose()}}finally{$res.Dispose()}};" ^
  "function TestPanel {if((ReadLocal '/') -notmatch 'pf-team\.js'){throw 'Unexpected home page'};$state=(ReadLocal '/api/bootstrap') | ConvertFrom-Json;if($state.setup -isnot [bool] -or $state.PSObject.Properties.Name -notcontains 'user'){throw 'Unexpected bootstrap response'}};" ^
  "try{TestPanel;Write-Host 'OK: already working. No change.';exit 0}catch{if($old){throw 'Rule already exists but check failed. No change.'}};" ^
  "$added=$false;try{New-NetFirewallRule -PolicyStore PersistentStore -Name $name -DisplayName 'PixelForge localhost only TCP 4187' -Enabled True -Direction Inbound -Action Allow -Program $exe -Protocol TCP -LocalAddress 127.0.0.1 -RemoteAddress 127.0.0.1 -LocalPort 4187 -EdgeTraversalPolicy Block | Out-Null;$added=$true;Start-Sleep -Seconds 1;TestPanel;Write-Host 'OK: home and bootstrap verified. Open http://127.0.0.1:4187/'}catch{if($added){Remove-NetFirewallRule -PolicyStore PersistentStore -Name $name;Write-Host 'Check failed. New rule removed.'};throw}"
pause
