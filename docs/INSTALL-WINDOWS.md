# Install the AI Architect on Windows

AI ServiceNow Architect · Windows 10 (version 1809 or later) and Windows 11 · no administrator rights needed · the steps were tested end to end on a Windows 11 computer on 12 November 2026, and again on a new laptop on 19 November 2026

This guide takes you from a Windows computer with nothing installed to a working AI Architect connected to your ServiceNow instance. Follow it from top to bottom. Plan about 30 minutes; most of it is waiting.

## What you need

- A computer with **Windows 10 (version 1809 or later) or Windows 11**, connected to the internet.
- At least **4 GB of free disk space** before you start. After Step 2 at least 1.5 GB must still be free, or the installer stops in Step 6a.
- A **paid Claude plan**: Pro, Max, Ultra, Team or Enterprise, or a Claude Console account. The free plan does not include Claude Code.
- Your **licence file**: a small file named like `LIC-2026-0000.json`, saved in your **Downloads** folder. Live mode needs a licence for live. Whoever gave you the licence knows which one you have.
- For a connection to ServiceNow (live mode): the **address of your instance** and a **user name and password** for it. On a personal developer instance (PDI) this is the `admin` user. On any other instance, the account needs a role that may read users (`itil` or `admin`).
- **No administrator rights are needed** (see Step 2). If your company blocks downloads of programs altogether, ask your IT team.

## How to use this guide

- After the word **Run** comes a grey box with exactly **one** command. Copy it, click inside the PowerShell window, paste with a **right-click** (or Ctrl+V) and press **Enter**.
- After the words **On screen** comes a grey box that shows what you will see. You do not type those.
- Wait until the line that starts with `PS` comes back before you run the next command.
- Where a command contains `LIC-2026-0000.json`, use your own licence file's name instead. Where a command contains the label `pdi`, use your own instance label (wizard question 1).
- The screens in this guide are examples. Your version numbers, file counts, times, folders and free disk space differ.

> **Never paste several commands at once.** Paste one, press Enter, wait, then the next. In our own test a pasted block of three lines arrived broken, and PowerShell asked a question nobody expected.

> **Something unexpected on the screen?** Do not press Enter. Press **Ctrl+C** to cancel. If Windows then asks `Terminate batch job (Y/N)?`, in the language of your Windows, type the letter for yes (`Y` in English) and press **Enter**. Then look it up in "If something goes wrong" at the end of this guide.

## Step 1 · Open PowerShell the normal way

PowerShell is the window where you type the commands in this guide.

1. Press **Win + R** (the Windows logo key and R together). A small *Run* box opens.
2. Type `powershell` and press **Enter**. Do not press Ctrl+Shift+Enter, and do not choose *Run as administrator*.
3. Look at the line where you type. It must start with `PS C:\Users\` followed by your user name.

On screen:

```
Windows PowerShell
...

PS C:\Users\you>
```

> **If it shows another drive, such as `PS H:\>`,** your company keeps your home folder on a network drive. Run `cd $env:USERPROFILE`, and write `$env:USERPROFILE` in place of `$HOME` in every command of this guide. Otherwise your password file would lie on that drive.

> **If it shows PS C:\WINDOWS\system32>** that is an **administrator** window. Close it and start again from 1. Files made there may not be changeable later from a normal window, and the AI Architect would run with full rights over the computer.

To be completely sure, run this check. It only reads.

Run:

```
whoami /groups | findstr Level
```

`Medium Mandatory Level` means a normal window, which is what you want. `High Mandatory Level` means an administrator window: close it. If it prints nothing, your Windows is not in English: run `whoami /groups | findstr S-1-16-` instead. `S-1-16-8192` means a normal window, `S-1-16-12288` an administrator window.

A line saying *Cannot load PSReadline module* at the top of the window is harmless.

## Step 2 · Install the programs

You need three programs (Git, Node.js and Claude Code), plus draw.io Desktop for the diagrams in your Word documents (2f). You install them once per computer. Each download command fetches one file from that program's official site. If your company blocks files in the Temp folder, write `$HOME\Downloads` in place of `$env:TEMP\snowarch-dl` in the commands of this step.

> **No administrator rights needed.** Every program goes into your own user folder (`%LOCALAPPDATA%\Programs`). Do not use `winget` for this guide: on many company computers it is broken or blocked, and its installers ask for administrator rights.

### 2a · Git for Windows

Downloads the AI Architect and keeps it up to date. First download the installer (67 MB):

Run:

```
mkdir "$env:TEMP\snowarch-dl" -Force | Out-Null; $ProgressPreference = 'SilentlyContinue'; iwr -UseBasicParsing https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1/Git-2.56.1-64-bit.exe -OutFile "$env:TEMP\snowarch-dl\git.exe"
```

Then install it for your user only. It shows nothing and takes about a minute; wait until the `PS` line comes back.

Run:

```
Start-Process "$env:TEMP\snowarch-dl\git.exe" -ArgumentList '/VERYSILENT','/NORESTART','/SUPPRESSMSGBOXES' -Wait
```

### 2b · Node.js

Runs the part of the AI Architect that talks to your ServiceNow instance. This is the zip version (41 MB), which needs no installer. Download it:

Run:

```
$ProgressPreference = 'SilentlyContinue'; iwr -UseBasicParsing https://nodejs.org/dist/v26.13.0/node-v26.13.0-win-x64.zip -OutFile "$env:TEMP\snowarch-dl\node.zip"
```

Unpack it into your user folder:

Run:

```
Expand-Archive "$env:TEMP\snowarch-dl\node.zip" "$env:LOCALAPPDATA\Programs" -Force
```

Tell Windows where Node.js is, and where npm keeps the tools it installs (your account only). It is one long line; copy all of it. It prints nothing when it works.

Run:

```
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$env:LOCALAPPDATA\Programs\node-v26.13.0-win-x64;$env:APPDATA\npm", "User")
```

### 2c · Claude Code

The AI assistant that the Architect runs in. The command shows no progress while it downloads: wait until the `PS` line comes back, and read the *Setup notes* it prints at the end.

Run:

```
irm https://claude.ai/install.ps1 | iex
```

### 2d · Tell Windows where Claude Code is

Windows looks for commands in a list of folders called **PATH**. The Claude Code installer may not add its folder to that list, and then Windows answers `'claude' is not recognized`, even in a new window. This command adds the folder for your account only. It is one long line; copy all of it. It prints nothing when it works. The installer prints this same command if it ever finds Claude Code installed but its folder not on PATH.

Run:

```
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$env:USERPROFILE\.local\bin", "User")
```

### 2e · Open a fresh window and check

Close PowerShell and open a new one exactly as in Step 1, so it sees the new programs. Then run these four commands, one at a time. The last one is `npm.cmd` and not `npm`, because PowerShell would pick `npm.ps1`, which Windows blocks by default, while `npm.cmd` needs no change to that setting.

Run:

```
claude --version
```

Run:

```
git --version
```

Run:

```
node --version
```

Run:

```
npm.cmd --version
```

On screen (the numbers on your computer may be higher):

```
2.1.322 (Claude Code)
git version 2.56.1.windows.1
v26.13.0
```

| Program | You need at least |
|---|---|
| Claude Code | 2.1.214 |
| Git | 2.34.1 |
| Node.js | v20. Step 2b installs v26.13.0, the version this guide was tested with. The AI Architect is tested with Node.js 20, 22, 24 and 26 on Windows, macOS and Linux. |
| npm | Any version. It comes with Node.js. |

If one of them answers *is not recognized*, or npm answers *cannot be loaded because running scripts is disabled*, see "If something goes wrong". Look there too if one shows a lower version than the table asks for: an older copy on this computer then comes first.

### 2f · draw.io Desktop (for the diagrams)

The AI Architect draws its diagrams in draw.io and turns them into pictures for your Word documents. Without draw.io Desktop it cannot make the pictures, and a Word document has the words `[image not found or not PNG: ...]` in their place. This is the zip version (180 MB): no installer, no administrator rights. Download it:

Run:

```
$ProgressPreference = 'SilentlyContinue'; iwr -UseBasicParsing https://github.com/jgraph/drawio-desktop/releases/download/v32.6.10/draw.io-32.6.10-windows.zip -OutFile "$env:TEMP\snowarch-dl\drawio.zip"
```

Unpack it into your user folder:

Run:

```
Expand-Archive "$env:TEMP\snowarch-dl\drawio.zip" "$env:LOCALAPPDATA\Programs\drawio" -Force
```

The AI Architect looks for draw.io in that folder by itself, so there is no PATH command to run and no window to reopen. Check that the program is in place:

Run:

```
Test-Path "$env:LOCALAPPDATA\Programs\drawio\draw.io.exe"
```

It must answer `True`. draw.io renders on your own computer; nothing about your diagrams is sent anywhere.

## Step 3 · Sign in to Claude Code

You do this once per computer.

Run:

```
claude
```

1. Claude Code opens a short first-time setup in the window. Choose any colour theme, then choose to sign in with your Claude account.
2. Your browser opens. Sign in with your Claude account and allow access.
3. Go back to PowerShell. If Claude Code asks whether you trust this folder, answer **Yes**.
4. Type `/exit` and press Enter. You are back at the `PS` line.

## Step 4 · Download the AI Architect

This puts the AI Architect in a folder named `AI-Arch` inside your own user folder: `C:\Users\<you>\AI-Arch`. If you prefer another folder, read "Why this folder" below first. Run the three commands one at a time.

Run:

```
cd $HOME
```

Run:

```
git -c advice.detachedHead=false clone --branch v2.2.6 https://github.com/farstic/snowarch.git AI-Arch
```

Run:

```
cd AI-Arch
```

On screen:

```
Cloning into 'AI-Arch'...
remote: Enumerating objects: 814, done.
...
Resolving deltas: 100% (255/255), done.
warning: refs/tags/... is not a commit!
PS C:\Users\you> cd AI-Arch
PS C:\Users\you\AI-Arch>
```

The `warning: ... is not a commit!` line is harmless. Your line should now end in `\AI-Arch>`.

> **Why this folder.** The installer keeps your ServiceNow password in a file inside this folder (`.local\instances.json`) and locks that file, and the folder `.local` around it, so that only your account and the system can read them. It does this in whatever folder you choose, and the wizard says so when it saves; if that folder had let other accounts read the file, the wizard adds a line saying who could, and that the permissions were changed just now. Your user folder is private to you anyway, so it is the one this guide uses. Choose a folder inside your user folder. In a folder made directly under `C:\` every account of this computer can change the program, and a changed program can read the password. Do not choose Desktop, Documents or any other folder that OneDrive, Teams, SharePoint or another sync tool copies: the lock does not stop such a tool from copying your password file. If you prefer another folder, use its name in these commands and in "Every day". A folder name with a space in it has not been tested.

If git says the folder *already exists*, you already have a copy: run `cd AI-Arch`. If you never used it, continue with Step 5. If you did, bring it to the newest release with `.\snowarch.cmd upgrade` (see "New releases"). Or pick another name and use it in both of the last two commands.

## Step 5 · Add your licence

Put the licence in place **before** you run the installer, so the install checks it together with everything else. Without a valid licence the installer leaves out the instance wizard (6d). All commands run in the `AI-Arch` folder.

### 5a · Make the folder for it

Run:

```
mkdir .local -Force
```

It prints a small table with the new folder `.local`. That is normal.

### 5b · Find the exact name of your licence file

Run:

```
Get-ChildItem $HOME\Downloads\LIC-*.json
```

Look at the *Name* column, for example `LIC-2026-0000.json`. If it lists nothing, or says `Cannot find path`, the licence file is not in your Downloads folder: save it there, or ask for it, then run this command again.

### 5c · Copy it into place

Use your file's name in place of `LIC-2026-0000.json`. It prints nothing when it works.

Run:

```
Copy-Item "$HOME\Downloads\LIC-2026-0000.json" .local\licence.json
```

> **The name must be exactly licence.json**, spelled with a **c**, the British way. A file called `license.json`, or one that keeps its original name, is not read.

## Step 6 · Run the installer

Run:

```
.\bootstrap.cmd
```

The installer works in four parts: it checks the computer, shows a plan, downloads what it needs, and asks seven questions about your ServiceNow instance.

### 6a · It checks your computer

On screen:

```
ok B00 root: C:\Users\you\AI-Arch
ok B00 git: 2.56.1
ok B00 claudeCode: 2.1.322 · login: ok
ok B00 disk: 830.0 GB free
ok B00 network: github.com reachable (HTTP 200)
ok B00 node: 26.13.0 · npm present
ok B00 platform: win32 x64 10.0.26200
[B00/09] preflight … ok (2 s)
```

Every line should start with `ok`. `login: ok` means that you are signed in to Claude (Step 3), and the `node` line must show a version number.

- A `FAIL` line stops the installer, and the `Remedy:` line under it says what to do. Press any key, do it, then run `.\bootstrap.cmd` again; it continues from where it stopped. If the remedy suggests `winget install ...`, install that program as in Step 2 instead.
- A `WARN` line does not stop the installer: carry on, and do what it says, if it asks for anything, when the install has finished.
- If the `node` line says `Node.js not found`, or that your Node.js is `too old`, see the box at the start of 6b.

### 6b · The plan screen: choose live mode

> **Does the screen say Plan: Mode design-only (fixed — Node.js 20+ not found)?** Then this window cannot see Node.js 20 or later, and this plan has no live mode. Do not type `1`: any answer but `q` starts the install. Type `q`, press **Enter**, then any key; nothing has been changed yet. Look for `Node.js not found` in "If something goes wrong" and do what it says.

On screen:

```
Installing the AI ServiceNow Architect into this folder only — nothing else on the machine changes.
Two choices below, then it runs on its own (a few minutes; live adds a short wizard).
Plan — Enter runs it as shown · type a number to choose that line's value · "?" explains · q quits
1  Mode   design-only    live needs a ServiceNow instance (wizard runs in this terminal); Node 26.13.0 found
2  Docs   full           full = whole corpus · skip = none (the doctor will report FAIL)
Steps  B01 workspace · B02 docs · B05 tool list · B07 Claude settings · B09 summary
>
```

- **Docs:** leave it on `full`. It downloads all of the ServiceNow documentation; with `skip` the health check fails.
- **Mode:** `live` connects your instance. If you have no instance yet, leave it on `design-only` and press **Enter**: the wizard (6d) is skipped, and `.\snowarch.cmd mode live` adds an instance later.

To switch to live mode, press these keys:

1. Type `1` and press **Enter**. The mode menu opens (see below).
2. Type `2` and press **Enter**. The plan comes back with `Mode live`, and its *Steps* line now names `B06 instance`. If it does not, the installer found no valid licence: type `q`, press **Enter**, and check Step 5.
3. Press **Enter** once more. The install starts.

On screen after `1`:

```
> 1
Mode:
[1] design-only — works from the ServiceNow docs and the specialist skills; no instance (current)
[2] live — also connects one ServiceNow instance (the wizard asks for URL and login)
```

On screen after `2`:

```
1  Mode   live           live needs a ServiceNow instance (wizard runs in this terminal); Node 26.13.0 found
2  Docs   full           full = whole corpus · skip = none (the doctor will report FAIL)
Steps  B01 workspace · B02 docs · B04 deps · B05 tool list · B06 instance · B07 Claude settings · B08 verify · B09 summary
Mode → live · Enter runs it · 1 changes it again · q quits
>
```

### 6c · It downloads the documentation (2 to 3 minutes)

On screen:

```
clients/ made, empty: it is yours, and git ignores it
release manifest: v2.2.5 fetched (473 files)
[B01/09] workspace … ok (4 s)
[docs] checkout --detach 91d41f3 … 89.9 s
... a few more [docs] lines ...
[docs] 52,604 files · 303 MB working tree
citations: checked: 588 | dead: 0
[B02/09] docs … ok (147 s)
[B03/09] mode … ok (0.0 s)
[B04/09] deps … installing (npm ci)
[B04/09] deps … ok (7 s)
[B05/09] tool list … ok (0.0 s)
```

This downloads all 52,597 pages of ServiceNow documentation that the Architect reads before it answers. The screen can sit still for a minute or two. Let it run: do not press Ctrl+C and do not close the window.

### 6d · The instance wizard: seven questions

On screen:

```
Instance wizard — seven steps (six questions and a login check).
Have ready: the instance URL and a username + password for it. Nothing is saved until the end.
```

> **Made a mistake?** Nothing is saved until the very end. Press **Ctrl+C** (if Windows asks about a batch job, answer yes) and run `.\bootstrap.cmd` again. On the plan screen press **Enter** if Mode says live; if not, choose live as in 6b. The installer skips what is done and brings you back here. Later you change things with one command each; see "Change settings later".

#### Question 1 of 7 · Label

On screen:

```
[1/7] Label — a short name you will type in commands, e.g. pdi, acme-dev
Label [pdi]
```

- **What it is:** a nickname for this instance. You will use it later in commands, for example to change the password.
- **What to type:** a short name of up to 32 lower-case letters, digits, `-` or `_`, starting with a letter, such as `pdi` or `acme-dev`. The name in brackets is a suggestion: press **Enter** to take it.

#### Question 2 of 7 · Instance URL

On screen:

```
[2/7] Instance URL
Instance URL (https://<host>, no path)
```

- **What it is:** the address you open in your browser to reach ServiceNow.
- **What to type:** only the beginning, up to and including `.service-now.com`. Leave out everything after it.
- **Example:** if your browser shows `https://<your-instance>.service-now.com/now/nav/ui/home`, type `https://<your-instance>.service-now.com`.

#### Question 3 of 7 · Environment

On screen:

```
[3/7] Environment
What is this instance?
[1] pdi — your personal developer instance (devNNNNNN.service-now.com)
[2] dev — a shared development instance
[3] test — a test / UAT instance
[4] prod — real users; the wizard saves it read-only
```

- **What it is:** what kind of instance this is. It decides which permissions the wizard proposes at question 7.
- **What to type:** the number of the matching line, then **Enter**. Choose honestly: an instance with real users is `4` (prod). The wizard saves it **read-only**: the Architect can read but cannot change anything there.

Right after this question the screen shows a line like the one below. It only reports your proxy settings; you type nothing. `unset` is normal. Behind a company proxy, see "If something goes wrong".

```
network: HTTPS_PROXY=unset · NO_PROXY=unset · NODE_EXTRA_CA_CERTS=unset
```

Then the wizard tries the address. If the screen says `reachability: FAIL`, type `1` to type the address again, or `2` to try it once more, and press **Enter**. **Enter** alone stops the wizard, and nothing is saved. A developer instance (PDI) may be asleep: sign in at developer.servicenow.com to wake it, open it in your browser, wait for its home page, then type `2`.

#### Question 4 of 7 · Authentication

On screen:

```
[4/7] Authentication
Authentication?
[1] basic — username + password (recommended for PDI; no instance-side setup) · Enter picks this
[2] oauth_ropc — OAuth password grant (legacy; needs client id + secret AND a user password;
instances can disable it)
```

- **What it is:** how the AI Architect signs in to ServiceNow.
- **What to type:** `1` (basic), or just press **Enter**. Choose `2` only if your ServiceNow administrator gave you an OAuth client ID and secret and asked you to use them.

#### Question 5 of 7 · Credentials

On screen:

```
[5/7] Credentials
Username (a ServiceNow user on this instance — admin on a PDI) admin
Password (nothing is shown while you type):
```

- **What to type:** the user name and password you use to log in to this instance in the browser. On a PDI the user name is `admin`; for any other instance, see "What you need". If you chose `2` at question 4, the wizard then also asks for the client ID and the client secret.
- **The password:** nothing appears while you type it, not even dots. That is on purpose, so check your keyboard language first. Type it, or paste it with a right-click, not with Ctrl+V, and press **Enter**.
- **Where it goes:** it stays on this computer, in your AI Architect folder. The wizard never sends it into the chat with Claude; see also "Your data and safety".

#### Question 6 of 7 · Login check

On screen:

```
[6/7] Checking the login and what this account may do (read-only, a few seconds) …
[INFO] Querying ServiceNow table: sys_user
[INFO] Querying ServiceNow table: sys_user_has_role
[INFO] Querying ServiceNow table: sys_properties
... five more lines like these
```

- **What happens:** the installer signs in and reads a few tables to learn what your account may do. It changes nothing on the instance. You type nothing, and the `[INFO]` lines are normal.
- **If the login is refused:** first log in with the same user name and password in your browser, because **repeated failed logins can lock your ServiceNow account.** Then type `1` for the password again, `2` for another user name or `3` to stop.
- **If it fails:** the message says why, and nothing has been saved. If the address is wrong, press **Ctrl+C** (if Windows asks about a batch job, answer yes) and run `.\bootstrap.cmd` again. If the user name or password has a typo, stay in the wizard: it asks again, twice at most. If they are right (you can log in with them in the browser) and it still fails, see the Basic authentication row in "If something goes wrong".
- **If the role is missing:** it says that the account cannot read `sys_user`. The password is right, but the account needs a role that may read users (`itil` or `admin`), or the instance blocks Basic authentication for it. Show the message to your ServiceNow administrator.

#### Question 7 of 7 · Permissions

On screen:

```
[7/7] Permissions
Permissions for instance "pdi" (environment pdi) — what Claude's tools may do there.
Proposed: full (everything on)
1  [x] WRITE        probe: ok
2  [x] CMDB_WRITE   probe: ok
3  [x] SCRIPTING    probe: ok
4  [x] ATF          probe: ok
5  [x] NOW_ASSIST   probe: ok
6  [x] FLUENT       probe: ServiceNow SDK not installed — recommend: off (type 6), unless your
                    projects have their own
                    npm.cmd i -g @servicenow/sdk
Enter = apply as shown · a number opens that flag · "preset <name>" switches · "?" explains
```

**What it is:** which kinds of changes the AI Architect may make on this instance. `[x]` means allowed and `[ ]` means not allowed. `probe: ok` means that your ServiceNow account can read the tables behind that permission, not that it may change them. Another text, such as `role missing`, says what is missing and recommends `off`.

| Permission | What it allows |
|---|---|
| WRITE | Create, update and delete records: incidents, catalog items, users, agile work. Also installs applications and plugins. Without it, no record is changed directly, but ATF still runs tests and NOW_ASSIST still starts agents when they are on: for a read-only instance, use the `read-only` preset. |
| CMDB_WRITE | Also write configuration items and their relationships in the CMDB: create, change, import, merge, retire or delete them. Needs WRITE. |
| SCRIPTING | Write Script Includes, Business Rules, Client Scripts, ACLs, UI Actions, Service Portal widgets and scheduled imports, and change update sets. Reading them is always allowed. Needs WRITE. With it off, Claude stops before a new flow or a new field, because it needs SCRIPTING for the update set. That is a rule and not a lock: WRITE alone is enough for both, and for a system property. |
| ATF | Create and run Automated Test Framework tests. Creating or changing them also needs WRITE. Reading tests and results is always allowed. |
| NOW_ASSIST | The Now Assist (generative AI) tools. Needs a Now Assist licence on the instance. |
| FLUENT | The ServiceNow SDK (Fluent) tools: create and build Fluent projects. Needs WRITE and the ServiceNow SDK, in the project that is built or installed for your user (see "Optional tools"). If you do not use it, switch it off. |

**To accept the list as it is,** press **Enter**.

**To change one permission,** for example to switch FLUENT off:

1. Type its number, `6`, and press **Enter**.
2. The screen shows `FLUENT:  [1] on (current)  [2] off — recommended: ServiceNow SDK not installed`. Type `2` and press **Enter**.
3. The list comes back with `[ ] FLUENT`. Change others the same way, then press **Enter** to apply.

**To choose a ready-made set,** type `preset`, a space and its name, and press **Enter**. Press **Enter** again to apply the list:

| Preset | What is on | When |
|---|---|---|
| full | Everything | Proposed for pdi, dev and test instances. |
| pdi-developer | Everything except NOW_ASSIST and FLUENT | Building on a PDI, dev or test instance without the AI and SDK tools. |
| read-only | Nothing | Reviewing and designing against a real instance. The only choice for a prod instance. |
| custom | What you set by hand | Shown automatically after you change single permissions. |

> **The AI Architect always asks before it changes anything.** Even with every permission on, before each change on your instance it asks you a question of this form and waits for your answer: `About to <action> on instance "pdi" — write approved?` After your `write approved`, Claude shows its own permission question for that change: approve that one too. Permissions only say what it *may* ask for. Changing them here is not an approval.

On screen when it is saved:

```
Applying: preset custom — WRITE=on CMDB_WRITE=on SCRIPTING=on ATF=on NOW_ASSIST=on FLUENT=off
Saved instance "pdi" (pdi · basic · preset custom · default).
Probes: auth: ok · write: ok · cmdb_write: ok · scripting: ok · atf: ok · now_assist: ok
FLUENT: off.
Release: Australia (glide-australia-02-11-2026)
Saved to .local\instances.json in this folder — readable only by you.
[B06/09] instance … ok (92 s)
```

The `Release:` line names the ServiceNow release of your instance. `not read` there is no fault: the account may not read it.

### 6e · The end of the install

On screen:

```
[B07/09] Claude settings … ok (0.3 s)
[B08/09] verify … ok (12 s)
[B09/09] summary … ok (4 s)
Health check (quick): 16 ok · 1 warn (E-31 the licence) · 0 fail · 26 more run with .\snowarch.cmd doctor
Mode: live — instance=pdi (pdi) preset=custom
Next: run `claude` in this folder: C:\Users\you\AI-Arch
You will see one workspace-trust dialog — answer Yes.
... a short list of commands for changing settings later ...
Press any key to continue . . .
```

- **Health check:** `0 fail` is what matters. A `warn` or a `fail` names the check it comes from. `E-31 the licence` warns in the last days before the licence ends. With a licence that runs for longer, this line shows no warning.
- **Mode:** says live, with your instance label; in design-only mode it says `design-only`.

Press any key. You are back at the `PS` line.

## Step 7 · Check your licence

Run:

```
.\snowarch.cmd licence check
```

On screen (example):

```
Licence: ok · LIC-2026-0000 · until 2026-12-31
  valid until:  2026-12-31 (UTC, 43 days)
  revocation list: none held
  nothing is refused while the licence is in force
```

What counts is the first line. `revocation list: none held` is no fault.

| First word | Meaning | What to do |
|---|---|---|
| ok | Everything works. | Nothing. |
| ok · … · design-only | Your licence covers design-only mode. | Live mode needs a live licence: ask for one, or switch with `.\snowarch.cmd mode design`. |
| expiring | The last days before the end date. Everything still works. | Ask for a renewal; see "Licence renewal". |
| expired | The end date has passed. The AI Architect makes no more documents or designs, and ServiceNow tools stop working. | Ask for a renewal. |
| missing | There is no .local\licence.json. | Repeat Step 5, then do as below. |
| invalid | The file is damaged or is not a licence. | Ask for a new copy of the file. |
| revoked | The licence was withdrawn. | Contact whoever gave it to you. |

If there was no valid licence when you ran the installer, it left out the instance wizard (6d). Once the licence is in place, run `.\bootstrap.cmd` again, with live mode as in 6b.

A licence works through its end date, counted in UTC time.

## Step 8 · Start the AI Architect

Always start it from inside your `AI-Arch` folder.

Run:

```
claude
```

1. Claude asks whether you trust this folder. Answer **Yes**. It asks only the first time. Then you see lines that begin with `Mode:`, `Licence:` and `Docs on disk:`: the AI Architect is loaded.
2. Type `/mcp` and press Enter. Under *Project MCPs* you should see `servicenow` with a tick (in design-only mode it is not listed). If it shows only `5 tools`, or is missing in live mode, see "If something goes wrong". Other lines come from your own Claude account and do not matter here. Press **Esc**.
3. Type `/snowarch status` and press Enter. The first line should start with `Mode: live` and name your instance label and your permissions.
4. Ask a first question that only reads, for example *How many open incidents are there?* The AI Architect reads the answer from your instance and tells you what it read. (In design-only mode: *How do assignment rules work for incidents?*)

On screen after `/mcp`:

```
Project MCPs (C:\Users\you\AI-Arch\.mcp.json)
√   servicenow                  400 tools
```

On screen after `/snowarch status`:

```
Mode: live — pdi (pdi) · preset custom · WRITE=on CMDB_WRITE=on SCRIPTING=on ATF=on NOW_ASSIST=on FLUENT=off · 400 tools (contract)
Licence: ok · LIC-2026-0000 · until 2026-12-31
Integrity: verified · v2.2.5 · 473 files
Engine: snowarch 2.2.5 · tag v2.2.5 · contract <12 characters>
Docs: vendor/ServiceNowDocs @ 91d41f3df03e (australia) · full
```

> **You are done.** The AI Architect is ready to use. The User Guide in your folder, `docs\USER-GUIDE.md`, shows how to work with it, with examples for analysts, architects and developers. Every command and setting is in `docs\AI-Architect-User-Guide.html`, which you open in your browser.

---

## Optional tools

The AI Architect works without them. Microsoft Word, which your company has usually installed, opens the Word documents that the Architect writes.

### ServiceNow SDK

Builds and deploys Fluent projects. Type `npm.cmd` and `now-sdk.cmd` with the `.cmd`, for the reason given in 2e.

Run:

```
npm.cmd install -g @servicenow/sdk
```

Run:

```
now-sdk.cmd --version
```

Then switch the FLUENT permission on, in your `AI-Arch` folder, and restart Claude.

Run:

```
.\snowarch.cmd instance set-flags pdi FLUENT=on
```

The AI Architect can then create and build Fluent projects. To deploy one, run `now-sdk.cmd` yourself in PowerShell.

npm may suggest a newer npm at the end; you can ignore it.

## Every day

1. Open PowerShell: **Win + R**, type `powershell`, press **Enter**.
2. Go to your folder (see below).
3. Start the AI Architect (see below).

Behind a company proxy, set the proxy again first, in this window. The same holds for the command under "Reloading PATH in the current window", if you needed it (see "If something goes wrong" for both).

Run:

```
cd $HOME\AI-Arch
```

Run:

```
claude
```

Start `claude` only from this folder. Started anywhere else, the AI Architect is not loaded: the lines that begin with `Mode:` and `Licence:` do not come, and `/mcp` shows no servicenow line.

## Change settings later

You never need to reinstall to change a setting. Run these in PowerShell inside your `AI-Arch` folder, outside Claude. Afterwards, restart Claude: type `/exit`, then `claude`. Replace `pdi` with your own instance label.

**Change the password.** First try the new password in your browser. The command asks for the user name first: press **Enter** to keep the one in brackets, and do not type the password there, because that line is shown on the screen. Then type the new password (nothing is shown) and press **Enter**. Run:

```
.\snowarch.cmd instance set-credentials pdi
```

It is saved only if the instance accepts it. If not, the line ends in `Attempt 2 of 3.` and waits. Type no password there either: press **Enter** to be asked again, or type `n` and press **Enter** to keep the old one.

**Switch to a ready-made permission set.** The last word is the set: `full`, `pdi-developer` or `read-only`. Run:

```
.\snowarch.cmd instance set-preset pdi pdi-developer
```

It shows the permission list of question 7 with that set. Press **Enter** to apply it; `q` leaves everything as it was.

**Switch single permissions on or off.** Write each permission as NAME=on or NAME=off. This example allows record changes, but none in the CMDB. Run:

```
.\snowarch.cmd instance set-flags pdi WRITE=on CMDB_WRITE=off
```

**Test the connection.** Run:

```
.\snowarch.cmd instance test pdi
```

**See your instances.** Run:

```
.\snowarch.cmd instance list
```

**Fix a wrong address.** Remove the instance, then add it again as described under "Add another instance". Run:

```
.\snowarch.cmd instance remove pdi
```

It asks first: type `y` and press **Enter** to remove the instance with its password. Any other answer removes nothing.

**Add another instance.** Type `/snowarch setup-instance` in Claude. It asks a few questions in the chat and gives you one command.

Leave Claude open, and open a second PowerShell window as in Step 1. There, run `cd $HOME\AI-Arch`, then the command. It asks for the user name first, then for the password, which never passes through the chat. Then check the permissions as at question 7 and press **Enter**.

If it asks `Make "..." the default instance for this checkout? [Y/n]`, press **Enter** to start new sessions on the new instance, or type `n` to keep the old one. When PowerShell says *Saved instance*, go back to Claude and type `/snowarch setup-instance --resume`. This session stays on the instance it had: to work on the new one, ask for it, for example *Switch to instance acme-dev*. After every restart Claude is on the default instance again: read the instance label in its question before you approve a change.

**Work without the instance for a while.** Design-only mode keeps your saved instance but stops using it. Run:

```
.\snowarch.cmd mode design
```

Back to live mode. Run:

```
.\snowarch.cmd mode live
```

**Run the full health check.** It also signs in to your instance with the saved password: after a refused login, see "Asking for help" first. Run:

```
.\snowarch.cmd doctor
```

## Licence renewal

When `licence check` says `expiring` or `expired`, ask whoever gave you the licence for a renewal. Save the new file in Downloads. In PowerShell, go to your folder with `cd $HOME\AI-Arch`, then copy the new file over the old one, using the new file's name. It prints nothing when it works. Run:

```
Copy-Item "$HOME\Downloads\LIC-2026-0000.json" .local\licence.json
```

Then run `.\snowarch.cmd licence check`: it should say `ok` with the new end date. If not, check the file's name and copy again. If the installer left out the instance wizard (Step 7), run `.\bootstrap.cmd` again now.

Then restart Claude (`/exit`, then `claude`): it reads the licence when it starts.

> **After the end date** these commands still work, so you can see what is wrong and fix it: `licence`, `doctor`, `status`, `version`, `upgrade`, `bootstrap` and `mode design`.

## New releases

Check whether a newer release is out. This changes nothing. Run:

```
.\snowarch.cmd upgrade --check
```

Move to the newest release. Run:

```
.\snowarch.cmd upgrade
```

It shows a plan first and asks `Proceed? [Y/n]`. Press **Enter** to accept it, or type `n` to change nothing. When the upgrade is done and all is well, its last line begins with `Mode:`. If you already have the newest release, it may run the installer once more (`already at ..., with steps still to run`): that is harmless. Your instances and passwords are not touched. Restart Claude afterwards.

Node.js and draw.io do not update themselves. To update one, follow 2b or 2f again in the new copy of this guide (`docs\INSTALL-WINDOWS.md`). For Node.js, then close Claude and delete the folder of the old version from `%LOCALAPPDATA%\Programs`, because Windows uses the first one it finds.

## If something goes wrong

| What you see | What to do |
|---|---|
| 'claude' is not recognized | Run the PATH command in Step 2d, close PowerShell and open a new one. |
| 'git', 'node', 'npm.cmd' or 'now-sdk.cmd' is not recognized | Open a new PowerShell window: programs installed in Step 2 are seen only by new windows. If it persists, repeat that program's part of Step 2, including its PATH command. |
| .\bootstrap.cmd or .\snowarch.cmd is not recognized | This window is not in your AI-Arch folder. Run `cd $HOME\AI-Arch`, then the command again. |
| node --version still shows an old version (v18, for example) after Step 2b, or the installer says Node.js not found or too old although you have done 2b | This window was opened before Step 2, or another Node.js is installed for all users of this computer, and Windows looks there first. If the installer is waiting at its plan, type `q` and press Enter first. Then run the command under "Reloading PATH in the current window" in "If something goes wrong": it puts your own folders first. Check with `node --version`, and run the command that failed again. If every new window shows the old version, run that command in each of them, before `.\bootstrap.cmd` and before `claude`, until your IT team updates or removes the old one. The same cures an old Git (`git --version`). |
| npm.ps1 cannot be loaded because running scripts is disabled on this system | Windows blocks PowerShell scripts by default, and PowerShell took the script `npm.ps1` for `npm`. Type `npm.cmd` in place of `npm` (for example `npm.cmd --version`), and `now-sdk.cmd` in place of `now-sdk`: no setting needs to change. If you want `npm` itself to run, type `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` and open a new window. If your company sets the policy with Group Policy, that command has no effect, and `npm.cmd` is the way. |
| bootstrap.ps1 cannot be loaded because running scripts is disabled on this system, or because it is not digitally signed | Your company sets the script policy with Group Policy. With Node.js 20 or later the installer does not need PowerShell scripts: do Step 2b, open a new window, check that `node --version` answers v20 or later, and run `.\bootstrap.cmd` again. Without Node.js, open Git Bash in your folder and run `./bootstrap.sh`: it installs Design-only. |
| A password prompt for an administrator, or The operation was canceled by the user | You started a normal installer, and it needs administrator rights. Use the silent command in 2a for Git and the zip in 2b for Node.js; neither needs administrator rights. |
| winget answers 0x8a15000f : Data required by the source is missing | winget's package list is broken, and only an administrator can repair it. This guide does not use winget: follow Step 2. |
| ERROR: draw.io Desktop not found | draw.io is not in `%LOCALAPPDATA%\Programs\drawio`. Repeat 2f and check that the last command answers `True`. |
| 'irm' is not recognized | You are in Command Prompt, not PowerShell. Open PowerShell as in Step 1. |
| The line starts with PS C:\WINDOWS\system32> | An administrator window. Close it and open PowerShell as in Step 1. |
| An unexpected question such as Path[0]: | Press Ctrl+C, never Enter. Then paste one command at a time. |
| After Ctrl+C: Terminate batch job (Y/N)? (Windows asks it in its own language) | The installer and the settings commands are started by a .cmd file, and Windows asks whether to end it. Type `Y`, or the letter that the question shows for yes, and press Enter. When the PS line is back, go on. |
| Cannot load PSReadline module | Harmless. Continue. |
| warning: refs/tags/... is not a commit! | Harmless. Continue. |
| A line in the installer's check (Step 6a) is not ok | A FAIL line stops the installer, and the `Remedy:` line under it says what to do: do it, then run `.\bootstrap.cmd` again. A WARN line does not stop the installer: carry on. Step 6a has the details. |
| `upgrade: … files are in folders … manages but not in its signed file list`, and the names are folders of the AI Architect itself, such as .claude/skills | Your folder is inside OneDrive or another sync tool, and your older release takes its own folders for extra files. Do not move them: the AI Architect needs them. Install again in a folder outside OneDrive (Step 4, then 5a). Before Step 6, move these, and nothing else, from the old folder to the same places in the new one: the folder `clients` (your work), `.claude\settings.local.json` (your Claude settings) and, out of `.local`, `licence.json`, `instances.json` (your instances and their passwords) and the files that begin with `audit.jsonl` (the record of changes). |
| github.com or registry.npmjs.org cannot be reached, the installer says `cannot reach proxy` or `no route to github.com`, or you are behind a company proxy | Ask your IT team whether both addresses are open, and for the proxy address if there is one: your browser finds a proxy by itself, Git and Node.js do not. Set it with the command in "If something goes wrong", then run the command that failed again. If the screen says `cannot reach proxy`, check the address. If the proxy asks for a user name and password, write them into the address, as in `http://name:password@proxy.example.com:8080`; in them, write %40 for @, %3A for :, %2F for /, %23 for #, %3F for ?, %25 for %, %24 for $ and %5C for a backslash. A proxy that takes only a Windows sign-in (NTLM, Kerberos) is not supported: ask your IT team for an exception for both addresses and for your instance. |
| SSL certificate problem, unable to get local issuer certificate, TLS interception detected or TLS_CA_UNTRUSTED | Usually your company inspects internet traffic, and Git or Node.js does not trust the company's certificate yet, although Windows does. Let both trust what Windows trusts. For Git, run git config --global http.sslBackend schannel. For the AI Architect, run [Environment]::SetEnvironmentVariable("NODE_USE_SYSTEM_CA", "1", "User"), then close PowerShell and open a new window; Node.js 22.19, 24.6 and every later version know this setting. Then run the command that failed again. If Git now says that it could not check whether the certificate was revoked, ask your IT team whether you may run git config --global http.schannelCheckRevoke false. If nothing of this helps, ask your IT team for the company's root certificate as a PEM file, and show them the message; the file docs/TROUBLESHOOTING.md in the AI-Arch folder (TLS_CA_UNTRUSTED) shows where the certificate goes. Never switch certificate checks off. |
| FAIL B02 or FAIL B06 while the installer runs | Do what the `Remedy:` line under it says, then run `.\bootstrap.cmd` again: it continues from where it stopped. If B02 fails each time after a download that was cut off, first delete the folder `ServiceNowDocs` in `AI-Arch\vendor` with File Explorer. After you stopped the wizard yourself, FAIL B06 is normal: nothing is broken. |
| The login check (question 6) fails | Check the address, the user name and the password in your browser before you try again: repeated failed logins can lock your ServiceNow account. Question 6 says what to type. If you were adding another instance, run the command that Claude gave you again, not the installer. |
| The login check (question 6) says `AUTHENTICATION_FAILED — The instance rejected the credentials — wrong, expired, or the account is locked`, or `.\snowarch.cmd instance test pdi` says `auth: auth failed`, although you can log in to the instance in the browser with the same user name and password (Basic authentication restriction) | Do not retype the password; it is right. The instance blocks Basic authentication for API calls unless the account is allowed (ServiceNow's Basic authentication restriction). Ask the instance's administrator to allow your account: **All › Basic Auth Restriction › Properties**, table **Identified Users**, decision **Maintain current login — Basic Auth API and UI login allowed**. This gives your account the role `snc_basic_auth_api_access`; the administrator needs the `security_admin` role to change it. Do not ask for **Convert to web service access only account**: it blocks your own login in the browser. Then, in the wizard, press Ctrl+C and start it again with the command that you used: `.\bootstrap.cmd` during the installation, the `instance add` command for a further instance. If it was `instance test` that failed, run it again. The other way: the administrator gives you an OAuth client ID and secret, and you choose `2` at question 4. |
| After the password is saved, the wizard says Its permissions could not be restricted | Your password is saved, but Windows would not let the installer lock the file, so other accounts on this computer might be able to read it. Run .\snowarch.cmd doctor --fix. It shows what it will change and changes it when you press Enter. If it cannot lock the file either, send the output of .\snowarch.cmd doctor (see "Asking for help"). |
| WARN STORE_IN_CLOUD_SYNC_FOLDER, or: this checkout is inside a cloud-synced folder | A sync tool such as OneDrive would copy your password file. Stop the wizard: if it asks whether to go on in this folder, press Enter; if it does not ask, press Ctrl+C. Nothing is saved then. Do Steps 4 to 6 again, in your user folder. If you see this only at the end of the install, your password is already saved in the old folder: when the new folder works, copy your `clients` folder into it, delete the old folder and empty the Recycle Bin. |
| `FAIL B08: timed out after 15 s`, with `Remedy: none recorded` under it | The instance answered too slowly, most often a developer instance (PDI) that was asleep, or a slow network or VPN. Open the instance in a browser, sign in and wait for its home page. Then run `.\bootstrap.cmd` again: it continues at B08, and nothing is installed again. If B08 fails again, send the newest file in `.local\logs\` with your message (see "Asking for help"). |
| `WARN B08: "pdi" did not answer in time. The installation is complete.` | Nothing has to be installed again. A developer instance (PDI) that was asleep wakes when you sign in at developer.servicenow.com and needs a minute or two: open it in a browser, sign in and wait for its home page. Then run `.\snowarch.cmd instance test pdi` with your label, the name in the message, in place of `pdi`. When it says `auth: ok`, the instance answers. When the message also says "or the proxy did not connect", check the address of your company's proxy as well. |
| `FAIL B08: the server did not finish starting within 165 s on this computer.` | The computer was too busy. Close other programs, then run `.\bootstrap.cmd` again: it continues at B08, and nothing is installed again. If B08 fails again, send the newest file in `.local\logs\` with your message (see "Asking for help"). |
| /mcp shows no servicenow line | Claude was started outside your folder, or the folder is in design-only mode. Type /exit, run `cd $HOME\AI-Arch`, then `.\snowarch.cmd status`. If its first line says design-only and you want the instance, run `.\snowarch.cmd mode live`. Then start `claude` in that folder. |
| /mcp shows servicenow with only 5 tools | No instance is loaded. Type /exit and check your licence first (Step 7). Then run `.\snowarch.cmd instance list`: it says why an instance is not loaded, and what to do when the file with your instances cannot be read. If it says `No ServiceNow instance is configured`, run `.\bootstrap.cmd` again with live mode as in 6b. If the wizard does not come, follow "Add another instance". |
| The licence says expired or missing | If it says expired, see "Licence renewal". If it says missing, repeat Step 5. If the installer left out the instance wizard, run `.\bootstrap.cmd` again afterwards (Step 7). |

Setting a company proxy for the current window (replace the address with the one from your IT team). Run:

```
$env:HTTPS_PROXY = "http://proxy.example.com:8080"
```

Write `http://` in front of the address, also when Windows shows it without. This lasts only as long as this window: in every new PowerShell window, set it again before you run the commands of this guide, the installer and `claude` included. If the address has no user name and password in it, `[Environment]::SetEnvironmentVariable("HTTPS_PROXY", "http://proxy.example.com:8080", "User")` keeps it for every new window; it then holds for every other program too, also outside the company network. Never keep an address with a password in it this way: Windows stores it as readable text.

Reloading PATH in the current window instead of opening a new one. It puts your own programs first and holds for this window only:

Run:

```
$env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")
```

### Asking for help

Run these two commands in your folder and copy their full output into your message. (Before Step 4 there is no folder yet: copy what the last command printed.) Neither shows your password or your instance address. The second can name a client, in an instance label or a folder path: read it before you send it, or send the output of `.\snowarch.cmd doctor --json` instead: it leaves out the labels and your other project folders, but it still shows the path of this folder. After a refused login, add `--no-network` to the second command: without it, the health check signs in with the saved password, and that is one more failed login.

Run:

```
.\snowarch.cmd version
```

Run:

```
.\snowarch.cmd doctor
```

## Uninstall

1. Copy your `clients` folder, and anything else you want to keep, out of `AI-Arch`: it holds the stories, designs and documents you made, and this is their only copy.
2. In your folder, switch the AI Architect off. This is always safe (command below).
3. Close Claude and PowerShell, and delete the folder `C:\Users\<you>\AI-Arch` in File Explorer. If the folder `%APPDATA%\snowarch` exists, it holds passwords too: delete it as well, unless another AI Architect folder on this computer uses it.
4. Empty the Recycle Bin. Until you do, your saved passwords are still on this computer.

Run:

```
.\snowarch.cmd mode design
```

## Your data and safety

- Your ServiceNow password is stored only in `.local\instances.json` inside your AI Architect folder. Never send that file, and never ask Claude to open, show or correct it: what Claude opens becomes part of the chat. Change it with the commands of "Change settings later"; if a message tells you to correct the file, do that yourself, in an editor.
- The installer locks that file, and the folder `.local` around it, so that only your account and the system can read them (the computer's administrators can always take a file over). `.\snowarch.cmd doctor` checks it (check SV-02) and names anyone else who could read the file; `.\snowarch.cmd doctor --fix` repairs it after showing what it will change. Choose a folder inside your user folder. In a folder made directly under `C:\` every account of this computer can change the program, and a changed program can read the password.
- The AI Architect asks *write approved?* before every change on your instance, and a prod instance is saved read-only.
- Your licence file is issued to you. Do not share it.

## What has not been tested

This guide was written from one end-to-end install (12 November 2026) and confirmed by a second, on a new laptop on 19 November 2026, that followed every step as written. Five things in it rest on something other than a run:

- **Windows 10.** The test machine ran Windows 11. Windows 10 (version 1809 or later) has the same PowerShell 5.1 and takes the same commands.
- **Claude Code's first-run screens on Windows** (Step 3). They are described in general terms because they change with Claude Code's releases.
- **A folder name with a space in it, a folder on a network drive, and a folder that OneDrive or another sync tool manages** (Step 4).
- **What the screens say after the licence has ended** (Step 7). The table is the product's own list of states, not a transcript of each one.
- **`npm.cmd` and `now-sdk.cmd`** (step 2e, Optional tools). The two installs typed `npm` and `now-sdk`, which ran on those computers. A reader whose PowerShell blocked scripts reported the failure, and the `.cmd` names are the ones that need no change to that setting.

The advice in "If something goes wrong" for company networks, for company policies and for a download that was cut off has not been tried either.

If you meet a difference, `.\snowarch.cmd version` and `.\snowarch.cmd doctor` (see "Asking for help") are what to send.

---

Tested end to end on 12 November 2026 on a company laptop: Windows 11 Enterprise (build 26200), a standard user without administrator rights. Git 2.56.1 (per user), Node.js 26.13.0 and npm 11.20.0 (zip), Claude Code 2.1.322, ServiceNow SDK 4.14.0, PowerShell 7.7.0 (zip; present on the test machine, not needed by this guide), draw.io 32.6.10 (zip), Word 16.0.20527; the AI Architect release of that day, in live mode, on a ServiceNow instance. A second end-to-end install, on a new laptop on 19 November 2026, followed every step as written, with no errors.
