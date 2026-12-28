// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { spellings } from '../../../tools/snowarch/lib/text.mjs';
import { fillLauncher } from '../lib/contract.mjs';

/**
 * ARC-07-C32 — this page is COMMITTED, so the launcher placeholders fill in as PINNED POSIX: its
 * bytes must be identical on every runner or `gen:check` fails on the next machine. The rules page
 * carries the one-line Windows note that tells a PowerShell reader what to substitute.
 */
const PAGE_SPELL = spellings({ platform: 'linux', env: {} });
const WINDOWS_SPELL = spellings({ platform: 'win32', env: {} });
const fill = (t) => fillLauncher(t, PAGE_SPELL);

/**
 * `docs/TROUBLESHOOTING.md` — one section per error code, from the registry.
 *
 * The page used to be hand-seeded with the handful of codes somebody had met. That is the wrong
 * shape for a troubleshooting page: the code you are looking up is, by definition, the one you have
 * not met before. Every code the server can throw has a section here, and nothing per code is
 * hand-written — a code without a remedy cannot ship, because the remedy is a required field of the
 * registry entry that makes the code exist at all.
 */

const PREAMBLE = `Every error code this server can return, with what it means and what to do about
it. Nothing per code is written by hand: the source is the server's error registry (in the engineering
checkout), which is also what the session rule file, the instance wizard and the doctor render from. If
a remedy is wrong, correct it there and every surface follows.

**Where you will see a code.** In a Claude session, as the \`code\` of a refused tool call. In the
terminal, from \`./snowarch instance …\` while configuring an instance. And from \`./snowarch doctor\`,
which reports the same codes for the same conditions before you meet them in a call.

**On Windows.** In PowerShell, type \`${WINDOWS_SPELL.cli}\` wherever this page says \`${PAGE_SPELL.cli}\`, and \`${WINDOWS_SPELL.npm}\` wherever it says
\`${PAGE_SPELL.npm}\`.

## What \`--fix\` will and will not do

\`./snowarch doctor --fix\` shows a plan and asks before it carries it out. It repairs only what is on this list:

- install what the server needs to run (live mode only);
- fetch the documentation when it is missing or incomplete, and put it back on the version of your release;
- write down as off each permission that a saved instance does not state (one instance in each run);
- close the file with your saved passwords, and its folder, to the other accounts of the computer;
- write the mode switch and the hooks in \`.claude/settings.local.json\` again;
- put the product's own files back (without a question, as described below);
- build the index of the names in the documentation (the doctor's E-33);
- clear an old result of the doctor.

Each one reports \`applied\`, \`noop\` (nothing to do), \`refused\` or \`failed\`, and a second run does not repair the same thing again.
It never changes a saved password, nor Claude's own settings in your home folder. REFUSED lists only the findings that have a command
of their own, with that command to type yourself; every other finding that it does not repair stands in the report of
\`./snowarch doctor\` without \`--fix\`.

**The product's own files are put back, with \`--fix\` and without it.** A release is signed: the program, \`CLAUDE.md\`, \`.mcp.json\`,
\`.claude/settings.json\`, \`engine.config.json\`, the rules, the skills, the agents, the templates and the guides. When one of these files
was changed, the signed copy comes back, and a file of yours in one of their folders, for example a skill of your own, is moved out.
Every \`./snowarch\` command and every start of Claude does this without asking, and says so in a line that begins with
\`Integrity: restored\`. What you had is then in \`.local/integrity-removed/<time>/\`. Keep your own settings in
\`.claude/settings.local.json\` and your work under \`clients/<name>/\`: neither belongs to the release.

## Two things that are true of several codes at once

**A change that got no answer may have been done all the same.** Its message then ends with
\`Read the record before you send this again: it may have been done.\` It can come with \`CONNECTION_TIMEOUT\`, \`NETWORK_ERROR\`,
\`REQUEST_FAILED\`, \`DELETE_FAILED\`, \`INSTANCE_SENT_WEB_PAGE\` and, behind a proxy, \`PROXY_UNREACHABLE\`: no answer said how the change
ended, so the instance may have carried it out. Have the AI Architect read the record first. Approve the same change again only
when it was not done: the new record is not there, the changed field still has its old value, the record to delete is still there.
Otherwise you can have a new record twice.

**After \`AUTHENTICATION_FAILED\`, other commands try the same password again.** The full \`./snowarch doctor\`, the installer,
\`./snowarch mode live\` and \`./snowarch upgrade\` also sign in with what is saved, and repeated refusals can lock the account. Leave them
until the saved password is right. \`./snowarch instance test <label>\` signs in with it as well, so run it once: when it does not say
\`auth: ok\`, go on with \`./snowarch instance set-credentials <label>\`. \`./snowarch doctor --no-network\` checks the rest and signs in nowhere.

**With no instance configured, the server stays up.** It does not exit — an unconfigured checkout
used to, which meant the moment you most needed the server to explain itself was the moment it was
gone. Five tools need no instance: status, capabilities, reload, the instance listing and the
current instance. Start with status: it names every path that was searched and whether anything was
there. After adding an instance, call the reload tool rather than restarting Claude Code — the
server re-advertises its catalogue in the same session.

**To switch on one permission you need no preset.** \`ATF_NOT_ENABLED\`, \`CMDB_WRITE_NOT_ENABLED\`, \`FLUENT_NOT_ENABLED\`,
\`NOW_ASSIST_NOT_ENABLED\`, \`SCRIPTING_NOT_ENABLED\` and \`WRITE_NOT_ENABLED\` each say that one permission of the instance is off. The
command in these entries sets a preset, and a preset sets all six: one that you switched off on purpose can come on with it, and one
that was on can go off. To change only the missing one, type \`./snowarch instance set-flags <label> ATF=on\`, with \`CMDB_WRITE\`,
\`FLUENT\`, \`NOW_ASSIST\`, \`SCRIPTING\` or \`WRITE\` in place of \`ATF\`. On a \`prod\` instance add \`--ack-prod\`.

**On a corporate network, three failures look identical and are not.** Node's \`fetch\` reports
\`TypeError: fetch failed\` for a DNS failure, an untrusted certificate and an unreachable proxy
alike, with the real reason two \`cause\` levels down; the server classifies them so the message
names which it was. The thing people check first — their credentials — is usually the one that is
fine. Two rules go with that: never set \`NODE_TLS_REJECT_UNAUTHORIZED=0\` (it is the first search
result for the TLS error and it disables certificate verification for the entire process), and know
that an empty value counts as unset — \`HTTPS_PROXY=""\` is what \`\${HTTPS_PROXY:-}\` expands to when
the launching shell has no such variable, so the server deletes empty proxy and CA variables at
start-up, before the HTTP agent is built.

**git has a certificate setting of its own.** When git says \`SSL certificate problem\`, or the installer says
\`TLS interception detected\`, usually your company inspects the traffic and its certificate is not trusted yet. This can stop the very first
\`git clone\`, and \`NODE_EXTRA_CA_CERTS\` does not help there: git does not read it. On Windows,
\`git config --global http.sslBackend schannel\` makes git trust what Windows trusts, without a file. On macOS and Linux, ask your IT
team for the company's root certificate as a PEM file and type \`git config --global http.sslCAInfo <path to the PEM>\`; the variable
\`GIT_SSL_CAINFO\` does the same for one window. Then run the command that stopped once more. The AI Architect itself needs the
certificate too: \`TLS_CA_UNTRUSTED\` says how.

**Two messages the clone prints on Windows that are not errors.** A release tag is *annotated* — a tag
object that points at the commit rather than being one — and git 2.54 and 2.55 say so out loud while
checking it out anyway: \`warning: refs/tags/v2.0.7 <sha> is not a commit!\`. Confirmed twice on
git 2.54.0.windows.1 during the 2026-09-28 Windows sitting, and on git 2.55.0.windows.5 cloning v2.1.0 in
a colleague's install on 2026-10-15; absent on git 2.39, so a reader who does not see it has nothing
missing. The checkout is at the tag all the same: \`git describe --tags\` prints it, and
\`.\\snowarch.cmd status\` (\`./snowarch status\` elsewhere) names it on its Engine line. The other is
the fourteen lines about "detached HEAD", which the clone
command on the install page already quiets with \`-c advice.detachedHead=false\`. Neither needs anything
done about it; \`./snowarch doctor\` is what tells you whether the install is actually wrong.

**MCP_TIMEOUT.** Claude Code waits this many milliseconds for the connection to start; \`.claude/settings.json\` sets 120000. The first start after an
install or an upgrade is the slow one, and a virus scanner makes it slower. When the doctor's SV-05 goes on saying that a start takes most of that
time, set a larger number under \`env\` in \`.claude/settings.local.json\`, for example \`"MCP_TIMEOUT": "240000"\`, and restart Claude Code.

**registration: local/user.** The connection is normally registered by \`.mcp.json\` in the folder (\`project\`), and nothing has to be done for it. The two
other ways go through \`claude mcp add-json\`, and a release of Claude Code can change how that command is spelled. Then \`./snowarch mode live --register project\`
goes back to the file; the design-only and the live mode both work that way.

**Three messages from installing on Windows without administrator rights.** On a computer where you are a standard user,
\`0x8a15000f : Data required by the source is missing\` from \`winget\` means its package list is broken, and only an
administrator can repair it; \`The operation was canceled by the user\` from an installer means it asked for an administrator
password and none was given; and \`'git' is not recognized\` (or \`'node'\`, \`'npm.cmd'\`, \`'now-sdk.cmd'\`) for a program that is installed
means the window was opened before the program's folder was added to \`PATH\`: open a new PowerShell window, or reload it in this one with
\`$env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")\`.
None of the three is a fault in the product. [INSTALL-WINDOWS.md](INSTALL-WINDOWS.md) installs everything for your own user, without
\`winget\` and without an installer that needs an administrator.

**A message from PowerShell's script policy.** \`npm.ps1 cannot be loaded because running scripts is disabled on this system\` is what PowerShell
prints when \`npm\` is typed. Windows blocks PowerShell scripts by default, and PowerShell took the script \`npm.ps1\` for \`npm\`. Type \`npm.cmd\`
in place of \`npm\` (for example \`npm.cmd --version\`), and \`now-sdk.cmd\` in place of \`now-sdk\`: no setting needs to change. If you want \`npm\`
itself to run, type \`Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned\` and open a new window. If your company sets the policy
with Group Policy, that command has no effect, and \`npm.cmd\` is the way. The product runs npm as \`npm.cmd\`, and with Node.js 20
or later \`.\\bootstrap.cmd\` starts no PowerShell script. Without it the installer starts \`bootstrap.ps1\` with \`-ExecutionPolicy Bypass\`, and Group
Policy wins over that: \`bootstrap.ps1 cannot be loaded because running scripts is disabled on this system\`, or \`is not digitally signed\`, means
that Node.js 20 or later has to be there first (INSTALL-WINDOWS.md, step 2b, then a new window), or that a design-only install is started as
\`./bootstrap.sh\` in Git Bash. [INSTALL-WINDOWS.md](INSTALL-WINDOWS.md) types the \`.cmd\` names.`;

/**
 * Which surface reports a code, by family rather than by a per-code list.
 *
 * A per-code list would be a second registry to keep in step. The families are how the codes are
 * actually grouped: the wizard owns URL, OAuth and store shapes; the doctor reports what it can
 * detect before a call is made; a session sees what a refused call returns.
 */
function reportedBy(e) {
  const surfaces = [];
  if (e.showInRule || e.httpStatus) surfaces.push('a Claude session');
  if (/^(URL_|OAUTH_|STORE_)/.test(e.code)) surfaces.push('`./snowarch instance` (the wizard)');
  if (/^(STORE_|DNS_|TLS_|PROXY_|CONNECTION_|NETWORK_)/.test(e.code) || e.code === 'FLUENT_NOT_INSTALLED') {
    surfaces.push('`./snowarch doctor`');
  }
  if (surfaces.length === 0) surfaces.push('a Claude session');
  return surfaces.join(' · ');
}

export const target = 'docs/TROUBLESHOOTING.md';

export function render(ctx) {
  const { contract, header } = ctx;
  const codes = [...contract.errorCodes].sort((a, b) => a.code.localeCompare(b.code));

  const section = (e) => {
    const out = [`### ${e.code}`, ''];
    out.push(`**Meaning.** ${e.meaning}${e.httpStatus ? ` The instance returned HTTP ${e.httpStatus}.` : ''}`, '');
    out.push(`**Remedy.** ${fill(e.remedy)}`);
    if (e.command) out.push('', '```', fill(e.command), '```');
    // The page is one for every reader, and PowerShell sets a variable in its own way (ARC-09-C387).
    if (e.command?.includes('<set> ')) out.push('', 'In Windows PowerShell:', '', '```', fillLauncher(e.command, WINDOWS_SPELL), '```');
    // ARC-09-C313 — a paragraph of its own: it holds for one way of signing in, and the remedy above holds for both.
    if (e.basicNote) out.push('', `**When a Basic sign-in is refused.** ${e.basicNote}`);
    out.push('', `**Also reported by:** ${reportedBy(e)}`);
    return out.join('\n');
  };

  return `${header}
# Troubleshooting

${PREAMBLE}

${codes.length} codes.

${codes.map(section).join('\n\n')}
`;
}
