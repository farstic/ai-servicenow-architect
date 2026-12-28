# AI ServiceNow Architect

**v2.2.8-dev** · BUSL-1.1 · Claude Code ≥ 2.1.214

![version](https://img.shields.io/badge/version-2.2.8--dev-blue)

A virtual ServiceNow consulting team that runs inside Claude Code. You describe what you need; a Chief
Architect routes the request to the right specialist, reviews what comes back, and hands you the
artefact — a design, a set of stories, a Script Include, a test suite. It runs **design-only** — no
instance, no credentials — or **live**, connected through the bundled MCP server, where every write
is gated on your explicit approval and captured into an update set. Baseline-first throughout: a
custom table or scoped application needs your approval, never the model's own.

## Install

**On Windows, if you are not an administrator or if you want every step explained,** follow [Install on Windows](docs/INSTALL-WINDOWS.md) instead of this page. It installs Git, Node.js, Claude Code and draw.io for your user only, one command at a time, and explains the plan screen, the seven wizard questions and how to change an answer later.

**On a Mac with Apple silicon, if you want every step explained,** follow [Install on macOS](docs/INSTALL-MACOS.md) in the same way. It installs LibreOffice as well, and only Apple's Command Line Tools may ask for a password.

Otherwise there are two ways in. **Path A** starts in a terminal and is shorter; **Path B** starts inside Claude Code,
for people who would rather ask than type. Both end in the same place: a folder with
the product in it, called the *checkout* here, which runs design-only: no connection to ServiceNow, no password. Live mode connects it to your instance, and is one command away.

Coming from `claude-servicenow-live` / `snow-mcp`? Follow [MIGRATION.md](docs/MIGRATION.md).

### Prerequisites

The installer, called the *bootstrap*, checks the programs and never installs them. [What to do if](#what-to-do-if) says how you get each one.

| For | Requirement | Why |
|---|---|---|
| Everything | A **licence file** from the author | without it the product does not work ([The licence](#the-licence)). To ask for one, use the contact in [NOTICE](NOTICE) |
| Everything | Claude **Sonnet** or a more capable model | the specialists are tested on Sonnet; smaller models are not supported |
| Everything | Claude Code ≥ **2.1.214**, signed in with a paid Claude plan or a Claude Console account | older versions can lose the list of ServiceNow tools when it is refreshed |
| Everything | git ≥ **2.34.1** | the oldest git the install was tried with |
| Live mode, and every `./snowarch` command | Node.js ≥ **20** (22 LTS recommended; 20, 22, 24 and 26 tested on Linux, macOS and Windows) with npm on PATH | without it you get design-only, [with some parts missing](#design-only-without-node) |
| Windows | PowerShell 5.1 (built in) and **Git for Windows** | the launchers need no Git Bash, but inside Claude Code `/snowarch status` and `/snowarch setup-instance` run through it |

### Path A — terminal first

**Choose the folder first.** Run the commands in your home folder, where a new terminal opens (`cd ~` takes you there). They make the folder `snowarch`, and live mode keeps your ServiceNow password in a file inside it. So do not run them in Desktop or Documents, which a Mac can keep in iCloud Drive and Windows in OneDrive, or in another synced or shared folder. On Windows do not run them directly under `C:\` either, where other accounts of the computer can change the program.

```sh
git -c advice.detachedHead=false clone --branch v2.2.6 https://github.com/farstic/snowarch.git && cd snowarch && ./bootstrap.sh
```

**Keep the `--branch` part: it names the release.** Without it git takes the repository's default branch instead. Without `-c advice.detachedHead=false` it prints fourteen lines about "detached HEAD", which mean nothing is wrong. For another version, put its tag in the same place. To move a checkout you already have, use `./snowarch upgrade` ([Upgrading](#upgrading)).

On Windows, run these three lines instead, one at a time (in place of the third you can double-click `bootstrap.cmd` in the folder `snowarch`):

```bat
git -c advice.detachedHead=false clone --branch v2.2.6 https://github.com/farstic/snowarch.git
cd snowarch
.\bootstrap.cmd
```

On Windows, type `.\bootstrap.cmd` for `./bootstrap.sh` and `.\snowarch.cmd` for `./snowarch` everywhere on this page. Git for Windows 2.54 and 2.55 may also print `warning: refs/tags/<tag> <sha> is not a commit!`: it is harmless ([Troubleshooting](docs/TROUBLESHOOTING.md#two-things-that-are-true-of-several-codes-at-once)).

When the bootstrap has ended, put [the licence](#the-licence) in place. Then run `claude` in the folder `snowarch` itself, [not above it and not inside one of its folders](#start-claude-at-the-checkout-root): the bootstrap's Next line prints its full path, such as `C:\Users\you\snowarch`. How you work with the product is in `docs/AI-Architect-User-Guide.html`: open it from that folder in your browser.

### What you will see

The bootstrap checks your computer, shows its plan and waits: press Enter to run it as shown. Then every step ends with one line, and some print a few more before it.

Five preflight checks print a line each: git, Claude Code, disk, network, Node. With Node.js the checkout root and the platform print one too, so a Node install prints seven and a Node-free one prints five. *(The root is checked on both.)* After them a real design-only run looks like this; your tag, counts and times differ:

```
[B00/09] preflight … ok (0.7 s)
Installing the AI ServiceNow Architect into this folder only — nothing else on the machine changes.
Two choices below, then it runs on its own (a few minutes; live adds a short wizard).
Plan — Enter runs it as shown · type a number to choose that line's value · "?" explains · q quits
  1  Mode   design-only          live needs a ServiceNow instance (wizard runs in this terminal); Node 24.16.0 found
  2  Docs   full                 full = whole corpus · skip = none (the doctor will report FAIL)
  Steps  B01 workspace · B02 docs · B05 tool list · B07 Claude settings · B09 summary
release manifest: v2.1.0-rc.1 fetched (372 files)
[B01/09] workspace … ok (2 s)
[docs] 29.8 s · pin 91d41f3 · full · complete
[docs] 52,604 files · 304 MB working tree
citations: checked: 609 | dead: 0
[B02/09] docs … ok (40 s)
[B03/09] mode … ok (0.0 s)
[B04/09] deps … skipped (design-only)
[B05/09] tool list … ok (0.0 s)
[B06/09] instance … skipped (design-only)
[B07/09] Claude settings … ok (0.0 s)
[B08/09] verify … skipped (design-only)
[B09/09] summary … ok (0.0 s)
```

With Node.js the run then ends with `Health check (quick): … 0 fail …` and the lines of the block below from `Mode:` on. If it says `1 fail (E-31 the licence)`, with a line `E-31 FAIL …` under it, the install is complete and only the licence is missing (next section). Without Node.js the run ends with exactly this block:

<!-- generated:closing-block -->
```
DOCTOR: unavailable until Node 20+ is installed (design-only is complete)
Mode: design-only
Next: run `claude` in this folder: /Users/you/snowarch
      You will see one workspace-trust dialog — answer Yes.
      (If you are already inside Claude Code in this folder: exit it and start `claude` again.)
      Add a live instance later: run ./snowarch mode live, or /snowarch setup-instance inside Claude.
```
<!-- /generated:closing-block -->

`--yes` skips the plan screen. You can stop the run with Ctrl-C: run `./bootstrap.sh` again and it goes on from the step where it stopped (without Node.js, from the top). After Ctrl-C it can say `FAIL` and ask for a report: there is nothing to report. For `FAIL B02`, now or at the next run, see [What to do if](#what-to-do-if).

### The licence

The product reads the licence only from `.local/licence.json` in the checkout: a copy under its own name is not read. With the file in Downloads, run this in the checkout folder, with your file's name in place of `LIC-2026-0000.json`. On macOS or Linux:

```sh
mkdir -p .local && cp ~/Downloads/LIC-2026-0000.json .local/licence.json
```

In Windows PowerShell:

```powershell
New-Item -ItemType Directory -Force .local | Out-Null; Copy-Item "$HOME\Downloads\LIC-2026-0000.json" .local\licence.json
```

If Claude Code is already running in this folder, restart it. `./snowarch licence check` shows the licence's state, and names a licence it finds in `.local/` under another name, with the command that renames it. Without a licence in force no tool runs, and no command but `licence`, `doctor`, `status`, `version`, `upgrade`, `bootstrap` and `mode design`.

**Live mode needs the licence first, and one for live:** a licence for design-only does not open it. Without a licence a live install leaves out the instance wizard (B06) and the verify step (B08), and its last lines say so. Copy the licence then, and run `./bootstrap.sh` again.

### The dialogs

<!-- generated:dialogs -->
Starting `claude` in the checkout shows **one dialog**: workspace trust. Answer Yes.

That is what Claude Code 2.1.258 shows. An older one (2.1.214 is the oldest that the installer accepts) may also say `New MCP server found in this project: servicenow`. For live mode choose **Use this MCP server**: Enter alone leaves it switched off.
<!-- /generated:dialogs -->

### Path B — Claude first

Start in your home folder, for the reason Path A gives. Run one line at a time:

```sh
mkdir my-engagement
cd my-engagement
claude
```

Accept the workspace-trust dialog, then paste exactly this:

> Install the AI ServiceNow Architect from https://github.com/farstic/snowarch into
> this folder, from release tag v2.2.6.

Claude asks your permission for two commands — `git -c advice.detachedHead=false clone --branch v2.2.6 https://github.com/farstic/snowarch.git .` and
`./bootstrap.sh --mode design --yes --skip-claude-check` (`.\bootstrap.cmd` with the same options in PowerShell). Answer with the plain Yes: the answer that also remembers the command makes a file in this folder, and `git clone` needs it empty. If Claude proposes anything else, such as cloning into a *subfolder*, answer No and give it these two commands.

`git clone` refuses a folder that already has files in it. Use a new one, and copy your files into its folder `clients/` after the install.

**Then put [the licence](#the-licence) in place, exit Claude and start it again** in the same folder. The session that installed the product has not loaded it, and may say that it is *ignoring* its settings. The restart fixes both.

### Team variant

Everyone runs Path A on their own computer and puts the licence into their own checkout. Live mode is per person too: `.local/` (passwords, licence, logs), `clients/` and `.claude/settings.local.json` stay on that computer, because git ignores them.

### Adding live mode later

With [the licence](#the-licence) in place, run this in the checkout folder (Windows: `.\snowarch.cmd mode live`):

```sh
./snowarch mode live
```

It installs what live mode needs and starts a wizard, which asks for your instance's address, a user name and its password, among other things. That user must be allowed to read users (role `itil` or `admin`).

`./snowarch mode design` turns live mode off and keeps the instance; `./snowarch mode` says which mode you are in. Restart `claude` after each change.

In a design-only checkout `/snowarch setup-instance` inside Claude only names `./snowarch mode live`. In a live one it collects the choices for a further instance and hands off to your own terminal, because a password must never pass through the chat. The hand-off looks like this:

<!-- generated:terminal-handoff -->
```
Next step happens in YOUR terminal (credentials never pass through this chat).
1. Open a terminal at this checkout: <absolute path>
2. Run:   ./snowarch instance add <label> --url <url> --env <env> --auth <auth> --preset <preset> --default
   (Windows PowerShell/cmd:  .\snowarch.cmd instance add <label> --url <url> --env <env> --auth <auth> --preset <preset> --default)
3. The wizard proposes the environment and preset and shows a per-flag review — press Enter to accept, or edit any line.
4. Type your username and password when prompted (masked; nothing is echoed).
5. When it prints "Saved instance …", come back here and type:  /snowarch setup-instance --resume
I will wait. Nothing is written until you confirm in the terminal.
```
<!-- /generated:terminal-handoff -->

### Operators and CI — a live install with no keyboard

**Use this for a new checkout, with the licence already in place.** Without a licence the run leaves the instance out and still ends without an error. The instances in the file take the place of every instance the checkout has, without a question. If that drops an instance or changes a login, the run keeps the old file as `.local/instances.json.bak-<time>` and names the instances that are no longer saved; it also names what it set back (permissions, the default instance). The old file holds passwords: bring it back with `./snowarch store restore <file>`, or delete it when you no longer need it. `./snowarch mode live --instance-file <path>` does the same.

`./snowarch bootstrap --mode live --yes --instance-file <path>` reads the connection from a file instead of asking you, so that no password stands in a command line or a shared configuration file. The file has the same form as `.local/instances.json`, so a copy from another checkout works:

```json
{ "version": 1,
  "instances": {
    "pdi": { "url": "https://dev123456.service-now.com",
             "auth": { "method": "basic", "username": "<user>", "password": "<password>" } } } }
```

- **A mistake in the file stops the run**, and nothing is saved. The message shows none of the content. Correct the file in an editor, not through Claude, and run the same command again: a changed file is read again.
- Only your own account may read the file: **mode 0600 or stricter**, `chmod 600 <path>`. On Windows the run cannot check that. Keep the file in `.local/` or outside the checkout, where git cannot commit it.
- `environment` is `pdi`, `dev`, `test` or `prod`. You may leave it out only for a personal developer instance, an address of `dev` and digits as above. Without `preset`, production gets the most restrictive one and every other environment the most permissive. The run prints each choice it made for you. Production above the read-only preset also needs `"prodWriteAck": true`.
- The login is tried **once**, and nothing is saved unless it succeeds.
- The run leaves the file where it is, with the password in it: delete it when you no longer need it.

### Design-only without Node

Without Node.js the bootstrap still completes a design-only install. Missing then are every `./snowarch` command, the lines about mode, licence and documentation at the start of a session, the check of cited pages and the index of names in the documentation. Install Node.js later and run the bootstrap again: it adds them.

**If the run stops with `FAIL B07: .claude/settings.local.json exists and cannot be merged without Node.js`,** open that file in an editor and put `"disabledMcpjsonServers": ["servicenow"],` on a line of its own directly after the first `{` (without the comma if nothing else is in the file). Save it and run the bootstrap again. Or install Node.js first: the run then merges the file itself.

### Start `claude` at the checkout root

Claude Code reads the product's settings from the folder you start it in. Started outside the checkout, the folder above it included, it loads none of this product, and `/mcp` shows no `servicenow`. Started in a folder inside it, such as `clients/<name>/`, it loads only a part: there is no ServiceNow server, although the specialists can still appear. After a right start you see a line that begins with `Mode:` (it needs Node.js).

Give each client a checkout of its own: Claude Code keeps its own notes (auto memory) per checkout, so two clients in one would share them.

### If your organisation blocks project MCP servers

Some companies block the servers that a repository's `.mcp.json` names. The same entry, which holds no password, can be registered for this checkout alone:

```sh
./snowarch mode live --register local
```

**Do not use `--register user`.** In any other folder you open, Claude Code would then start that folder's own `packages/snowarch/dist/server.js`, whoever wrote it. If you have used it, run `./snowarch mode design` in the checkout that registered it, or from anywhere else the command under [Uninstall](#uninstall).

### What to do if

Every preflight failure prints its own remedy. These are those sentences:

<!-- generated:remedies -->
| If | macOS | Linux | Windows |
|---|---|---|---|
| You are not at the checkout root | `cd "<the folder of the AI Architect>" && ./bootstrap.sh` | `cd "<the folder of the AI Architect>" && ./bootstrap.sh` | `pushd "<the folder of the AI Architect>"`<br>`.\bootstrap.cmd` |
| git does not trust the folder: it belongs to another account | `run: git config --global --add safe.directory "<the folder of the AI Architect>"   (or clone the repository again from this account)` | `run: git config --global --add safe.directory "<the folder of the AI Architect>"   (or clone the repository again from this account)` | `run: git config --global --add safe.directory "<the folder of the AI Architect>"   (or clone the repository again from this account)` |
| git is missing or too old | `xcode-select --install (docs/INSTALL-MACOS.md, step 2a; or: brew install git)` | `install git with your distribution's package manager (apt install git · dnf install git)` | `winget install Git.Git, or without administrator rights: Git for Windows from git-scm.com, installed for your user only (docs/INSTALL-WINDOWS.md, step 2a)` |
| Claude Code is missing or too old | `install Claude Code from https://code.claude.com/docs/en/setup, then re-run` | `install Claude Code from https://code.claude.com/docs/en/setup, then re-run` | `install Claude Code from https://code.claude.com/docs/en/setup, then re-run` |
| Claude Code is installed, but its folder is not on PATH | `add ~/.local/bin to your PATH with this line, then re-run (bash on macOS: ~/.bash_profile instead; https://code.claude.com/docs/en/troubleshoot-install): echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc` | `add ~/.local/bin to your PATH with this line, then re-run (zsh: ~/.zshrc instead; https://code.claude.com/docs/en/troubleshoot-install): echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc` | `add that folder to your PATH with this PowerShell line, then open a new PowerShell window and re-run (https://code.claude.com/docs/en/troubleshoot-install): [Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$env:USERPROFILE\.local\bin", "User")` |
| Not enough disk space | `free up the space that the message names on the disk that it names` | `free up the space that the message names on the disk that it names` | `free up the space that the message names on the disk that it names` |
| github.com is unreachable | `check your network, or set HTTPS_PROXY / NO_PROXY for your environment, and re-run` | `check your network, or set HTTPS_PROXY / NO_PROXY for your environment, and re-run` | `check your network, or set HTTPS_PROXY / NO_PROXY for your environment, and re-run` |
| A company certificate is not trusted (TLS interception) | `ask your IT team for the company's root certificate as a .pem file and set NODE_EXTRA_CA_CERTS to its path, as the FAIL line of the network check shows; a variable set in a window is gone with that window. Node.js 22.19, 24.6 and later can do without the file: with NODE_USE_SYSTEM_CA set to 1 they trust what the system trusts` | `ask your IT team for the company's root certificate as a .pem file and set NODE_EXTRA_CA_CERTS to its path, as the FAIL line of the network check shows; a variable set in a window is gone with that window. Node.js 22.19, 24.6 and later can do without the file: with NODE_USE_SYSTEM_CA set to 1 they trust what the system trusts` | `ask your IT team for the company's root certificate as a .pem file and set NODE_EXTRA_CA_CERTS to its path, as the FAIL line of the network check shows; a variable set in a window is gone with that window. Node.js 22.19, 24.6 and later can do without the file: with NODE_USE_SYSTEM_CA set to 1 they trust what the system trusts` |
| Node.js is missing or too old (a design-only install goes on without it) | `brew install node@22, or without administrator rights the Node.js archive from nodejs.org, in your home folder (docs/INSTALL-MACOS.md, step 2b)` | `install Node.js from your distribution's package manager, or use nvm` | `winget install OpenJS.NodeJS.LTS, or without administrator rights: the Node.js zip from nodejs.org, in your user folder (docs/INSTALL-WINDOWS.md, step 2b)` |
| A 32-bit Node.js build | `a 64-bit build of Node.js is recommended` | `a 64-bit build of Node.js is recommended` | `a 64-bit build of Node.js is recommended` |
<!-- /generated:remedies -->

When the bootstrap stops, do what it says. Then run `./bootstrap.sh` again in the checkout, not the `git` line, because the folder is there already: it goes on at the step that failed. When another command stops, such as `./snowarch mode live --register local` or `./snowarch instance add`, run that command again, not the bootstrap. Most error codes in capital letters are in `docs/TROUBLESHOOTING.md`, the checks such as `E-31` in `docs/AI-Architect-User-Guide.html`. Five messages need more:

| If the screen says | Do this |
|---|---|
| `AUTHENTICATION_FAILED` | Correct the user name or password before you run anything again: the bootstrap, `upgrade` and `./snowarch doctor` sign in each time, and repeated failed logins can lock the account. For a saved instance use `./snowarch instance set-credentials <label>`; in an instance file, correct the line. |
| `WARN B08: "<label>" did not answer in time` | The installation is complete. Most often a personal developer instance was asleep: it wakes when you sign in at developer.servicenow.com. Then open it in your browser, sign in and wait for its home page, and run `./snowarch instance test <label>`. |
| `FAIL B02: git failed` or `FAIL B02: the corpus checkout failed`, after you pressed Ctrl-C | There is nothing to report. Run the bootstrap again. If it stops at B02 once more, delete the folder `vendor/ServiceNowDocs` and run it again: the download starts afresh. |
| `SSL certificate problem`, from `git` | Your company inspects the traffic, and git has a setting of its own. On Windows run `git config --global http.sslBackend schannel`; on macOS and Linux `git config --global http.sslCAInfo <path>`, with your company's root certificate as a .pem file. Then run the command again. |
| `bootstrap.ps1 cannot be loaded`, on Windows | Your company blocks PowerShell scripts. With Node.js 20 or later the bootstrap needs none: install it, open a new window and run `.\bootstrap.cmd` again. |

### What to paste in a bug report

```sh
./snowarch version
./snowarch doctor --json
```

These two answer almost every first question. Neither prints a password or an instance address. Keep the `--json`: it masks the names of your instances and your home folder. Without it the report is for your own screen, because it names your instances and can name the folders of your other projects. After `AUTHENTICATION_FAILED` add `--no-network`, so that the doctor does not sign in again.

### What the corpus costs

**The documentation costs about 490 MB on disk and about 30–45 seconds to fetch** — the whole corpus, all 56
areas and 52,604 files. The **working tree** is 304 MB on Linux and macOS and 303 MB on Windows, and **tree plus `.git`** is 490 MB Ubuntu
/ 497 MB macOS / 497 MB Windows (run 50513720974 of 2026-12-19; times in that order, 29.8 / 44.3 / 44.5 s, the
median of five runs measured 2026-11-15 by `docs-real.yml`). The first is what you read, the second is what
the disk loses. `--docs sparse` keeps only the areas that the specialists cite (about 440 MB on disk) and exists for CI: the Architect cannot read the others then. Each release attaches its own figures as `install-metrics.md` ([releases](https://github.com/farstic/snowarch/releases)). The bootstrap also builds the index of names, in about 20 seconds: about 12 MB under `.local/corpus-names/`.

### Upgrading

```sh
./snowarch upgrade --check
./snowarch upgrade
```

The first only says whether a newer release is out (exit code 4 means yes). The second prints its plan and changes nothing until you accept it. If you already have the newest release, it may run steps of the install once more without asking (`already at …, with steps still to run`). The plan names the release and the steps that will run again. Your instances stay as they are: if their file needs a new format, it is converted after a backup; apart from that migration, the only field it writes is each one's `lastProbe`. At its end stand the `DOCTOR:` line, each warning and failure with its remedy and, when nothing failed, the `Mode:` line. Restart `claude` afterwards.

`--to vX.Y.Z` takes a specific release and prints how to return to the one you came from. If the download fails, see [proxy](docs/TROUBLESHOOTING.md#proxy_unreachable) or [TLS](docs/TROUBLESHOOTING.md#tls_ca_untrusted). The start of a session names a newer release only after a check that you ran: nothing looks by itself.

### Uninstall

1. **Deregister before you delete anything:** run `./snowarch mode design` (without Node.js, leave this out). It is always safe: it switches this checkout to design-only, and `./snowarch mode live` turns it back. With the default registration, the `.mcp.json` inside the checkout, nothing was written to Claude Code's own configuration. With `--register local` or `--register user` there is an entry in Claude Code's `~/.claude.json`. This command removes it; deleting the folder does not, and `claude` would go on trying to start a server that is gone.

2. **Copy out what is yours:** the folder `clients/` (your designs, stories and documents: git keeps no copy), your licence file, and the audit files (`.local/audit.jsonl`, and `audit.jsonl.1` to `audit.jsonl.3` if they are there) if you need the record of what was written to an instance.

3. Then delete the checkout. It also holds the only copy of your instances and their passwords, in `.local/`. Empty the Trash or the Recycle Bin: until then the passwords are still on this computer.

4. If you used the per-user store (`~/.config/snowarch/`, `%APPDATA%\snowarch\` on Windows) and no other checkout on this computer does, delete that too: every checkout without a `.local/instances.json` of its own reads it.

Already deleted the folder, or made the entry yourself rather than with `--register`? Remove it by hand. A `local` entry belongs to the folder's path, so run this in that folder; if you have deleted it, make an empty folder at the same path for this one command. A `user` entry goes from any folder, with `-s user` in place of `-s local`:

```sh
claude mcp remove servicenow -s local
```

Claude Code also keeps its own record that you trusted the folder. That is harmless.

## What is here

| Path | What |
|---|---|
| `.claude/skills/`, `.claude/agents/` | the specialists — one skill each, nine of them also sub-agents |
| `governance/` | the rules the architect reads at routing time |
| `packages/snowarch/` | the MCP server that talks to a ServiceNow instance |
| `docs/AI-Architect-User-Guide.html` | how to work with the AI Architect, as one page to open in your browser |
| `docs/ARCHITECTURE.md` | how the repository is laid out and how the engine works |
| `docs/PLATFORM-NOTES.md` | platform behaviour learned on real instances, and the Windows notes |

## Licence and attribution

Licensed under the **Business Source License 1.1** (`BUSL-1.1`) from 2.1.0; 2.0.x and earlier remain
**Apache-2.0**. See `LICENSE` and `NOTICE`.

What that allows, in plain language, is in [LICENSING.md](LICENSING.md); the name and logo are covered by
[TRADEMARKS.md](TRADEMARKS.md). Contributions need the signed Contributor Licence Agreement: ask through
the contact in `NOTICE`.

ServiceNow platform documentation is vendored from **ServiceNowDocs**
(<https://github.com/ServiceNow/ServiceNowDocs>) at a pinned commit and is the property of ServiceNow,
Inc., used under its own licence. This project is not affiliated with or endorsed by ServiceNow.
Every `docs sync` ends with the line
`docs: ServiceNow product documentation © ServiceNow, Inc. — see vendor/ServiceNowDocs/LICENSE`,
and the corpus's own `LICENSE` is present in every checkout, sparse or full.
