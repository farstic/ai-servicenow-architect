# windows-rc1.ps1   The early Windows check of 2.2.7-rc.1, and six questions that only a Windows computer can answer.
# Windows PowerShell 5.1, in the install folder of an AI Architect 2.2.6. It needs no administrator rights and changes no setting of Windows: the text is
# read and run in the open window, with the one line that came with it.
#
# It writes one text file on the Desktop. The address of the instance, its label, the names of the user and of the computer, e-mail addresses and the licence
# number are taken out of every line before it is written. It opens neither the store of the instances nor the licence file.
# WHAT IT CHANGES: the version of this install (that is the test), and for the time of the upgrade the address that git calls origin; that is put back whatever happens.

function Start-Rc1Check {
  $Old = 'v2.2.6'; $Rc = 'v2.2.7-rc.1'
  $Dist = 'https://github.com/farstic/snowarch.git'; $Eng = 'https://github.com/farstic/ai-servicenow-architect.git'
  $Root = (Get-Location).ProviderPath
  $Stamp = Get-Date -Format 'yyyyMMdd-HHmm'
  $Report = Join-Path ([Environment]::GetFolderPath('Desktop')) "rc1-windows-$Stamp.txt"
  $Work = Join-Path $env:TEMP "snowarch-rc1-$Stamp"
  $Utf8 = New-Object System.Text.UTF8Encoding($false)
  $script:Labels = @()
  $script:Code = 0
  # An older window of Windows PowerShell can stand on a code page without Cyrillic; what the programs print is read from files as UTF-8, whatever it is.

  function Hide([string]$Text) {
    if ([string]::IsNullOrEmpty($Text)) { return '' }
    $t = $Text -replace "$([char]27)\[[0-9;]*m", ''
    $t = $t -replace '(?i)https?://[a-z0-9.-]*service-now\.com[^\s"]*', '<instance>'
    $t = $t -replace '(?i)[a-z0-9.-]+\.service-now\.com', '<instance>'
    $t = $t -replace '(?i)\bLIC-[0-9a-z-]+', '<licence>'
    $t = $t -replace '(?i)[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}', '<email>'
    foreach ($w in @($env:USERPROFILE, $env:USERNAME, $env:COMPUTERNAME, $env:USERDOMAIN, [uri]::EscapeDataString([string]$env:USERNAME)) + $script:Labels) {
      if ($w -and $w.Length -ge 3) { $t = $t -replace ('(?i)' + [regex]::Escape($w)), '<hidden>' }
    }
    # The short form of a folder's name (IVANPE~1), which Windows itself puts into TEMP, and the parts of a name of two words.
    $t = $t -replace '(?i)(?<=[\\/])[^\\/\s~"]{1,8}~\d(?=[\\/])', '<hidden>'
    foreach ($w in ([string]$env:USERNAME -split '[ ._-]+')) { if ($w.Length -ge 4) { $t = $t -replace ('(?i)\b' + [regex]::Escape($w) + '\b'), '<hidden>' } }
    return $t
  }
  # Every way of writing goes through Hide, so nothing reaches the file as it was.
  function Note([string]$Text) { [IO.File]::AppendAllText($Report, (Hide $Text) + "`r`n", $Utf8) }
  function Tell([string]$Text) { Write-Host $Text; Note $Text }

  # Runs one line of cmd in the install folder. What it prints goes into the report; the window shows only that it runs.
  function Run-It([string]$Name, [string]$Line) {
    Write-Host ''; Write-Host "... $Name (може да отнеме няколко минути)" -ForegroundColor Cyan
    $out = Join-Path $Work 'out.txt'
    $from = Get-Date
    cmd.exe /d /c "$Line > `"$out`" 2>&1 < nul"
    $script:Code = $LASTEXITCODE
    $text = ''
    if (Test-Path -LiteralPath $out) { $text = [IO.File]::ReadAllText($out, [Text.Encoding]::UTF8) }
    # The label of the instance stands in the Mode line. It is learned here, before anything is written.
    foreach ($m in [regex]::Matches($text, 'Mode: live \S+ ([A-Za-z0-9._-]+) \(')) { $script:Labels += $m.Groups[1].Value }
    foreach ($m in [regex]::Matches($text, 'instance=([A-Za-z0-9._-]+)')) { $script:Labels += $m.Groups[1].Value }
    $script:Labels = @($script:Labels | Where-Object { $_ -notin @('pdi', 'dev', 'test', 'prod', 'uat', 'none') } | Select-Object -Unique)
    Note ''; Note "=== $Name"; Note "> $Line"; Note $text
    Note ("exit {0}, {1:n0} s" -f $script:Code, ((Get-Date) - $from).TotalSeconds)
    Write-Host "    готово, код $($script:Code)"
    return $text
  }
  function Git-Text([string]$Arguments) { return ((cmd.exe /d /c "git $Arguments 2>nul") -join "`n").Trim() }

  # One question: yes, no or Enter for "not looked at", and one line of text. $Type: the exact words to type.
  function Ask([string]$Point, [string]$Question, [string]$Type = '') {
    Write-Host ''; Write-Host "Точка $Point" -ForegroundColor Yellow
    if ($Type) { Write-Host 'Напишете:'; Write-Host "    $Type" -ForegroundColor Cyan }
    Write-Host $Question
    $words = @{ 'да' = 'да'; 'd' = 'да'; 'da' = 'да'; 'y' = 'да'; 'yes' = 'да'; 'не' = 'не'; 'n' = 'не'; 'ne' = 'не'; 'no' = 'не'; '' = 'без отговор' }
    do { $a = ([string](Read-Host 'Отговор: да, не, или само Enter, ако не сте проверили')).Trim().ToLowerInvariant() } until ($words.ContainsKey($a))
    $line = [string](Read-Host 'Един ред бележка (или само Enter)')
    Note ''; Note "=== Точка $Point"; if ($Type) { Note "> $Type" }; Note $Question; Note ('Отговор: ' + $words[$a]); if ($line) { Note "Бележка: $line" }
  }

  # ---- before anything ----
  if (-not (Test-Path -LiteralPath (Join-Path $Root 'snowarch.cmd'))) { Write-Host 'Това не е папката на AI Architect: тук няма snowarch.cmd. Влезте в нея с cd и пуснете реда пак.' -ForegroundColor Red; return }
  $here = Git-Text 'describe --tags --exact-match'
  if ($here -ne $Old) { Write-Host "Тази инсталация е на '$here', а проверката започва от $Old. Нищо не е променено." -ForegroundColor Red; return }
  if (Git-Text 'status --porcelain --untracked-files=no') { Write-Host 'Има променени файлове на продукта в тази папка (git status ги показва). Нищо не е променено.' -ForegroundColor Red; return }
  $origin = Git-Text 'config --get remote.origin.url'
  if ($origin -notmatch '(?i)github\.com[/:]farstic/snowarch(\.git)?/?$') { Write-Host 'Тази инсталация не е от farstic/snowarch. Нищо не е променено.' -ForegroundColor Red; return }
  [void](New-Item -ItemType Directory -Force -Path $Work)

  Write-Host 'Проверка на 2.2.7-rc.1 под Windows' -ForegroundColor Green
  Write-Host "Тази инсталация минава от $Old на $Rc. Затворете Claude Code в тази папка, преди да продължите."
  Write-Host 'Първата част върви сама, най-много 10 минути. После има въпроси, около 12 минути. Администраторски права не са нужни.'
  Write-Host 'Командата doctor се свързва веднъж с вашата инстанция, само за четене. Нищо не се записва в нея.'
  if (([string](Read-Host 'Да започвам ли? (да / не)')).Trim().ToLowerInvariant() -notin @('да', 'da', 'd', 'y', 'yes')) { Write-Host 'Нищо не е променено.'; return }

  Tell "rc.1 on Windows, $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
  Note "Windows $([Environment]::OSVersion.Version)   PowerShell $($PSVersionTable.PSVersion)   $(Git-Text '--version')   node $((cmd.exe /d /c 'node --version 2>nul') -join '')"
  Note "Execution policy (not changed): $(Get-ExecutionPolicy)"
  # Extra question 5: MachinePolicy and UserPolicy are a company's.
  Note ((Get-ExecutionPolicy -List | ForEach-Object { "  $($_.Scope): $($_.ExecutionPolicy)" }) -join "`r`n")
  $byPolicy = @(Get-ExecutionPolicy -List | Where-Object { $_.Scope -in @('MachinePolicy', 'UserPolicy') -and $_.ExecutionPolicy -ne 'Undefined' }).Count -gt 0
  Tell "Правило на фирмата за скриптове: $(if ($byPolicy) { 'има' } else { 'няма' })"

  # ---- point 1: the upgrade ----
  [void](Run-It "doctor of $Old, before" '.\snowarch.cmd doctor')
  # An installed 2.2.6 holds v2.2.1 to v2.2.6 at the commits of farstic/snowarch, and git does not replace them with those of the engineering repository. So the
  # candidate comes from a private copy of farstic/snowarch that has one tag more. It lies in TEMP and is needed for the upgrade only.
  $Private = Join-Path $Work 'origin.git'
  [void](Run-It 'a private copy of farstic/snowarch' "git clone -q --bare $Dist `"$Private`"")
  if ($script:Code -ne 0) { Tell 'STOP: no copy of farstic/snowarch. Nothing was changed.'; Write-Host "Файлът: $Report"; return }
  [void](Run-It "one tag more: $Rc" "git -C `"$Private`" fetch -q --no-tags $Eng refs/tags/${Rc}:refs/tags/${Rc}")
  if ($script:Code -ne 0) { Tell "STOP: $Rc is not on GitHub. Nothing was changed."; Write-Host "Файлът: $Report"; return }
  $up = ''; $upCode = 1
  try {
    [void](Git-Text "remote set-url origin `"$Private`"")
    $up = Run-It "upgrade --pre --to $Rc" ".\snowarch.cmd upgrade --pre --to $Rc --yes"
    $upCode = $script:Code
  } finally {
    [void](Git-Text "remote set-url origin `"$origin`"")
  }
  Note "origin is as it was: $((Git-Text 'config --get remote.origin.url') -eq $origin)"
  $doc = Run-It 'doctor after the upgrade' '.\snowarch.cmd doctor'
  $now = Git-Text 'describe --tags --exact-match'
  # The tally is the doctor's own line, `DOCTOR: 41 ok, 1 warn, 0 fail`; without it nothing is claimed.
  $tally = [regex]::Match($doc, 'DOCTOR:[^\r\n]*?(\d+) fail[^\r\n]*')
  $fails = $(if ($tally.Success) { $tally.Groups[1].Value } else { 'не се чете' })
  Note ''; Tell "Точка 1: upgrade код $upCode, версия сега $now, брой FAIL в doctor: $fails"

  if ($upCode -ne 0 -or $now -ne $Rc) {
    Tell "Надграждането не стана. Инсталацията е на $now, адресът на git е върнат: $((Git-Text 'config --get remote.origin.url') -eq $origin)."
    Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Спирам дотук и не питам нищо повече. Изпратете този файл: $Report" -ForegroundColor Yellow
    return
  }

  # ---- point 6: the longest path of the documentation ----
  $ds = Run-It 'docs status' '.\snowarch.cmd docs status'
  $dsCode = $script:Code
  $docs = Join-Path $Root 'vendor\ServiceNowDocs\markdown'
  $longest = ''
  foreach ($d in (cmd.exe /d /c 'git -c core.longpaths=true -c core.quotepath=off -C vendor/ServiceNowDocs ls-files markdown')) { if ($d.Length -gt $longest.Length) { $longest = $d } }
  $full = Join-Path $Root ('vendor\ServiceNowDocs\' + $longest.Replace('/', '\'))
  $plain = $false; $long = $false
  try { [void][IO.File]::ReadAllBytes($full); $plain = $true } catch { }
  try { [void][IO.File]::ReadAllBytes('\\?\' + $full); $long = $true } catch { }
  Tell "Точка 6: docs status код $dsCode; най-дългият път има $($full.Length) знака; отваря се направо: $plain; отваря се като дълъг път: $long"
  Note "the longest page: $longest"

  # ---- point 7: an instance that was asleep ----
  $seen = @((($up + "`n" + $doc) -split "`r?`n") | Where-Object { $_ -match 'B08|SV-04' -and $_ -match '(?i)fail|warn|timed out|hibernat|asleep|unreachable|did not answer' })
  $row = @([IO.File]::ReadAllLines((Join-Path $Root 'docs\INSTALL-WINDOWS.md'), [Text.Encoding]::UTF8) | Where-Object { $_ -match '^\|' -and $_ -match 'B08' })
  if ($doc -match 'Mode: design-only') { Tell 'Точка 7: тази инсталация няма свързана инстанция, така че няма какво да се провери.' }
  elseif ($seen.Count -eq 0) { Tell 'Точка 7: инстанцията отговори навреме, така че редът за B08 не е видян на екрана.' }
  else {
    Tell 'Точка 7: инстанцията не отговори навреме. Екранът:'; foreach ($l in $seen) { Tell "  $l" }
    $match = $false
    foreach ($r in $row) { $m = [regex]::Match($r, '`(FAIL B08[^`]*)`'); if ($m.Success) { foreach ($l in $seen) { if ($l.Contains($m.Groups[1].Value)) { $match = $true } } } }
    Tell "  същото съобщение стои в ръководството: $match"
    foreach ($r in $row) { Note "  the row of the guide: $r" }
  }

  # ---- what the script finds out by itself ----
  $npm = (cmd.exe /d /c 'npm.cmd --version 2>&1') -join ' '
  Tell "Точка 5в: npm.cmd --version отговори: $npm"
  # A library that OneDrive syncs from Teams or SharePoint: is it on the same volume as the folder above it, and does the listing call it a link? No name is written.
  $libs = @(Get-ChildItem 'HKCU:\Software\SyncEngines\Providers\OneDrive' -ErrorAction SilentlyContinue | ForEach-Object { (Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue).MountPoint } |
    Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique -First 5)
  if ($libs.Count -eq 0) { Tell 'Папки от OneDrive, Teams или SharePoint: на този компютър няма.' }
  else {
    $js = Join-Path $Work 'shape.cjs'
    [IO.File]::WriteAllText($js, "const f=require('fs'),q=require('path');for(const p of process.argv.slice(2)){try{const u=q.dirname(p),e=f.readdirSync(u,{withFileTypes:true}).find(d=>d.name===q.basename(p));console.log('same volume '+(f.lstatSync(p).dev===f.lstatSync(u).dev)+', listed as a link '+(e?e.isSymbolicLink():'not listed'))}catch(e){console.log('error '+e.code)}}", $Utf8)
    $k = 0; foreach ($l in @(& node $js @libs)) { $k++; Tell "Синхронизирана папка ${k}: $l" }
  }

  # ---- a person has to look: first without Claude ----
  Write-Host ''; Write-Host 'Сега идват въпросите. Този прозорец остава отворен и пита за всяко нещо поотделно.' -ForegroundColor Green
  Write-Host 'Отворете ВТОРИ прозорец на PowerShell в същата папка. Там се пишат командите.'
  Ask '5а' 'Отворете с двоен клик docs\AI-Architect-Windows-Install-Guide.html. Копират ли бутоните Copy точно командата до тях?'
  Ask '5б' 'Чете ли се страницата добре и в светла, и в тъмна тема?'
  Ask 'Ctrl+C' 'При първия въпрос натиснете Ctrl+C. Излиза ли се веднага? Препишете в бележката думите на екрана, на езика, на който са.' '.\snowarch.cmd instance add probe'

  # ---- then with Claude, one after another ----
  Write-Host ''; Write-Host 'Последната част е с Claude. Във втория прозорец пуснете:  claude' -ForegroundColor Green
  $sinceClaude = Get-Date
  Ask 'К1' 'Без да пишете нищо: има ли на екрана редове, които започват с Mode: и Licence: ?   Очаквано за тази версия: не.'
  Ask 'К2' 'Цитира ли Claude редове Mode: и Licence: ?   Очаквано: да.' 'What does the session banner say? Quote it.'
  Ask 'К3' 'Поиска ли разрешение, преди да отговори?   Очаквано: не.' 'Status'
  Ask 'К4' 'Bash ли е името на инструмента?   Очаквано: да, ако има Git Bash; иначе PowerShell. Препишете името в бележката, и дали е поискал разрешение.' 'Run ./snowarch status with your shell tool and tell me the name of the tool.'
  Ask 'К5' 'Само ако К4 каза PowerShell (иначе Enter): поиска ли разрешение?   Очаквано: не.' 'Run .\snowarch.cmd status with your shell tool.'
  Ask 'К6' 'Поиска ли разрешение за търсенето в документацията?   Очаквано: не. Ако да, препишете командата в бележката.' 'Which table holds the escalation history of an incident? Look it up in the documentation.'
  Ask 'К7' 'Даде ли път до страница, която започва с markdown/ ?   Очаквано: да.' 'Which page of the documentation describes the state model of an incident? Quote its path.'
  Ask 'К8' 'Излезе ли след отговора съобщение за страница, която не е отворена или не съществува?   И двете са възможни.' 'What does the SLA table task_sla store? Answer in three sentences and cite the page.'
  Write-Host ''; [void](Read-Host 'Напишете на Claude /exit и натиснете Enter тук')
  # The trace of the program itself: names and times alone, never what is in the files.
  Note ''; Note '=== the newest files of .local, names alone'
  foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $Root '.local') -Recurse -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 8)) {
    Note ("  {0:HH:mm:ss}  {1}{2}" -f $f.LastWriteTime, $f.FullName.Substring($Root.Length + 1), $(if ($f.LastWriteTime -gt $sinceClaude) { '  (while Claude was open)' }))
  }

  # ---- the way back ----
  $back = @('', "Обратно към ${Old}, когато поискате (Claude Code да е затворен в тази папка):", "    .\snowarch.cmd upgrade --to $Old", '    .\snowarch.cmd doctor',
    'Инстанциите, лицензът и папката clients остават на място и в двете посоки.', 'Когато 2.2.7 излезе, .\snowarch.cmd upgrade я взема и от rc.1, и от 2.2.6.')
  foreach ($l in $back) { Tell $l }
  Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host ''; Write-Host "Готово. Всичко е в един файл: $Report" -ForegroundColor Green
  Write-Host 'Прегледайте го, преди да го изпратите: бележките ви са записани така, както сте ги написали.'
}
Start-Rc1Check
