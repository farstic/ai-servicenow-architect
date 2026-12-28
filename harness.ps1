# Runs as an ordinary account whose name has a space, in Windows PowerShell 5.1: installs 2.2.6 as its README says, answers the questions, and judges the report.
param([string]$Case, [string]$Url, [string]$Out)
$ErrorActionPreference = 'Continue'
Start-Transcript -LiteralPath (Join-Path $Out 'window.txt') | Out-Null
$bad = New-Object System.Collections.ArrayList
function Check([bool]$Ok, [string]$What) { Write-Host "$(if ($Ok) { 'ok  ' } else { 'BAD ' }) $What"; if (-not $Ok) { [void]$bad.Add($What) } }
try {
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  Check ($PSVersionTable.PSVersion.Major -eq 5) "Windows PowerShell 5 ($($PSVersionTable.PSVersion))"
  Check (-not $admin) 'no administrator rights'
  Check ($env:USERPROFILE.Contains(' ')) 'a profile folder with a space'
  Set-Location -LiteralPath $env:USERPROFILE
  cmd.exe /d /c "git -c advice.detachedHead=false clone --quiet --branch v2.2.6 https://github.com/farstic/snowarch.git AI-Arch 2>&1" | Out-Host
  Set-Location -LiteralPath (Join-Path $env:USERPROFILE 'AI-Arch')
  cmd.exe /d /c ".\bootstrap.cmd --mode design --yes --skip-claude-check > `"$Out\install.txt`" 2>&1 < nul"
  Write-Host "install of 2.2.6: exit $LASTEXITCODE"
  $origin = (cmd.exe /d /c 'git config --get remote.origin.url') -join ''
  if ($Case -eq 'fail') { cmd.exe /d /c 'git config --global protocol.file.allow never' }   # the copy is made over https, the upgrade then cannot read it

  # The runner has no Claude Code, and the upgrade rightly refuses without one: a stand-in that answers its version, and nothing else.
  $bin = Join-Path $env:USERPROFILE 'bin'; [void](New-Item -ItemType Directory -Force $bin)
  [IO.File]::WriteAllText((Join-Path $bin 'claude.cmd'), "@echo 2.1.355 (Claude Code)`r`n")
  $env:PATH = "$bin;$env:PATH"

  $script:asked = 0
  function global:Read-Host([string]$Prompt) {
    $script:asked++
    $a = switch ($Case) { 'yes' { 'да' } 'fail' { 'да' } 'none' { '' } 'empty' { if ($Prompt -match 'започвам') { 'да' } else { '' } } }
    Write-Host "$Prompt : $a"
    return $a
  }
  # The very line of the owner.
  $line = "irm $Url | iex"
  # GitHub's file server can be busy for a moment (503, seen here): the owner pastes the line once more, and so does this.
  for ($try = 1; $try -le 4; $try++) {
    try { Invoke-Expression $line; break } catch { if ($_.FullyQualifiedErrorId -notmatch 'WebCmdlet' -or $try -eq 4) { throw }; Write-Host "try ${try}: $($_.Exception.Message)"; Start-Sleep -Seconds 20 }
  }

  $now = (cmd.exe /d /c 'git describe --tags --exact-match 2>nul') -join ''
  Check (((cmd.exe /d /c 'git config --get remote.origin.url') -join '') -eq $origin) "origin is what it was ($origin)"
  $want = $(if ($Case -in @('yes', 'empty')) { 'v2.2.7-rc.1' } else { 'v2.2.6' })
  Check ($now -eq $want) "the install is on $now, expected $want"
  $reports = @(Get-ChildItem -LiteralPath ([Environment]::GetFolderPath('Desktop')) -Filter 'rc1-windows-*.txt')
  if ($Case -eq 'none') { Check ($reports.Count -eq 0) 'nothing was started, so there is no report' }
  else {
    Check ($reports.Count -eq 1) "one report on the Desktop ($($reports.Count))"
    Copy-Item -LiteralPath $reports[0].FullName -Destination (Join-Path $Out 'report.txt')
    $t = [IO.File]::ReadAllText($reports[0].FullName, [Text.Encoding]::UTF8)
    foreach ($w in @($env:USERNAME, $env:COMPUTERNAME, $env:USERPROFILE, 'ANAPET~1', 'Ana%20Petrova', 'Petrova')) { Check (-not ($t -match ('(?i)' + [regex]::Escape($w)))) 'a name of this computer or of its user is not in the report' }
    Check (-not ($t -match '(?i)service-now\.com|LIC-\d|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}')) 'no address of an instance, licence number or e-mail'
    Check ($t.Contains('Точка 1') -or $t.Contains('Надграждането не стана')) 'Cyrillic is whole in the file'
    Check (-not $t.Contains([string][char]0xFFFD)) 'no replacement character in the file'
    if ($Case -eq 'fail') { Check ($t.Contains('Надграждането не стана')) 'the failed upgrade is said'; Check ($t -match "transport 'file' not allowed") 'and it failed where it was made to'; Check (-not $t.Contains('Точка К1')) 'and nothing more is asked' }
    else { Check ($t.Contains('Точка К8')) 'every question was asked' }
    Check (-not (Test-Path (Join-Path $env:TEMP 'snowarch-rc1-*'))) 'the private copy is gone from TEMP'
  }
  if ($Case -eq 'yes') {
    # The way back, as the script prints it.
    cmd.exe /d /c '.\snowarch.cmd upgrade --to v2.2.6 --yes 2>&1 < nul' | Select-Object -Last 4 | Out-Host
    Check (((cmd.exe /d /c 'git describe --tags --exact-match 2>nul') -join '') -eq 'v2.2.6') 'the way back ends on v2.2.6'
  }
  Check ($script:asked -lt 60) "questions asked: $($script:asked)"
} catch { Check $false "the harness stopped: $($_.Exception.Message) at $($_.InvocationInfo.ScriptLineNumber)" }
Stop-Transcript | Out-Null
$window = [IO.File]::ReadAllText((Join-Path $Out 'window.txt'))
if ($Case -ne 'none' -and -not $window.Contains('Проверка на 2.2.7-rc.1')) { [void]$bad.Add('Cyrillic is not whole in the window') }
[IO.File]::WriteAllText((Join-Path $Out 'verdict.txt'), $(if ($bad.Count) { "BAD`r`n" + ($bad -join "`r`n") } else { 'GOOD' }), (New-Object System.Text.UTF8Encoding($false)))
