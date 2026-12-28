# Install the AI Architect on macOS

AI ServiceNow Architect · macOS 13.5 or later (see "What you need"), on a Mac with Apple silicon (M1 or later) · everything goes into your home folder without a password, except Apple's Command Line Tools · not yet tested end to end on a Mac (see "What has not been tested")

This guide takes you from a Mac with nothing installed to a working AI Architect connected to your ServiceNow instance. Follow it from top to bottom. Plan about 45 minutes, more if your Mac first has to download Apple's Command Line Tools; most of it is waiting for downloads. On a company Mac, add the time your IT team needs for 2a.

## What you need

- A Mac with **Apple silicon**: the M1 chip or a later one (M2, M3, M4 and so on). Open the Apple menu and choose **About This Mac**: on such a Mac it shows an item labelled **Chip** with a name that starts with *Apple M*. A Mac with an Intel processor shows **Processor** instead, and this guide is not for it. Step 1 checks it again with a command.
- **macOS 13.5 or later**, connected to the internet: Claude Code needs 13.0, Node.js 26 needs 13.5. The same **About This Mac** window shows your macOS version. If it shows an older version, update macOS first, through Software Update; on a company Mac, ask your IT team.
- At least **6 GB of free disk space** before you start. Apple's Command Line Tools, Node.js and Claude Code need room, draw.io and LibreOffice need about 1.7 GB together with their downloads, and 2 GB must still be free once all of them are installed: the installer checks for 1.5 GB in Step 6a.
- A **paid Claude plan**: Pro, Max, Ultra, Team or Enterprise, or a Claude Console account. The free plan does not include Claude Code.
- Your **licence file**: a small file named like `LIC-2026-0000.json`, saved in your **Downloads** folder. For live mode, the connection to ServiceNow, it must be a licence for live: whoever gave it to you knows which one you have.
- For a connection to ServiceNow (live mode): the **address of your instance** and a **user name and password** for it. On a personal developer instance (PDI) this is the `admin` user. On any other instance the account needs a role that lets it read users (`itil` or `admin`): ask your ServiceNow administrator for it before you start, or the login check in Step 6d refuses the account. No instance yet? You can install without one and add it later (6b).
- For Apple's Command Line Tools (2a): your Mac's **administrator password**, the one macOS may ask for when you install a program. On a company Mac, **your IT team's help, once**, or your company's **Self Service** app.

## How to use this guide

- After the word **Run** comes a grey box with exactly **one** command. Copy it (with its Copy button, or select it and press **Command+C**), click inside the Terminal window, paste with **Command+V** and press **Return**.
- After the words **On screen** comes a grey box that shows what you will see. You do not type those.
- Wait until the line that ends in `%` comes back before you run the next command. (If your Terminal uses bash, which Step 1 checks, the line ends in `$` instead.)
- Commands marked **zsh** or **bash** are for one shell (Step 1). Run only the one that fits your Terminal. A command marked **Optional** can be skipped.
- Where a command contains the label `pdi`, use your own instance label (wizard question 1).
- To change part of a command, paste it but do not press **Return** yet. Press the **left arrow** key until the cursor (the mark where your typing goes) is just after the part to change, press **delete** until that part is gone, type yours, then press **Return**.
- The installer's own screens say *Enter*. On a Mac that is the **Return** key.
- Type with an English (Latin) keyboard layout: what you type by hand (`1`, `2`, `q`, `/exit`, your label) must arrive as Latin letters. If you use another alphabet, switch the input source in the menu bar first. Your ServiceNow password may hold any letters: as you will not see it, check the input source before you type it.
- This guide uses the English names of macOS menus and folders. On a Mac set to another language they appear translated; the commands stay the same.
- The screens in this guide are examples. Your version numbers, file counts, times, folders and free disk space differ.

> **Never paste several commands at once.** Paste one, press Return, wait, then the next. In our own test on Windows a pasted block of three lines arrived broken, and the computer asked a question nobody expected.

> **Something unexpected on the screen?** Do not press Return. Press **Control+C** (the control key and C together, not the command key) to cancel, then look it up in "If something goes wrong" at the end of this guide.

## Step 1 · Open Terminal

Terminal is the window where you type the commands in this guide.

1. Press **Command+Space** (the command key and the space bar together). The Spotlight search field opens.
2. Type `Terminal` and press **Return**.
3. Look at the line where you type. It shows your user name, the name of your Mac and `~`, and it ends in `%`. The `~` stands for your home folder, the folder with your user name.

If Spotlight does not open, use Finder instead: open **Applications**, then **Utilities**, and double-click **Terminal**.

On screen:

```
you@MacBook-Air ~ %
```

### Check that your Mac has Apple silicon

This guide is for Macs with Apple silicon, the M1 chip and later. This command only reads.

Run:

```
uname -m
```

On screen:

```
arm64
```

It must answer `arm64`. If it answers `x86_64`, your Mac has an Intel processor (About This Mac shows **Processor**, not **Chip**), and this guide is not for it: stop here and ask whoever helps you with the AI Architect.

If About This Mac shows a **Chip** that starts with *Apple M* but the command answers `x86_64`, Terminal is set to open using Rosetta, Apple's translation for programs made for Intel. Change that: in Finder, choose **Applications**, then **Utilities**, click **Terminal** once, press **Command+I**, untick **Open using Rosetta**, quit Terminal (**Terminal › Quit Terminal**), open it again as above and run the command again.

### Which shell your Terminal uses

The program inside Terminal that reads your commands is called the shell. A Mac account made on macOS 10.15 or later uses **zsh** unless someone changed it; an account first made on an older Mac may still use **bash**. A few commands in this guide differ between the two, so check once. This command only reads.

Run:

```
echo $0
```

If the answer contains `zsh`, use the commands marked **zsh**. If it contains `bash`, use the commands marked **bash**. A line at the top of the window saying that the default interactive shell is now zsh also means that this window uses bash. It is harmless: you need not change your shell.

**If your shell is bash**, run this check once before Step 2. It only reads.

**bash**. Run:

```
ls ~/.bash_profile ~/.bash_login ~/.profile
```

A file that exists is listed by its name, for example `/Users/you/.profile`; a file that does not exist gets a line that ends in `No such file or directory`. If `.bash_profile` does not exist but `.bash_login` or `.profile` does, stop here and ask for help before Step 2: send this answer to whoever helps you with the AI Architect. The bash commands of this guide would make a `.bash_profile`, and bash would then stop reading your existing file. In every other case, carry on.

## Step 2 · Install the programs

You need three programs (Git, Node.js and Claude Code), plus two for your Word documents: draw.io Desktop, for the diagrams (2f), and LibreOffice, which turns a Word document into a PDF so that it can be checked (2g). You install them once per Mac. Apple's Command Line Tools (2a) are the only part that can need an administrator. Everything else goes into your own home folder and needs no password. Each download command fetches one file from that program's official site.

> **No Homebrew, no sudo.** This guide does not use Homebrew. If a message from the AI Architect suggests `brew install …`, install that program as in this step instead: Git in 2a, Node.js in 2b, draw.io in 2f, LibreOffice in 2g. No command in this guide starts with `sudo`, and you should never put `sudo` in front of one: the command would run with the administrator's rights, and the files it makes may not be changeable from your own account later.

### 2a · Git (Apple's Command Line Tools)

Git downloads the AI Architect and keeps it up to date. On a Mac, Git comes with Apple's Command Line Tools, also called the Xcode Command Line Tools: Apple's free developer tools for Terminal. Besides Git, which Step 4 needs, they bring python3, which the Word documents need.

Run:

```
xcode-select --install
```

A window from macOS offers to install the command line developer tools. In Terminal the line that ends in `%` may come back at once: the install goes on in that window, so wait for the window, not for Terminal. Click **Install** and accept the licence agreement. The install can take a while, and you need not wait for it: do 2b, 2c, 2d, 2f and 2g meanwhile. 2e and Step 4 need it finished. When the window says that the software was installed, click **Done**.

If Terminal answers instead with a line saying that the command line tools are already installed (it may start with `xcode-select: error:`, which is harmless here), they are on your Mac already. Go on.

Check that Git is there. On a Mac without the tools, this command may open the same window as above: install them as described there, then run it again.

Run:

```
git --version
```

It must answer with a line that starts with `git version`.

> **On a company Mac** macOS may ask for an administrator's name and password that you do not have, or the **Install** button may be missing. Click **Cancel**, and ask your IT team to install **Apple's Command Line Tools** (Xcode Command Line Tools) on this Mac, or install them yourself from your company's **Self Service** app if it lists them. It is the only step of this guide that needs an administrator. While you wait, you can already do 2b, 2c, 2d, 2f and 2g; do 2e and the steps after it once `git --version` answers with a version.

### 2b · Node.js

Runs the part of the AI Architect that talks to your ServiceNow instance. First make a folder for the files this guide downloads. It prints nothing.

Run:

```
mkdir -p ~/snowarch-dl
```

The folder is `snowarch-dl` in your home folder. It holds only downloaded files; you can move it to the Trash once the install is done and 2g has worked.

The download commands of 2b, 2f and 2g show a small table of numbers while they work. Wait until the line that ends in `%` comes back.

Node.js comes as an archive that needs no installer and no password. It is about 60 MB. Download it:

Run:

```
curl -fL -o ~/snowarch-dl/node.tar.gz https://nodejs.org/dist/v26.13.1/node-v26.13.1-darwin-arm64.tar.gz
```

The file is 58,340,590 bytes. When all of it has arrived, the last line of the table starts with `100` and shows `55.6M` twice: the table counts in units of 1,048,576 bytes. Then the line that ends in `%` comes back. The speed and time columns differ from Mac to Mac; only the `100` and the size must match. If the table stops before `100`, or a message appears, the download did not finish: run the same command again.

On screen (an example; the speed and the times differ):

```
  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current
                                 Dload  Upload   Total   Spent    Left  Speed
100 55.6M  100 55.6M    0     0  31.6M      0  0:00:01  0:00:01 --:--:-- 31.6M
```

**Optional.** Check that you have the file that the Node.js project published. Run:

```
shasum -a 256 ~/snowarch-dl/node.tar.gz
```

It answers with a line that starts with the same 64 letters and digits as the example; your folder name differs. If they differ, run the download again, and if they still differ, stop and ask for help (see "Asking for help").

On screen:

```
aec2514ea1ceb2ba52455e9ec65986f6749a06dd759e5db2a72e6889668c9735  /Users/you/snowarch-dl/node.tar.gz
```

Make the folder Node.js goes into, `.local/node` in your home folder. It prints nothing.

Run:

```
mkdir -p ~/.local/node
```

Unpack Node.js into it. Wait until the line that ends in `%` comes back.

Run:

```
tar -xzf ~/snowarch-dl/node.tar.gz -C ~/.local/node --strip-components=1
```

There is no PATH command here: 2d tells your Mac where Node.js is, together with Claude Code.

### 2c · Claude Code

The AI assistant that the Architect runs in.

Run:

```
curl -fsSL https://claude.ai/install.sh | bash
```

It shows no progress while it downloads. When it has finished, it prints the screen below and the line that ends in `%` comes back.

On screen (an example; your version number may differ):

```
Setting up Claude Code...

✔ Claude Code successfully installed!

  Version: 2.1.328

  Location: ~/.local/bin/claude

  Next: Run claude --help to get started

⚠ Setup notes:
  ● Native installation exists but ~/.local/bin is not in your PATH. Run:

    echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc

✅ Installation complete!
```

**Skip both of the installer's suggestions.** Do not run the line under *Setup notes*: it adds only Claude Code's folder to PATH, and Node.js would stay off it, while the line of 2d adds both folders, Claude Code's and Node.js's. And do not run `claude --help` yet: Terminal does not know `claude` until 2d has been done. 2d comes next, then 2e.

> **Two folders called .local.** Claude Code and Node.js are now in `~/.local`, a folder in your home folder: never delete it. The `.local` inside your AI-Arch folder (Step 5) is a different folder: it holds your licence and your saved password.

### 2d · Tell your Mac where Claude Code and Node.js are

Your Mac looks for commands in a list of folders called **PATH**. Claude Code's folder (`.local/bin` in your home folder) may not be on that list, and the folder of Node.js (`.local/node/bin`) is not: Terminal then answers `zsh: command not found: claude`, even in a new window. This command adds both folders for your account only, and applies the change to this window. It is one long line; copy all of it. It normally prints nothing. If the AI Architect's installer ever finds Claude Code installed but its folder not on PATH, it prints a shorter command for that one folder; use the one below instead, which has both.

Run it whether or not you saw the *Setup notes* in 2c, and run only the one for your shell (Step 1). For bash, first do the check for bash in Step 1.

**zsh**. Run:

```
echo 'export PATH="$HOME/.local/bin:$HOME/.local/node/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
```

**bash**. Run:

```
echo 'export PATH="$HOME/.local/bin:$HOME/.local/node/bin:$PATH"' >> ~/.bash_profile && source ~/.bash_profile
```

If a command answers `permission denied`, see "If something goes wrong".

### 2e · Open a fresh window and check

Quit Terminal (in the menu bar, choose **Terminal › Quit Terminal**) and open it again as in Step 1, so that it sees the new programs. Then run these five commands, one at a time.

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
npm --version
```

Run:

```
python3 --version
```

On screen (examples; the numbers on your Mac differ):

```
2.1.328 (Claude Code)
git version 2.50.1 (Apple Git-155)
v26.13.1
Python 3.9.6
```

The screen leaves out the answer of `npm --version`, which is npm's own version number.

| Program | You need at least |
|---|---|
| Claude Code | 2.1.214 |
| Git | 2.34.1 |
| Node.js | v20. Step 2b installs v26.13.1. The AI Architect is tested with Node.js 20, 22, 24 and 26 on Windows, macOS and Linux. |
| npm | Any version. It comes with Node.js. |
| python3 | 3.9. Apple's own python3, which comes with the Command Line Tools of 2a, is 3.9.6 and works. |

If one of them answers `command not found`, see "If something goes wrong". If `git --version` or `python3 --version` opens the window of 2a instead of answering, the Command Line Tools are not installed yet: finish 2a, then run that command again.

If a number is lower than the table says, do not continue: ask for help, and send these five answers. For git or python3, a number below the table's means that Apple's Command Line Tools on this Mac are old; on a company Mac, your IT team can install their newest version.

### 2f · draw.io Desktop (for the diagrams)

The AI Architect draws its diagrams in draw.io and turns them into pictures for your Word documents. Without draw.io Desktop it gives you each diagram only as a draw.io file, and a Word document has the words `[image not found or not PNG: …]` where the picture belongs. draw.io works on your own Mac; nothing about your diagrams is sent anywhere.

draw.io is needed only for those diagrams. If a command in 2f fails, carry on with Step 3 and come back to 2f later: the installer does not need draw.io.

If you have moved the folder `snowarch-dl` to the Trash since 2b, run the first command of 2b again first.

Download the disk image. It is about 160 MB.

Run:

```
curl -fL -o ~/snowarch-dl/drawio.dmg https://github.com/jgraph/drawio-desktop/releases/download/v32.7.4/draw.io-arm64-32.7.4.dmg
```

The file is 158,930,055 bytes. When all of it has arrived, the last line of the table starts with `100` and shows `151M` twice: the table counts in units of 1,048,576 bytes. Then the line that ends in `%` comes back. The speed and time columns differ from Mac to Mac; only the `100` and the size must match. If the table stops before `100`, or a message appears, the download did not finish: run the same command again.

On screen (an example; the speed and the times differ):

```
  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current
                                 Dload  Upload   Total   Spent    Left  Speed
  0     0    0     0    0     0      0      0 --:--:-- --:--:-- --:--:--     0
100  151M  100  151M    0     0  14.8M      0  0:00:10  0:00:10 --:--:-- 17.2M
```

**Optional.** Check the download. Run:

```
shasum -a 256 ~/snowarch-dl/drawio.dmg
```

It must start with the same 64 letters and digits as the example; if not, run the download again.

On screen:

```
b0ba01224cdc4817ebf218d73b2a45ff3569f8c9135ad422c5157655062900b3  /Users/you/snowarch-dl/drawio.dmg
```

Your own Applications folder is where programs can go without a password. Make it; nothing happens if it is there already.

Run:

```
mkdir -p ~/Applications
```

Open the disk image in the background, without a window. It prints nothing when it works.

Run:

```
hdiutil attach -nobrowse -mountpoint ~/snowarch-dl/mnt-drawio ~/snowarch-dl/drawio.dmg > /dev/null
```

Copy draw.io into your own Applications folder. It prints nothing when it works. Wait until the line that ends in `%` comes back.

Run:

```
cp -R ~/snowarch-dl/mnt-drawio/draw.io.app ~/Applications/
```

Close the disk image. It prints nothing when it works.

Run:

```
hdiutil detach ~/snowarch-dl/mnt-drawio > /dev/null
```

Check that draw.io is in place. The AI Architect finds it in this folder by itself.

Run:

```
ls ~/Applications/draw.io.app/Contents/MacOS/draw.io
```

It must answer with this path, with your home folder written out. If it answers `No such file or directory`, see "If something goes wrong".

On screen:

```
/Users/you/Applications/draw.io.app/Contents/MacOS/draw.io
```

**Optional.** See draw.io once while you are watching, so that any question from macOS comes up now and not in the middle of your work. Run:

```
open ~/Applications/draw.io.app
```

draw.io opens in its own window. If macOS asks a question, answer it as macOS suggests. Then quit draw.io (in the menu bar, **draw.io › Quit draw.io**); you do not need to do anything in it.

### 2g · LibreOffice (to check your Word documents as PDF)

The AI Architect turns a Word document into a PDF to check how it looks. It uses LibreOffice for that, on your own Mac; nothing about your documents is sent anywhere. LibreOffice is needed only for that check. If a command in 2g fails, carry on with Step 3 and come back to 2g later: the installer does not need LibreOffice.

If you have moved the folder `snowarch-dl` to the Trash since 2b, run the first command of 2b again first.

Download the disk image. It is about 300 MB, so it takes a few minutes.

Run:

```
curl -fL -o ~/snowarch-dl/libreoffice.dmg https://download.documentfoundation.org/libreoffice/stable/26.8.3/mac/aarch64/LibreOffice_26.8.3_MacOS_aarch64.dmg
```

The file is 299,927,705 bytes. When all of it has arrived, the last line of the table starts with `100` and shows `286M` twice: the table counts in units of 1,048,576 bytes. Then the line that ends in `%` comes back. The speed and time columns differ from Mac to Mac; only the `100` and the size must match. If the table stops before `100`, or a message appears, the download did not finish: run the same command again.

On screen (an example; the speed and the times differ):

```
  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current
                                 Dload  Upload   Total   Spent    Left  Speed
  0     0    0     0    0     0      0      0 --:--:-- --:--:-- --:--:--     0
100  286M  100  286M    0     0  3213k      0  0:01:31  0:01:31 --:--:-- 3478k
```

**Optional.** Check the download. Run:

```
shasum -a 256 ~/snowarch-dl/libreoffice.dmg
```

It must start with the same 64 letters and digits as the example; if not, run the download again.

On screen:

```
de943203795e5057785f65515063e2db5eb60b0bb6d8e2534fec59e5cc5fb988  /Users/you/snowarch-dl/libreoffice.dmg
```

Open the disk image in the background, without a window. It prints nothing when it works.

Run:

```
hdiutil attach -nobrowse -mountpoint ~/snowarch-dl/mnt-libreoffice ~/snowarch-dl/libreoffice.dmg > /dev/null
```

Copy LibreOffice into your own Applications folder. It prints nothing when it works, and takes a few seconds. Wait until the line that ends in `%` comes back.

Run:

```
cp -R ~/snowarch-dl/mnt-libreoffice/LibreOffice.app ~/Applications/
```

Close the disk image. It prints nothing when it works.

Run:

```
hdiutil detach ~/snowarch-dl/mnt-libreoffice > /dev/null
```

Check that LibreOffice works. The AI Architect finds it in this folder by itself. The command prints the version of LibreOffice and takes a few seconds.

Run:

```
~/Applications/LibreOffice.app/Contents/MacOS/soffice --version
```

On screen (an example; the last numbers on your Mac may differ):

```
LibreOffice 26.8.3.1 861effc5289d539f15c4c18d1ba8579ffd78728b
```

The disk images are no longer needed: you can move the folder `snowarch-dl` to the Trash once the install is done (at the end of Step 6).

## Step 3 · Sign in to Claude Code

You do this once per Mac. First go to the download folder from 2b. It holds no files of yours, so Claude Code has nothing to look at while you sign in.

Run:

```
cd ~/snowarch-dl
```

Run:

```
claude
```

1. Claude Code opens a short first-time setup in the window. Choose any colour theme, then choose to sign in with your Claude account.
2. Your browser opens. Sign in with your Claude account and allow access. If the browser does not open, press `c` in Terminal: it copies the sign-in address, which you then paste into your browser.
3. Go back to Terminal. If Claude Code asks whether you trust this folder, answer **Yes**.
4. Type `/exit` and press **Return**. You are back at the line that ends in `%`.

## Step 4 · Download the AI Architect

This puts the AI Architect in a folder named `AI-Arch` directly in your home folder: `/Users/<you>/AI-Arch`, or `~/AI-Arch` for short. Run the three commands one at a time.

Run:

```
cd ~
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
you@MacBook-Air ~ % cd AI-Arch
you@MacBook-Air AI-Arch %
```

Your line should now show `AI-Arch` before the `%`. Some versions of git also print `warning: refs/tags/... is not a commit!`. It is harmless.

> **Why this folder.** The installer keeps your ServiceNow password in a file inside this folder (`.local/instances.json`) and makes that file, and the folder `.local` around it, readable only by your account (file mode 0600, folder mode 0700). It does this in whatever folder you choose, and the wizard says so when it saves. But keep the folder out of every folder that iCloud Drive, OneDrive, Dropbox or Google Drive copies: your password file would be copied with it. Keep it out of Desktop and Documents too: a Mac can keep those two in iCloud. The AI Architect warns you in both cases, but on a Mac with a macOS older than 26 it may not notice Desktop and Documents. If you prefer another folder, use its name in these commands and in "Every day". Choose a name without a space.

If git says the folder *already exists*, you already have a copy: run the third command. If you have not finished Step 6, go on with Step 5. If you have used that AI Architect before, run `./snowarch upgrade` (see "New releases") and go on with Step 7: Steps 5 and 6 do not bring it to a newer release.

## Step 5 · Add your licence

Put the licence in place **before** you run the installer, so the install checks it together with everything else. Without a licence the installer leaves out two of its steps, the instance wizard (6d) and the verify step that follows it, until you run it again with the licence in place. All commands run in the `AI-Arch` folder.

### 5a · Make the folder for it

Run:

```
mkdir -p .local
```

It prints nothing. This is not the `~/.local` of Step 2.

### 5b · Find the exact name of your licence file

Run:

```
ls ~/Downloads/LIC-*.json
```

On screen (example):

```
/Users/you/Downloads/LIC-2026-0000.json
```

The file's name is the last part, for example `LIC-2026-0000.json`. It must list exactly one file. If it lists more than one, move the ones you do not need from Downloads to the Trash, then run this command again.

> **macOS may ask whether Terminal may access files in your Downloads folder.** Click **OK** or **Allow**, whichever the window shows. If you clicked *Don't Allow*, or the command answers *Operation not permitted*, allow it afterwards: choose Apple menu › System Settings, click **Privacy & Security** in the sidebar, then **Files & Folders**, and turn on Terminal's access to the Downloads folder. Then quit Terminal, open it again, go back into your folder with `cd ~/AI-Arch`, and run this command again. If that switch is missing or cannot be turned on, your company sets it: ask your IT team.

If it answers *no matches found* or *No such file or directory*, open your Downloads folder in Finder. If the licence file is not there, save it there, or ask for it. If it is there, macOS is not letting Terminal into Downloads, and does not always say so: allow it as in the box above. Then run this command again.

### 5c · Copy it into place

This copies the licence file that 5b found, whatever its exact name, so you need not change anything in the command. It prints nothing when it works.

Run:

```
cp ~/Downloads/LIC-*.json .local/licence.json
```

If it answers with an error, run 5b again: it must list exactly one file.

> **The name must be exactly licence.json**, spelled with a **c**, the British way. A file called `license.json`, or one that keeps its original name, is not read.

## Step 6 · Run the installer

Run:

```
./bootstrap.sh
```

The installer works in four parts: it checks your Mac, shows a plan, downloads what it needs, and asks seven questions about your ServiceNow instance. Each part is explained below, in the order you will see it.

### 6a · It checks your Mac

On screen:

```
ok B00 root: /Users/you/AI-Arch
ok B00 git: 2.39.5
ok B00 claudeCode: 2.1.322 · login: ok
ok B00 disk: 104.9 GB free
ok B00 network: github.com reachable (HTTP 200)
ok B00 node: 26.13.1 · npm 11.20.0
ok B00 platform: darwin arm64 25.6.0
[B00/09] preflight … ok (2 s)
```

| Line | What it checks |
|---|---|
| root | You started the installer from inside the AI Architect folder. |
| git | Git is installed and new enough. |
| claudeCode | Claude Code is installed and new enough; `login: ok` means you are signed in (Step 3). |
| disk | There is enough free space. |
| network | Your Mac can reach github.com, where the installer downloads the ServiceNow documentation from. |
| node | Node.js and its helper npm are installed. |
| platform | Your Mac's system and chip: `darwin` is the core of macOS and `arm64` an Apple silicon chip. The number is the version of that core, not your macOS version. Shown for information. |

Every line should start with `ok`, and in the node line a version number must come right after `node:`.

- A line that starts with `FAIL` stops the installer, and the `Remedy:` line under it says what to do. Do it, then run `./bootstrap.sh` again; it continues from where it stopped. If the remedy suggests `brew install …`, install that program as in Step 2 instead.
- If the line says `TLS interception detected`, the row that begins with `SSL certificate problem` in "If something goes wrong" has the commands. If it names a proxy, or says `no route to github.com` although github.com opens in your browser, see the proxy row there.
- A line that starts with `WARN` does not stop it: carry on. If the line says what to do, do it when the install has finished. `Claude Code is not logged in — run: claude`, for example, is done in Step 8: Claude then asks you to sign in, as in Step 3.
- If the node line says `note: Node.js not found`, or that the Node.js it found is `too old`, this window does not see the Node.js of 2b, and the next screen is not the one shown in 6b: see the box at the start of 6b.

### 6b · The plan screen: choose live mode

> **Does the screen show Plan: Mode design-only (fixed — Node.js 20+ not found) · Docs full, with Enter = run · s = docs skip · q = quit under it?** Then this window cannot see Node.js, and the plan offers no live mode. Do not type `1` there: on this screen any answer but `s` or `q` starts the install. Type `q` and press **Return**; nothing has been changed yet. Then see the row for this line in "If something goes wrong".

On screen:

```
Installing the AI ServiceNow Architect into this folder only — nothing else on the machine changes.
Two choices below, then it runs on its own (a few minutes; live adds a short wizard).
Plan — Enter runs it as shown · type a number to choose that line's value · "?" explains · q quits
  1  Mode   design-only          live needs a ServiceNow instance (wizard runs in this terminal); Node 26.13.1 found
  2  Docs   full                 full = whole corpus · skip = none (the doctor will report FAIL)
  Steps  B01 workspace · B02 docs · B05 tool list · B07 Claude settings · B09 summary
>
```

| Line | Choices | What to pick |
|---|---|---|
| 1 Mode | **design-only** works from the ServiceNow documentation and the specialist skills, with no instance. **live** also connects one ServiceNow instance. | **live**, to work with your instance. Pick design-only only if you have no instance yet; you can add one later. |
| 2 Docs | **full** downloads all of the ServiceNow documentation. **skip** downloads none, and the health check then fails. | **Leave it on full.** |

> **You chose design-only?** The plan already shows `design-only`. Press **Return** to run it as shown, and read on at 6c, then at 6e: the instance wizard (6d) does not come, and the lines of B04, B06 and B08 say `skipped (design-only)`. To connect an instance later, run `./snowarch mode live` in your folder.

To switch to live mode, press these keys:

1. Type `1` and press **Return**. The mode menu opens (see below).
2. Type `2` and press **Return**. The plan comes back with `Mode live` and more steps in the *Steps* line. Check that the *Steps* line names `B06 instance` and `B08 verify`. If it does not, the installer found no licence in force: type `q`, press **Return**, and run `./snowarch licence check`. Step 7 says what its answer means and what to do.
3. Press **Return** once more. The install starts.

On screen after step 1:

```
> 1
Mode:
  [1] design-only — works from the ServiceNow docs and the specialist skills; no instance (current)
  [2] live — also connects one ServiceNow instance (the wizard asks for URL and login)
>
```

On screen after step 2:

```
  1  Mode   live                 live needs a ServiceNow instance (wizard runs in this terminal); Node 26.13.1 found
  2  Docs   full                 full = whole corpus · skip = none (the doctor will report FAIL)
  Steps  B01 workspace · B02 docs · B04 deps · B05 tool list · B06 instance · B07 Claude settings · B08 verify · B09 summary
Mode → live · Enter runs it · 1 changes it again · q quits
>
```

Changed your mind before the last Return? Type `q` and press **Return**: nothing has been changed yet.

### 6c · It downloads the documentation (2 to 3 minutes)

On screen:

```
clients/ made, empty: it is yours, and git ignores it
release manifest: v2.2.5 fetched (473 files)
[B01/09] workspace … ok (4 s)
[docs] clone (depth 1, blobless, full) … 1.1 s
[docs] sparse disable (full mode) … 0.0 s
[docs] checkout --detach 91d41f3 … 42.0 s
[docs] 45.3 s · pin 91d41f3 · full · complete
docs: ServiceNow product documentation © ServiceNow, Inc. — see vendor/ServiceNowDocs/LICENSE
[docs] names index … 28.8 s · 77,762 names · 52,597 pages · coverage full
[docs] 52,604 files · 304 MB working tree
citations: checked: 609 | dead: 0
[B02/09] docs … ok (75 s)
[B03/09] mode … ok (0.0 s)
[B04/09] deps … installing (npm ci)
[B04/09] deps … ok (7 s)
[B05/09] tool list … ok (0.0 s)
```

This downloads all 52,597 pages of ServiceNow documentation that the Architect reads before it answers. The screen can sit still for a minute or two. Let it run: do not press **Control+C** and do not close the window in this part. On the AI Architect's automatic macOS test this part took 75 seconds; in our Windows test it took two and a half minutes.

If this part stops with a `FAIL` line, look for that line in "If something goes wrong". Then run `./bootstrap.sh` again: it continues where it stopped.

### 6d · The instance wizard: seven questions

On screen:

```
Instance wizard — seven steps (six questions and a login check).
Have ready: the instance URL and a username + password for it. Nothing is saved until the end.
```

> **Made a mistake?** Nothing is saved until the very end. Press **Control+C**, then run `./bootstrap.sh` again. The installer shows the plan screen first: if its Mode line says live, press **Return**; if not, choose live as in 6b. It skips what is already done and brings you back to this wizard. After the wizard has finished, you change things with one command each; see "Change settings later".

#### Question 1 of 7 · Label

On screen:

```
[1/7] Label — a short name you will type in commands, e.g. pdi, acme-dev
Label [pdi]
```

- **What it is:** a nickname for this instance. You will use it later in commands, for example to change the password.
- **What to type:** a short name of up to 32 lower-case letters, digits, `-` or `_`, starting with a letter, such as `pdi` or `acme-dev`. The name in brackets is a suggestion: press **Return** to take it.

#### Question 2 of 7 · Instance URL

On screen:

```
[2/7] Instance URL
Instance URL (https://<host>, no path)
```

- **What it is:** the address you open in your browser to reach ServiceNow.
- **What to type:** only the beginning, up to and including `.service-now.com`. Leave out everything after it.
- **Example:** if your browser shows `https://<your-instance>.service-now.com/now/nav/ui/home`, type `https://<your-instance>.service-now.com`. A slash at the very end does no harm: the wizard removes it and says `trailing slash removed`.

#### Question 3 of 7 · Environment

On screen:

```
[3/7] Environment
What is this instance?
  [1] pdi — your personal developer instance (devNNNNNN.service-now.com)
  [2] dev — a shared development instance
  [3] test — a test / UAT instance
  [4] prod — real users; the wizard saves it read-only
1
Environment → pdi
```

- **What it is:** what kind of instance this is. It decides which permissions the wizard proposes at question 7.
- **What to type:** the number of the matching line, then **Return**. On a PDI address (devNNNNNN.service-now.com) the pdi line ends in `· Enter picks this`: press **Return**, or type `1`. Choose honestly:

| Type | Choose it when |
|---|---|
| 1 (pdi) | It is your own free personal developer instance, usually devNNNNNN.service-now.com. |
| 2 (dev) | It is a development instance you share with your team. |
| 3 (test) | It is a test or UAT instance. |
| 4 (prod) | It has real users. The wizard saves it **read-only**: the Architect can read but cannot change anything there. |

Right after this question the screen shows your proxy settings, as below. You type nothing, and `unset` is normal.

```
network: HTTPS_PROXY=unset · NO_PROXY=unset · NODE_EXTRA_CA_CERTS=unset
```

Then the wizard checks that it can reach the address. If it cannot, the screen says `reachability: FAIL` with a remedy under it, and offers `[1] re-enter the URL`, `[2] retry` and `[3] abort (nothing is saved)`. Type the number and press **Return**. Return alone stops the wizard, and nothing is saved.

#### Question 4 of 7 · Authentication

On screen:

```
[4/7] Authentication
Authentication?
  [1] basic — username + password (recommended for PDI; no instance-side setup) · Enter picks this
  [2] oauth_ropc — OAuth password grant (legacy; needs client id + secret AND a user password;
                   instances can disable it)
1
Authentication → basic
```

- **What it is:** how the AI Architect signs in to ServiceNow.
- **What to type:** `1` (basic), or just press **Return**. Choose `2` only if your ServiceNow administrator gave you an OAuth client ID and secret and asked you to use them.

#### Question 5 of 7 · Credentials

On screen:

```
[5/7] Credentials
Username (a ServiceNow user on this instance — admin on a PDI) admin
Password (nothing is shown while you type):
```

- **What to type:** the user name and password you use to log in to this instance in the browser. On a PDI the user name is `admin`; elsewhere the account needs a role that may read users (`itil` or `admin`). If you chose `2` at question 4, the wizard then asks for the client ID and the client secret.
- **The password:** type it, or paste it with **Command+V**, then press **Return**. Nothing appears, not even dots. That is on purpose.
- **Where it goes:** it stays on this Mac, in your AI Architect folder. The installer never puts it into the chat with Claude.

#### Question 6 of 7 · Login check

On screen:

```
[6/7] Checking the login and what this account may do (read-only, a few seconds) …
[INFO] Querying ServiceNow table: sys_user
[INFO] Querying ServiceNow table: sys_user_has_role
[INFO] Querying ServiceNow table: sys_properties
... five more lines like these
```

- **What happens:** the installer signs in and reads a few tables to learn what your account may do. It changes nothing on the instance.
- **What to type:** nothing. The `[INFO]` lines are normal.
- **If the login is refused:** do not just try again: repeated failed logins can lock your ServiceNow account. First log in to the instance in your browser with the same user name and password. Then type `1` (the password again), `2` (another user name) or `3` (stop, nothing is saved) and press **Return**. After three tries the wizard ends: run `./bootstrap.sh` again, not the `instance add` command that the screen names, which skips the last steps of the install.
- **If a role is missing:** the screen says that the account `cannot read sys_user over REST`. The password is right, but the account needs a role that lets it read users (`itil` or `admin`). Press **Return** to stop, ask your ServiceNow administrator for the role, then run `./bootstrap.sh` again. If the account has such a role already, see the Basic authentication row in "If something goes wrong".
- **If it fails:** the message says why, and nothing has been saved. If the address is wrong, press **Control+C** and run `./bootstrap.sh` again. If the user name or password has a typo, stay in the wizard: it asks again, twice at most. If they are right (you can log in with them in the browser) and it still fails, see the Basic authentication row in "If something goes wrong".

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
                      npm i -g @servicenow/sdk
Enter = apply as shown · a number opens that flag · "preset <name>" switches · "?" explains
```

**What it is:** which kinds of changes the AI Architect may make on this instance. `[x]` means allowed and `[ ]` means not allowed. `probe: ok` means that your ServiceNow account can read the records behind that permission, not that it may change them: ServiceNow decides that at each change. For FLUENT it means that the ServiceNow SDK is installed on this Mac.

| Permission | What it allows |
|---|---|
| WRITE | Create, update and delete records: incidents, catalog items, users. Also install applications and plugins. To make an instance read-only, use the `read-only` preset: with only WRITE off, ATF still runs tests and NOW_ASSIST still starts agents when they are on. |
| CMDB_WRITE | Also write configuration items and their relationships in the CMDB: create, change, import, merge, retire or delete them. Needs WRITE. |
| SCRIPTING | Write Script Includes, Business Rules, Client Scripts, ACLs, UI Actions, Service Portal widgets and scheduled imports, and change update sets. Reading them is always allowed. Needs WRITE. Claude needs SCRIPTING too for every change that it captures in an update set, such as a new flow or field. Other configuration, such as a system property, needs only WRITE. |
| ATF | Create Automated Test Framework tests and their steps, which also needs WRITE, and run them. Reading tests and results is always allowed. |
| NOW_ASSIST | The Now Assist (generative AI) tools. Needs a Now Assist licence on the instance. |
| FLUENT | The ServiceNow SDK (Fluent) tools. Creating or building a project also needs WRITE. Needs the ServiceNow SDK, in the project that is built or installed for your user. If you do not use it, switch it off. |

Without the ServiceNow SDK, which is optional (see "Optional tools"), the FLUENT line recommends `off`, as above. Switch FLUENT off as shown below; you can switch it on later.

**To accept the list as it is,** press **Return**.

**To change one permission,** for example to switch FLUENT off:

1. Type its number, `6`, and press **Return**.
2. The screen shows `FLUENT:  [1] on (current)  [2] off — recommended: ServiceNow SDK not installed`. Type `2` and press **Return**.
3. The list comes back with `[ ] FLUENT`. Change others the same way, then press **Return** to apply.

**To choose a ready-made set,** type `preset`, a space and its name, then press **Return**:

| Preset | What is on | When |
|---|---|---|
| full | Everything | Proposed for pdi, dev and test instances. |
| pdi-developer | Everything except NOW_ASSIST and FLUENT | Building on a PDI, dev or test instance without the AI and SDK tools. |
| read-only | Nothing | Reviewing and designing against a real instance. The only choice for a prod instance. |
| custom | What you set by hand | Shown automatically after you change single permissions. |

> **The AI Architect always asks before it changes anything.** Even with every permission on, before each change on your instance it asks you a question of this form and waits for your answer: `About to <action> on instance "pdi" — write approved?` Permissions only say what it *may* ask for. When you have answered `write approved`, Claude shows a permission question of its own for the same change. It is expected: approve that one too.

On screen when it is saved:

```
Applying: preset custom — WRITE=on CMDB_WRITE=on SCRIPTING=on ATF=on NOW_ASSIST=on FLUENT=off
Saved instance "pdi" (pdi · basic · preset custom · default).
Probes: auth: ok · write: ok · cmdb_write: ok · scripting: ok · atf: ok · now_assist: ok
FLUENT: off.
Release: Australia (glide-australia-02-11-2026)
Saved to .local/instances.json in this folder — readable only by you (0600).
[B06/09] instance … ok (92 s)
```

The `Release:` line names the ServiceNow release of your instance. `not read` there is no fault: the account may not read it.

### 6e · The end of the install

On screen:

```
[B07/09] Claude settings … ok (0.3 s)
[B08/09] verify … ok (12 s)
[B09/09] summary … ok (4 s)
Health check (quick): 16 ok · 1 warn (E-31 the licence) · 0 fail · 26 more run with ./snowarch doctor
Mode: live — instance=pdi (pdi) preset=custom
Next: run `claude` in this folder: /Users/you/AI-Arch
      You will see one workspace-trust dialog — answer Yes.
      (If you are already inside Claude Code in this folder: exit it and start `claude` again.)
      In Claude, /mcp should show: servicenow ✔ connected · /snowarch status quotes the Mode line above.
... a short list of commands for changing settings later ...
you@MacBook-Air AI-Arch %
```

- **Health check:** `0 fail` is what matters. A `warn` or a `fail` names the check it comes from. `E-31 the licence` warns in the last days before the licence ends. With a licence that runs for longer, this line shows no warning. The example above comes from an install whose licence was on its last day.
- **Mode:** says live, with your instance label. If you chose design-only, it says design-only, and the verify line says `skipped (design-only)`.
- **Next:** names your folder. That is where you start Claude.

The line that ends in `%` comes back by itself; there is no key to press.

## Step 7 · Check your licence

Run:

```
./snowarch licence check
```

On screen (example):

```
Licence: ok · LIC-2026-0000 · until 2026-12-31
  valid until:  2026-12-31 (UTC, 43 days)
  revocation list: none held
  nothing is refused while the licence is in force
```

This example licence has 43 days left, so it says `ok`, and the health check at the end of the install shows no E-31 warning for it.

| First word | Meaning | What to do |
|---|---|---|
| ok | Everything works. | Nothing. |
| expiring | The last days before the end date. Everything still works. | Ask for a renewal; see "Licence renewal". |
| expired | The end date has passed. ServiceNow tools stop working, and the AI Architect writes no stories, designs or other documents. | Ask for a renewal. |
| missing | There is no .local/licence.json. | Repeat Step 5, then do as under this table. |
| invalid | The file is damaged or is not a licence. | Ask for a new copy of the file. |
| revoked | The licence was withdrawn. | Contact whoever gave it to you. |

If the first word was not `ok` or `expiring` when you ran the installer, it left out the instance wizard (6d) and the verify step. Once a new licence file is in place (Step 5 or "Licence renewal"), run `./bootstrap.sh` again: it runs them. If its plan shows Mode design-only, switch to live as in 6b.

A licence works through its end date, counted in UTC time. If the first line also says `design-only`, your licence covers design-only mode, and live mode refuses every ServiceNow tool: ask whoever gave you the licence for a live one, or switch with `./snowarch mode design`.

## Step 8 · Start the AI Architect

Always start it from inside your `AI-Arch` folder.

Run:

```
claude
```

1. If Claude asks you to sign in, do it as in Step 3. If it asks whether you trust this folder, answer **Yes**. It asks only the first time. Claude then shows lines that begin with `Mode:`, `Licence:` and `Docs on disk:`, which say how this folder is set up.
2. Type `/mcp` and press **Return**. Under *Project MCPs* you should see `servicenow` with a tick (in design-only mode it is shown as disabled, or not at all). Other lines come from your own Claude account and do not matter here. Press **Esc**.
3. Type `/snowarch status` and press **Return**. The first line should start with `Mode: live` and name your instance label and your permissions (in design-only mode it starts with `Mode: design-only`).
4. Ask a first question that only reads, for example *How many open incidents are there?* The AI Architect reads the answer from your instance and tells you what it read. In design-only mode, ask for example *How do assignment rules work for incidents?*

On screen after step 2 (example; the tick may look different):

```
Project MCPs (/Users/you/AI-Arch/.mcp.json)
✔   servicenow                  400 tools
```

On screen after step 3:

```
Mode: live — pdi (pdi) · preset custom · WRITE=on CMDB_WRITE=on SCRIPTING=on ATF=on NOW_ASSIST=on FLUENT=off · 400 tools (contract)
Licence: ok · LIC-2026-0000 · until 2026-12-31
Integrity: verified · v2.2.5 · 473 files
Engine: snowarch 2.2.5 · tag v2.2.5 · contract <12 characters>
Docs: vendor/ServiceNowDocs @ 91d41f3df03e (australia) · full
```

> **You are done.** The AI Architect is installed and licensed, and in live mode connected to your instance. The User Guide in your folder, `docs/USER-GUIDE.md`, shows how to work with it, with examples for analysts, architects and developers. Every command and setting is in `docs/AI-Architect-User-Guide.html`, which you open in your browser.

---

## Optional tools

The AI Architect works without them. Each one adds a feature.

Node.js does not update itself: it stays at the version of 2b. To move to a newer one later, follow 2b in the newest copy of this guide (after `./snowarch upgrade`, it is `docs/INSTALL-MACOS.md` in your AI-Arch folder; see "New releases"); do not repeat 2d, because its PATH line is already there.

| Tool | What it adds |
|---|---|
| ServiceNow SDK | The Fluent tools, which create and build projects with this SDK. They need the FLUENT permission (wizard question 7). |
| Microsoft Word | Opens and checks the Word documents the Architect writes. Usually installed by your company. |
| python3 | Makes the Word documents on a Mac. It is usually already there; its check is in 2e. |

### ServiceNow SDK

Run these in Terminal, in your AI-Arch folder, outside Claude.

Run:

```
npm install -g @servicenow/sdk
```

Run:

```
now-sdk --version
```

If npm stops with an error, leave the SDK out and keep FLUENT off, or ask for help (see "Asking for help"); do not use `sudo`, even if npm's message suggests it. If npm suggests a newer npm at the end, you can ignore it. If `now-sdk --version` answers `command not found`, see "If something goes wrong".

Then switch the FLUENT permission on, in your AI-Arch folder (use your own label in place of `pdi`), and restart Claude:

Run:

```
./snowarch instance set-flags pdi FLUENT=on
```

### Word documents (python3)

On a Mac the AI Architect makes its Word documents with python3. Its check is the fifth command of 2e, and the table there gives the version it needs. After the install, `./snowarch doctor` says the same on its *Capabilities* line: `docx yes (python3)`.

## Every day

1. Open Terminal: press **Command+Space**, type `Terminal`, press **Return**.
2. Go to your folder (see below).
3. Start the AI Architect (see below).

If you needed a setting for a company proxy or a company certificate, set it again in this window first, as in "If something goes wrong".

Run:

```
cd ~/AI-Arch
```

Run:

```
claude
```

Start `claude` in the `AI-Arch` folder itself. In the folder above it the AI Architect is not loaded; in a folder inside it, such as `clients/<name>`, only a part of it is, although its specialists can still appear. Before you type `claude`, the line must show `AI-Arch` before the `%`, as in Step 4. If you started it elsewhere, type `/exit`, run `cd ~/AI-Arch` and start `claude` again.

draw.io and LibreOffice (2f, 2g) need nothing from you here: the AI Architect starts them itself, in the background, when it makes a diagram or checks a Word document as a PDF.

## Change settings later

You never need to reinstall to change a setting. Run these in Terminal inside your `AI-Arch` folder, outside Claude. Afterwards, restart Claude: type `/exit`, then `claude`. Replace `pdi` with your own instance label.

**Change the password.** First change it in ServiceNow. Run:

```
./snowarch instance set-credentials pdi
```

It asks for the user name first, with the current one shortened in brackets: press Return to keep it. Then type the new password (nothing is shown) and press Return. It is saved only if the instance accepts it. If it does not, a line ends in `Attempt 2 of 3.` and waits. Do not type the password there: it would be shown on the screen. First log in with the new password in your browser (see question 6). Then press Return: it asks for the user name and the password again. To stop, type `n` and press Return: the old password stays saved.

**Switch to a ready-made permission set.** The last word is the set: `full`, `pdi-developer` or `read-only`. Run:

```
./snowarch instance set-preset pdi pdi-developer
```

It opens the permissions screen of question 7 with that set. Press Return to apply it, or type `q` and press Return to leave everything as it was.

**Switch single permissions on or off.** Write each permission as NAME=on or NAME=off. This example allows record changes, but none to the tables of the CMDB, whose names begin with `cmdb`. Run:

```
./snowarch instance set-flags pdi WRITE=on CMDB_WRITE=off
```

**Test the connection.** Run:

```
./snowarch instance test pdi
```

**See your instances.** Run:

```
./snowarch instance list
```

**Fix a wrong address.** Remove the instance, then add it again as described under "Add another instance". Run:

```
./snowarch instance remove pdi
```

It asks whether to remove the instance and its stored credentials; the question ends in `[y/N]`, so the default is no. Type `y` and press Return to remove it. Any other answer removes nothing.

**Add another instance.** It takes two windows: the one with Claude, and a second Terminal window for the password.

1. Inside Claude, type `/snowarch setup-instance`. It asks for a label and an address in the chat, then gives you one command to run in Terminal, where you type the password. Your password never passes through the chat. If Claude answers that this folder is in design-only mode, do what it says instead.
2. Leave Claude open and open a second Terminal window: in the menu bar choose **Shell › New Window**, or press **Command+N**.
3. In that window, run `cd ~/AI-Arch`, then the command. Type the user name and the password there. Then check the permissions as at question 7 and press **Return**.
4. If it asks `Make "<label>" the default instance for this checkout? [Y/n]`, type `n` unless new sessions should start on the new instance: Return alone means yes.
5. When that window says *Saved instance*, go back to the window with Claude and type `/snowarch setup-instance --resume`. If you already had an instance, the session stays on that one, and the `Mode:` line names it: the new one is saved all the same. To work on the new one, ask for it, for example *Switch to instance acme-dev*. When you start Claude again, it is on the default instance: read the name in its question before you answer `write approved`.

**Work without the instance for a while.** Design-only mode keeps your saved instance but stops using it. Run:

```
./snowarch mode design
```

Back to live mode. Run:

```
./snowarch mode live
```

**Run the full health check.** Run:

```
./snowarch doctor
```

## Licence renewal

When `licence check`, or the `Licence:` line that Claude shows when it starts, says `expiring`, ask whoever gave you the licence for a renewal. You receive a new file. Before you save it, move the licence file that is already in your Downloads folder (the one from Step 5), if it is still there, to the Trash. Then save the new file in Downloads, so that it is the only one there.

Go to your folder first. Run:

```
cd ~/AI-Arch
```

Copy the new file over the old one. It prints nothing when it works. Run:

```
cp ~/Downloads/LIC-*.json .local/licence.json
```

If it answers with an error, Downloads holds more than one licence file: keep only the new one, then run it again.

Check that the new licence is in place. Run:

```
./snowarch licence check
```

Its first word should now be `ok`, with your new end date after `until`. If it still shows the old date, the old file was copied: make sure Downloads holds only the new licence file, then run the copy again.

If the installer left out the instance wizard (6d) because no licence was in force, run `./bootstrap.sh` again now, as Step 7 says.

Then restart Claude (`/exit`, then `claude`): it reads the licence only when it starts.

> **After the end date** ServiceNow tools stop working, and the AI Architect writes no story, design or other document until a licence is in force again, in design-only mode too. These commands still work, so you can see what is wrong and fix it: `licence`, `doctor`, `status`, `version`, `upgrade`, `bootstrap` and `mode design`.

## New releases

Check whether a newer release is out. This changes nothing. Run:

```
./snowarch upgrade --check
```

Move to the newest release. Run:

```
./snowarch upgrade
```

It shows a plan first and asks `Proceed? [Y/n]`. Press Return, or type `y` and press Return, to accept it; any other answer changes nothing. Your instances and passwords are not touched. Restart Claude afterwards. The upgrade ends with the result of the health check and a line that begins with `Mode:`. If that line is missing, the last lines on the screen say why.

## If something goes wrong

| What you see | What to do |
|---|---|
| zsh: command not found: claude (in bash: claude: command not found) | Run the PATH command in Step 2d for your shell (Step 1), quit Terminal and open it again. |
| command not found for git, node, npm or now-sdk | Quit Terminal (Terminal › Quit Terminal) and open it again as in Step 1: programs installed in Step 2 are seen only by new windows. If it persists, run the PATH command of 2d for your shell, and for node and npm repeat 2b. For git, see 2a. |
| command not found: claude (or node, or npm) in a fresh window, after the PATH command of 2d | Your file may lack the line of 2d, or hold a broken one. Run `grep -n 'local/node/bin' ~/.zshrc` (bash: `grep -n 'local/node/bin' ~/.bash_profile`). If it prints nothing, run the PATH command of 2d again. If it prints a line that is not exactly the line of 2d, open the file with `open -e ~/.zshrc` (bash: `open -e ~/.bash_profile`), delete that line only and type nothing else, save the file, close it, run the PATH command of 2d, and open a fresh window as in 2e. If the line is right, the program itself is missing: repeat 2c for claude, or 2b for node and npm. |
| node does not start: bad CPU type in executable, or a message that it cannot run on this Mac | The Node.js file of this guide is for a Mac with Apple silicon. Run `uname -m` as in Step 1: if it does not answer `arm64`, this guide is not for this Mac; if About This Mac shows an Apple chip, see the Rosetta setting in Step 1. |
| snowarch: Node.js 20+ is required and was not found on PATH. (or: snowarch: Node.js 20+ is required; found v18.12.1.) | This window does not see the Node.js of 2b, or an older one comes first. Quit Terminal and open it again as in Step 1, go to your folder with `cd ~/AI-Arch` and run the command again. If it persists, repeat 2b and the PATH command of 2d, which puts the Node.js of 2b first. The line under it suggests brew: this guide does not use it. |
| The plan says Plan: Mode design-only (fixed — Node.js 20+ not found) · Docs full | The installer does not see the Node.js of 2b in this window, or finds an older one first (the node line above then says `too old`). Type `q` and press Return; nothing has been changed. Quit Terminal and open it again as in Step 1, go to your folder with `cd ~/AI-Arch` and run `./bootstrap.sh` again. If it says the same, repeat 2b and the PATH command of 2d, which puts the Node.js of 2b first. |
| A message suggests brew install … | Install that program as in Step 2 instead: Git in 2a, Node.js in 2b, draw.io in 2f, LibreOffice in 2g. |
| macOS asks for an administrator's name and password that you do not have | The one step that can need an administrator is Apple's Command Line Tools (2a): click Cancel and ask your IT team. Nothing else in this guide asks for a password: if something else does, click Cancel and ask for help (see "Asking for help"). |
| zsh: permission denied: /Users/you/.zshrc (in bash: bash: /Users/you/.bash_profile: Permission denied) when you add a PATH line | Your account cannot write to that file, and nothing was saved. Run `ls -l ~/.zshrc` (bash: `ls -l ~/.bash_profile`): the third word is the file's owner. If it is you, make the file writable with `chmod u+w ~/.zshrc` (bash: `chmod u+w ~/.bash_profile`) and run the PATH command again. If it is another account, such as root, ask your IT team. |
| ERROR: draw.io Desktop not found | Repeat 2f from the copy, and check that the `ls` command answers with the path. |
| ERROR: LibreOffice (soffice) not found, with a suggestion to use brew | Repeat 2g from the copy, and check that its last command answers with a version. |
| macOS says that draw.io or LibreOffice cannot be opened, or cannot be checked | Do not override it. Move that program to the Trash, from the Applications folder in your home folder, then repeat 2f or 2g from its download command. If macOS still refuses it, ask for help (see "Asking for help") and say what macOS showed. |
| curl: (2) no URL specified, followed by a message that names the address, such as zsh: no such file or directory: https://… | The command broke into two lines when it was pasted, so curl got no address, and nothing was downloaded. Copy the whole grey box again with its Copy button, which copies it as one line, and paste it once. |
| A download in Step 2 stops with curl: (22) The requested URL returned error: 404 | The file is not at that address. Check that you copied the whole line and run it again. If it still fails, send what it printed and say which download it was (see "Asking for help"). |
| shasum, tar or hdiutil attach answers No such file or directory | The download before it did not finish, or did not happen. Run that step's download command again, wait until the table of numbers reaches 100 and the line that ends in `%` comes back, then go on from the line after the download command. |
| hdiutil: attach failed - image not recognized | The file is not the disk image: the download is incomplete, or a web page was saved in its place. Run the download command of that step again, then its attach command. |
| cp: …/mnt-drawio/draw.io.app: No such file or directory (or …/mnt-libreoffice/LibreOffice.app) | The disk image is not open: the attach command before it failed or was skipped. Run the attach command of that step again, then the copy. |
| hdiutil: detach failed - No such file or directory | The disk image was not open, so there is nothing to close. Go on. |
| dyld: Symbol not found, dyld: cannot load or Abort trap: 6, while Claude Code installs or when node runs | That program does not run on this Mac's version of macOS. Check your version in About This Mac: this guide needs 13.5 or later. Update macOS through Software Update; on a company Mac, ask your IT team. |
| bash: line 1: syntax error near unexpected token '<', or HTML text such as <!DOCTYPE html>, while Claude Code installs | The install address returned a web page instead of the installer. If the text says App unavailable in region, Claude Code is not available in your country. Otherwise wait a few minutes and run the command of 2c again; behind a company proxy, see the proxy row. |
| warning: refs/tags/... is not a commit! | Harmless. Continue. |
| A line in the installer's check (Step 6a) is not ok | A FAIL line says what to do: do it, then run ./bootstrap.sh again; it continues where it stopped. A WARN line does not stop the installer; see 6a. |
| `FAIL B02` while the installer downloads the documentation (6c) | If the line speaks of a proxy or of TLS, see the proxy row or the certificate row. Otherwise run ./bootstrap.sh again. If it stops at B02 once more, remove what a cut-off download left: in Finder, choose Go › Home, open `AI-Arch`, then `vendor`, and move the folder `ServiceNowDocs` to the Trash. Then run ./bootstrap.sh again: it downloads the documentation from the start. |
| `FAIL B04` with `registry.npmjs.org` in the message | Live mode also downloads from that address, which the check of 6a does not test. Ask your IT team to open it, then run ./bootstrap.sh again. |
| `FAIL B06`: you stopped the wizard, the wizard did not save an instance, or the wizard probe exited 3 | Nothing is broken: you stopped the wizard, the instance refused the login or did not answer, or the network was away for a moment. Run ./bootstrap.sh again when you are ready, not the command that the screen names (`instance add` or `npm ci`): that one does not finish the install. |
| no such file or directory for ./bootstrap.sh or ./snowarch | This window is not in your AI-Arch folder. Run `cd ~/AI-Arch`, then the command again. |
| github.com or another download site cannot be reached, a message says cannot reach proxy … (HTTPS_PROXY) or names a proxy and 407, the installer says no route to github.com although github.com opens in your browser, or you are behind a company proxy | Ask your IT team for the proxy address. In the window, run `export HTTPS_PROXY=http://proxy.example.com:8080` with that address in place of the example, then run the command that failed again. If the proxy asks for a user name and password, put them in the address: `http://<user>:<password>@<proxy-host>:<port>`, with every sign in them that is not a letter or a digit written as its percent code (`%40` for `@`). The installer then warns that the proxy asks for a sign-in: carry on. If the proxy refuses them although they are right, ask your IT team to let github.com, registry.npmjs.org and your instance through without a sign-in. |
| SSL certificate problem, unable to get local issuer certificate, TLS interception detected or TLS_CA_UNTRUSTED | Usually your company inspects internet traffic, and the program does not trust the company's certificate yet. If the message comes from ./bootstrap.sh, ./snowarch or the AI Architect, run `export NODE_USE_SYSTEM_CA=1` in the window, then the command again: Node.js then also trusts the certificates that your Mac trusts. If that does not help, or if the message comes from a download or from git, show it to your IT team, ask for the company's root certificate as a PEM file, and run the line for the program that failed, with the path of that file after the `=` (drag the file from Finder into the window, and Terminal writes the path), then its command again: `export CURL_CA_BUNDLE=` for a download of Step 2, `export GIT_SSL_CAINFO=` for git (Step 4, 6c, upgrades), `export NODE_EXTRA_CA_CERTS=` for ./bootstrap.sh, ./snowarch and claude. Never switch certificate checks off. |
| The login check (question 6) fails | Log in to the instance in your browser with the same user name and password before you try again: repeated failed logins can lock the account. If you only mistyped one of them, stay in the wizard: it asks again, twice at most. If the screen says that the account cannot read `sys_user`, the password is right: ask the instance's administrator for a role that may read users (itil or admin). Then press Control+C and run ./bootstrap.sh again; if you were adding another instance, run the command that Claude gave you instead. |
| The login check (question 6) says `AUTHENTICATION_FAILED — The instance rejected the credentials — wrong, expired, or the account is locked`, or `./snowarch instance test pdi` says `auth: auth failed`, although you can log in to the instance in the browser with the same user name and password (Basic authentication restriction) | Do not retype the password; it is right. The instance blocks Basic authentication for API calls unless the account is allowed (ServiceNow's Basic authentication restriction). Ask the instance's administrator to allow your account: **All › Basic Auth Restriction › Properties**, table **Identified Users**, decision **Maintain current login — Basic Auth API and UI login allowed**. This gives your account the role `snc_basic_auth_api_access`; the administrator needs the `security_admin` role to change it. Do not ask for **Convert to web service access only account**: it blocks your own login in the browser. Then, in the wizard, press Control+C and start it again with the command that you used: `./bootstrap.sh` during the installation, the `instance add` command for a further instance. If it was `instance test` that failed, run it again. The other way: the administrator gives you an OAuth client ID and secret, and you choose `2` at question 4. |
| WARN STORE_IN_CLOUD_SYNC_FOLDER, or: this checkout is inside a cloud-synced folder | Your AI-Arch folder is inside iCloud Drive, OneDrive, Dropbox, Google Drive or another sync folder, or in Desktop or Documents while iCloud copies those two, and your password file would be copied with it. At the wizard's question, press Return to stop; nothing is saved, and the FAIL B06 that follows is no fault. Then download the AI Architect again into your home folder as in Step 4, and copy your licence again (Step 5). If you have already worked in the old folder, copy these from it as well, before Step 6: the folder `clients`; from `.local` only `licence.json`, `instances.json` and the files that begin with `audit.jsonl`; from `.claude` the file `settings.local.json`. In Finder, Shift+Command+. (full stop) shows `.local` and `.claude`. When the new folder works, move the old one to the Trash: a password that you saved is still in it. |
| `FAIL B08: timed out after 15 s`, with `Remedy: none recorded` under it | The instance answered too slowly: most often a developer instance (PDI) was asleep, or the network or VPN is slow. Open the instance in a browser, sign in and wait for its home page. Then run `./bootstrap.sh` again: it continues at B08. If B08 fails again, run `open .local/logs`, which opens the folder with the logs, and send the newest file in it with your message (see "Asking for help"). |
| `WARN B08: "pdi" did not answer in time. The installation is complete.` | Nothing has to be installed again. A developer instance (PDI) that was asleep wakes when you sign in at developer.servicenow.com and needs a minute or two: open it in a browser, sign in and wait for its home page. Then run `./snowarch instance test pdi` with your label, the name in the message, in place of `pdi`. When it says `auth: ok`, the instance answers. When the message also says "or the proxy did not connect", check the address of your company's proxy as well. |
| `FAIL B08: the server did not finish starting within 165 s on this computer.` | The computer was too busy. Close other programs, then run `./bootstrap.sh` again: it continues at B08, and nothing is installed again. If B08 fails again, run `open .local/logs`, which opens the folder with the logs, and send the newest file in it with your message (see "Asking for help"). |
| Operation not permitted, or no matches found although the licence file is in Downloads, when a command reads your Downloads folder | Terminal is not allowed into Downloads. Allow it as described in Step 5b, then quit and reopen Terminal. |
| /mcp shows no servicenow line | Claude was started outside your folder, or the folder is in design-only mode, where there is no such line. Type /exit, go to your folder with `cd ~/AI-Arch` and run `./snowarch status`. If its first line says design-only and you want the instance, run `./snowarch mode live`. Then follow "Every day". |
| The licence says expired or missing | See "Licence renewal"; if it says missing, repeat Step 5. Then do as under the table of Step 7. |
| A question you did not expect | Press Control+C, never Return. Then paste one command at a time. |

Setting a company proxy for the current window (replace the address with the one from your IT team). Run:

```
export HTTPS_PROXY=http://proxy.example.com:8080
```

Change the address before you press Return (see "How to use this guide"). This lasts only as long as this window, and so do the certificate settings of the table: set them again in every new window, before the installer and before `claude`. If you pressed Return too soon, quit Terminal, open it again and set it once more.

Reloading PATH in the current window instead of opening a new one. Run only the one for your shell (Step 1):

**zsh**. Run:

```
source ~/.zshrc
```

**bash**. Run:

```
source ~/.bash_profile
```

### Asking for help

Run these two commands in your folder and copy their full output into your message: select it with the mouse, from the command down to the line that ends in `%`, then press **Command+C**. Neither shows your password or your instance address. Before Step 4 there is no folder yet: then send what the last command printed instead.

The second command also shows your instance labels and can show the paths of other project folders, which can name your clients. Read its output before you send it, or send the output of `./snowarch doctor --json` instead, which shows neither. If the instance refuses your saved password (`AUTHENTICATION_FAILED`), add `--no-network`: without it, each run is one more failed login (see question 6).

Run:

```
./snowarch version
```

Run:

```
./snowarch doctor
```

## Uninstall

> **Copy your work out first.** The designs, stories and documents that the AI Architect wrote for you are in the folder `clients` inside `AI-Arch`: when you delete `AI-Arch`, they are gone too. Copy `clients`, and anything else you want to keep, to another folder before you start.

1. In your folder, switch the AI Architect off. This is always safe (command below).
2. Quit Claude (`/exit`) and Terminal. Then, in Finder, choose **Go › Home** in the menu bar and move the folder `AI-Arch` to the Trash. Your saved password goes with it, and is gone for good once the Trash is emptied.
3. If you ever made the folder `~/.config/snowarch` (this guide does not), delete it too.
4. If you also want the programs of Step 2 gone: in Finder, choose **Go › Go to Folder…** (Shift+Command+G), type `~/Applications`, press Return and move **draw.io** and **LibreOffice** to the Trash. If you installed with an older version of this guide, do the same for `~/.local/bin`: move the two small files `drawio` and `soffice` to the Trash. Then for `~/.local`: move the folder `node` to the Trash. Move the folder `snowarch-dl` of your home folder to the Trash too, if it is still there. The PATH line that 2d added to `.zshrc` (or `.bash_profile`) can stay: it does no harm. Claude Code and Git have their own uninstall instructions, which this guide does not repeat.

Run:

```
./snowarch mode design
```

The programs from Step 2 stay on your Mac unless you remove them as in step 4. They do not need the AI Architect.

## Your data and safety

- Your ServiceNow password is stored only in `.local/instances.json` inside your AI Architect folder. The AI Architect's own commands never send it into the chat, but Claude can open the files of this folder: never ask Claude to read, check or correct that file. Use the commands of "Change settings later" instead. Nobody helping you needs the password, so never send that file.
- The installer makes that file, and the folder `.local` around it, readable only by your account (file mode 0600, folder mode 0700). An administrator of this Mac, such as your IT team, can still read it. `./snowarch doctor` checks it (check SV-02); `./snowarch doctor --fix` repairs it after showing what it will change. A sync tool such as iCloud Drive can still copy it (see Step 4).
- The AI Architect asks *write approved?* before every change on your instance, and a prod instance is saved read-only.
- Your licence file is issued to you. Do not share it.

## What has not been tested

This guide was written from the AI Architect's own code and from its automatic tests on macOS, not from a person's install on a Mac. Since then a person has run Step 1 and Step 2 on a Mac (the record is at the end of this page). These things in it rest on something other than a run:

- **The whole install on a Mac, from start to end.** Steps 3 to 8 have not yet run on a Mac. The automatic tests on macOS run the installer in design-only mode only, with the plan accepted in advance, and without the Claude Code checks. So the screens of the plan keys (6b), the end of 6c, 6d, 6e, Step 7 and Step 8 come from the code and from our Windows test, not from a Mac.
- **macOS 13.5 to 15.** The automatic tests run on a Mac with macOS 26.
- **The window of Apple's Command Line Tools (2a), Claude Code's first screens (Step 3) and macOS's question about the Downloads folder (5b).** They are described in general terms.
- **The programs in your home folder (2b, 2f, 2g):** the Node.js archive, and draw.io and LibreOffice copied from their disk images with `hdiutil` and `cp`. These commands ran without a password on an administrator account of the AI Architect's authors, and again, as a Standard user without administrator rights, on a company MacBook (the record is at the end of this page). A first start of draw.io or LibreOffice on a Mac that followed this guide has not been seen; macOS should ask nothing then.
- **The Rosetta setting of Terminal** (Step 1): the place and the name of the setting are described from where macOS usually keeps it.
- **A folder name with a space in it, a folder on a network drive, and a folder that iCloud Drive or another sync tool manages** (Step 4).
- **The settings for a company certificate and for a proxy with a sign-in, and the repair after `FAIL B02`** ("If something goes wrong"): they come from the documentation of the programs and from the AI Architect's code, not from a run.
- **What the screens say after the licence has ended** (Step 7).

If you meet a difference, `./snowarch version` and `./snowarch doctor` (see "Asking for help") are what to send.

---

Not yet tested end to end on a Mac. Step 1 and Step 2 were run on 19 November 2026 by a person on a company MacBook with Apple silicon, as a Standard user without administrator rights: 2b, 2c, 2d, 2f and 2g asked for no password, and the draw.io and LibreOffice checksums matched the ones in this guide. That run installed Node.js 26.13.1, Claude Code 2.1.328, draw.io 32.7.4, LibreOffice 26.8.3.1, Git 2.50.1 (Apple Git-155) and python3 3.9.6. The last commands of 2f and 2g have become shorter since that run. Steps 3 to 8 have not yet run on a Mac: they were written on 18 November 2026 from the AI Architect's code and from its automatic macOS tests of that day (macOS 26.7.2 on Apple silicon). This guide installs Git from Apple's Command Line Tools, Node.js 26.13.1, Claude Code from its official installer, draw.io 32.7.4, LibreOffice 26.8.3, and the AI Architect release that Step 4 names.
