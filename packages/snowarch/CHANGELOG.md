# Changelog

All notable changes to this project are documented here. This project adheres to
[Semantic Versioning](https://semver.org).

## Unreleased

**A store that cannot be read is never replaced (ARC-09-C307).** `openStoreForWrite(path)` in `store/index.ts` is what a writer starts from: `new` for a path with nothing at it (`lstat` says ENOENT, and nothing else counts as nothing),
`loaded` for a store that loads, `refused` with the loader's own error for anything else. `instance add` (and `--replace`, the wizard, `addInstance`) and `instance import --from-legacy` start from it and refuse with exit 1
before they ask, probe or write; `storeRefusalLines` (`cli/instance.ts`) words the refusal. `loadStore`'s `STORE_UNREADABLE` message is content-free: `<path> is not valid JSON` or `<path> cannot be read (<errno code>)`, not the
parser's own text (which quotes the file) or the system's (which has the absolute path). So is `STORE_SCHEMA_INVALID` (`parseStore`, `store/schema.ts`): zod's two sentences that quote the file (`Invalid enum value … received '<value>'`
and `Unrecognized key(s) in object: '<name>'`) are given a contextual error map that leaves the value and the name out, and `issuePath` prints a record's key only when it is an instance label (and `<key>` for any other name the file chose;
a field name the schema knows stays). `store/refusal.ts` (it imports nothing, for the installer) exports `NEWER_STORE_CODE` besides `storeRefusalWords`, and the error registry's `STORE_UNREADABLE` entry covers both forms of the error and the
remedy that goes with them, so `dist/contract.json`, its pin and the generated pages moved. Nothing else in the package changed.

**Every refusal of a store says what to do for its class (ARC-09-C316).** `store/refusal.ts` (it imports nothing) holds the words: `storeRefusalLine2` for the commands, and `storeRefusalWords`, which takes a fourth argument, `{ reason, errno, platform }`, for the installer. `StoreError` carries `reason` (`not-json` or `cannot-read`) and, for a failed read, `errno`: `loadStore` and `openStoreForWrite` set them, and the second line is chosen by them and never by the loader's sentence. A read that failed with `EACCES` or `EPERM` is told the permission fix (on Windows, no POSIX command), one that failed otherwise (`EISDIR`, `ENOENT`) is not told to `chmod`. `storeRefusalLines` (`cli/instance.ts`) takes the platform and the launcher the run is for, and `openStore`, which `list`, `test`, `set-credentials`, `set-preset`, `set-flags`, `set-default` and `remove` open the store with, prints it, with `Nothing saved`, or `Nothing listed` for `list` and `Nothing changed` for `test` (exit 2 and the first line unchanged). `StoreIo` (`cli/store-command.ts`) takes `platform` and `env`; `StoreMigrationError` carries `ofStore`, `reason` and `errno`, and `migrateStore` reads the file inside its `try`, so a read that fails is `STORE_UNREADABLE` with the loader's sentence and not the system's; `store migrate` prints the second line when it is the store that is wrong. `shellClause` (`store/paths.ts`) renders `shellRemedy` as a clause. The registry's remedies for `STORE_UNREADABLE` and `STORE_SCHEMA_INVALID` changed, so `dist/contract.json`, its pin and the generated pages moved.

**Two instance messages say what the loader does (ARC-09-C308).** `store/start.ts` (new, no zod) holds the rule for which instance a new session starts on: `startInstance` (the store's default when it loads,
else the first instance, in the store's order, that loads, else nothing), `entryLoads` (the loader's refusal of a production instance raised without the acknowledgement, without building a client) and
`startOfStore`. `servicenow/instances.ts`'s `load()` asks it, and so do `instance set-default` and `instance remove`, whose messages (`defaultChanged` and `WAS_DEFAULT` in `cli/instance.ts`) take what a new
session starts on as a second argument and say it. The loader's behaviour did not change. Nothing else in the package changed.

**The doctor's instances say which one the server is on (ARC-09-C309).** `readStoreSummaries` (`store/label.ts`) reports `loads` for each entry (the loader's refusal rule, from `store/start.ts`, over fields that
hold no credential; `null` when this build cannot tell, as for a preset it does not know), and the server doctor's `instances` entries carry `active` (`doctorInstances()` in `doctor/index.ts`, from the manager's own `listAll()`), so that the engine's Mode line can name the instance a
new session starts on. Nothing else in the package changed.

**A tool that installs a batch of applications (ARC-09-C312).** `snow_deploy_app_batch_install` (`tools/app-install.ts`, registered in `tools/deployment.ts`) is the 400th
tool: `write` gate, `mutates: true`, `table: sys_batch_install_plan`. `ServiceNowClient.callCicd` takes an optional JSON body (its POSTs had none), and `tools/atf-cicd.ts`
exports what both CI/CD tools share: `followProgress` (the poll, which `runSuite` now calls, with its behaviour unchanged), `classifyCicd` (the classes of refusal, which
the ATF messages now read from) and the status readers. The contract grows by the one tool, so `dist/contract.json`, its engine pin and the generated pages move.

**A tool reports what was done and nothing else (ARC-09-C333 to C335, C342).** `[Unsupported]` tools live in
`tools/not-over-rest.ts`, each with the way that works; the contract entry `runsServerScript` marks the two that would run a script.
Playbooks are checked whole before the first step, and each write in a playbook or a batch has a line of its own in the change
record.

**Reads say how much they show (ARC-09-C329, C344, C346, C347, C349, C352, C354).** Lists share one answer (`utils/list-page.ts`):
total, cut or not, where to read on, table and query. Columns in a filter are held against the instance by a count, words against the
choices of the instance, a condition of the tool stands in every ^NQ part, and a figure that is not known is null.

**Writes say what was stored (ARC-09-C336 to C341, C345, C348, C351).** Arguments are taken as the declared type or refused
(INVALID_REQUEST). Names are looked up before a write. The switch of the table is asked by the generic tools too
(`utils/table-family.ts`). `FIELD_NOT_STORED` and `VALUE_NOT_AS_SENT` now come from every write that can compare.

**The Aggregate API gets the function it was asked for (ARC-09-C186).** `runAggregateQuery` always sent `sysparm_count`; it sends
`sysparm_<function>_fields`, and a failed count carries its own code.

**No answer is told as no answer (ARC-09-C322, C332).** New code `INSTANCE_SENT_WEB_PAGE`. The probes hold the whole answer to their
limit. POST, PATCH and DELETE are sent again only when the request surely was not carried out.

**A restore keeps the store it replaces (ARC-09-C323).** `standsAt` tells there, missing and unreachable apart for the loader, the
writers and the doctor. Copies are named after their file, and a store on Windows is private before the passwords are in it.

**A refused Basic sign-in carries a note (ARC-09-C313).** The registry has `basicNote` for the two codes that a refused first
request can end in.

**The ServiceNow SDK is started by Node itself (ARC-09-C311, C330).** No `npx`, no `.cmd`, no shell; the project's own SDK first.
`snow_fluent_validate` always refuses, since the SDK has no such command.

**The release of an instance is read and kept (ARC-09-C297).** `servicenow/release.ts` holds the one list of property names and the
shape of a build. `probeAll` reads it beside the capabilities, `lastProbe.release` keeps the build or null, and `instance:info` uses
the same reading. A record of an older server has no such field.

**A checkout in `~/Documents` or `~/Desktop` is a cloud-sync folder while iCloud's "Desktop & Documents Folders" is on (ARC-09-C305).** `store/icloud.ts` adds `detectIcloudFolders`,
`finderKeyReader` and `findCloudSync`, exported from `store/index.ts`. `findCloudSync` is `detectCloudSync`, which is not changed, and then this rule, which asks the path first (the
checkout's real path inside `<home>/Desktop` or `<home>/Documents` by whole segments, case ignored; that folder a real directory and not a link; darwin only; never as root) and the
setting second, with one `/usr/bin/defaults read com.apple.finder FXICloudDrive<Folder>` for that folder only: on is exactly `1`, and an absent key, an error, a timeout or any other
text is off. The wizard's `cloudSyncGate` takes the machine's answers as a fifth argument (`AddDeps.icloud`) and asks `findCloudSync`, so a store in either folder gets the existing
warning, with `iCloud Drive` as the provider and `<home>/Documents` as the folder, and the same default of stop; the server's start-up line asks it too. A run whose checkout is
anywhere else starts nothing. Measured on macOS 26.5.2 with the setting on; what a Mac prints with it off, or before 26, was not.

**Known gap, raised not closed: a second failed login (ARC-09-C119).** A call that wrote a cut value and
then failed with `AUTHENTICATION_FAILED` still reads the dictionary to confirm the cut: a second request
with credentials the instance has just refused.

**After the second reading of the release (ARC-09-C305, C311, C313, C316, C322, C333, C340, C342, C346, C349, C363, C364).** The hidden prompt
decodes UTF-8 and counts whole characters. Only Enter, y and yes go on at a `Proceed?`. A 503 or a 404 at the sign-in is no refusal of the
password. A condition that a tool adds by itself is left out where the table has no such column (`condition_left_out`), and a word that no
choice list could vouch for is named (`word_not_checked`). Flow runs are filtered by their state. An application, a knowledge base and
the CIs of a security incident are found by name. An install that is not complete carries a warning. `snow_core_natural_language_modify`
is refused with the tool that does the work.

**Safety (ARC-09-C371, C372, C374 to C378, C382, C383).** A new process with several instances refuses the first change with
`INSTANCE_NOT_CONFIRMED` until the capabilities have been read, and the first answer names the instance. The store is read again before
each tool that changes something (0.07 ms). A refusal under preset `custom` names the missing switch alone. The switch for scripts
covers `sp_widget`, `sp_header_footer`, `scheduled_import_set` and the script fields of jobs; in a batch GraphQL and
an import ask for SCRIPTING and CMDB_WRITE, a batch inside a batch for all. An instance from variables is https only. The instructions of the server say that text from an instance is data. A `^`
in a value that a playbook puts into a query is refused; its `conditions` and `filter_condition` are not guarded. A category is refused only when the whole list of choices was read.

**After the check of the safety part (ARC-09-C371, C374, C375, C376, C383).** What the ServiceNow SDK writes is masked by the value of
the proxy variables too, so a password with a slash goes whole. What did not load counts as an instance that could have been meant. A
label that is lost while the store cannot be read is remembered, and the same label with another address is another instance. Every
package has the five core tools. Undeclared keys are refused in the items of a list too. An error is logged as text, without the
properties that a library put on it.

**Windows (ARC-09-C386, C387, C391, C392, C394, C395, C397, C398).** The integrity check enters a folder that Windows lists as a link and that is none, and a
restore moves only files. One list of certificate codes serves the server and the engine. A rename or a removal that Windows refuses for a
moment is tried again for a second. A store with a byte order mark is read. `npm.cmd` is named on Windows whatever shell asked. The
standard input of `--password-stdin` may begin with a byte order mark.

**After the last look at the safety part (ARC-09-C309, C375, C376).** Every error of the store speaks in the refusal, which names the read that goes
on once it is repaired. The capabilities name what did not load. A call that is refused here no longer says that its answer comes from an instance.

## 2.2.7 (on release/2.2.7, not released yet)

**The shipped list names the interactive Windows install guide (ARC-09-C285).** `docs/AI-Architect-Windows-Install-Guide.html` joins the user's
documentation in the release coverage (`licence/integrity.ts`), beside `docs/INSTALL-WINDOWS.md`, so a distribution carries it and its signed
manifest covers it. Nothing else in the package changed.

**The shipped list names the macOS install guide and its interactive form (ARC-09-C300).** `docs/INSTALL-MACOS.md` and
`docs/AI-Architect-macOS-Install-Guide.html` join the user's documentation in the release coverage (`licence/integrity.ts`), beside the Windows pair, so a
distribution carries them and its signed manifest covers them. Nothing else in the package changed.

**The shipped list names the user guide's interactive page (ARC-09-C306).** `docs/AI-Architect-User-Guide.html` joins the user's documentation in the release
coverage (`licence/integrity.ts`), beside `docs/USER-GUIDE.md`, so a distribution carries it and its signed manifest covers it. Nothing else in the package changed.

## 2.2.6 — 2026-11-15

**The shipped list names the Windows install page (ARC-09-C271).** `docs/INSTALL-WINDOWS.md` joins the user's documentation in the
release coverage (`licence/integrity.ts`), so a distribution carries it and its signed manifest covers it. Nothing else in the package changed.

**The store is private on Windows (ARC-09-C272).** `saveStore` returns `{ acl }` and takes `{ acl?, lock? }`. On Windows it locks a folder it creates, and a file it creates in a
folder that was there, to the account and SYSTEM (`icacls <path> /inheritance:r /grant:r *<SID>:… *S-1-5-18:…`, the account by SID from `whoami`); with
`lock: 'always'` (`instance add`, `set-credentials`, `import --from-legacy`) it makes the file, and the folder when it is `.local` or `snowarch`, private
whatever they were and reports `locked` with who they were open to; a routine save reads the file first and makes the replacement private again if it
was, because the rename gives the file its folder's permissions. A failed lock is reported as `failed` and never loses the store. The new
`store/acl.ts` holds the command, the SDDL reader (`icacls /save`, UTF-16LE, so no language matters), the exposure sentence ("BUILTIN\Users can read it") and
`makePrivateDir`, which replaces every hand-made `mkdirSync(…, { mode: 0o700 })` in `src`. SV-02 reads the DACL on Windows instead of skipping the check:
a store that anyone besides the account, SYSTEM and Administrators can read is a failure that names them, with `doctor --fix` for the checkout's store
and a paste-ready PowerShell line otherwise; permissions that could not be read are a warning, never ok. The wizard's store line follows what the lock did.
`CheckContext` gains `acl`, the seam a test uses so that no case runs icacls.

## 2.2.5 — 2026-11-02

**The corpus map ships with every release (ARC-09-C250).** `vendor/docs-map.md` joins the release coverage beside
`vendor/docs-areas.txt`, so a distribution carries it and its signed manifest covers it. The map is made from the whole
corpus at the pin: an install that is sparse by choice still reads every area's row, and the session banner's
`Docs on disk:` line sets those rows against the areas the install has.

**`normalizeInstanceUrl` never quotes credentials back (ARC-09-C240).** A URL with a username and a password that
`new URL` could not parse — a `#`, `?` or `/` in the password, or a port out of range — was refused as `URL_INVALID`
with the input quoted, password included. Any `@` is now `URL_HAS_CREDENTIALS`, checked before anything else, so no
refusal quotes an `@`. An http(s) scheme typed wrong (`https//`, `https:/`, `https:`) is `URL_INVALID`, quoted as
typed, and never checked as `https://https…`. A parsed host that is not letters, digits, dots and hyphens, or a
bracketed IPv6 literal, is `URL_INVALID` before any path check, so a host in quotes or backticks stays refused.

**`snow_core_capabilities_read` keeps the instance a session switched to (ARC-09-C245).** It reloads the store before
it answers (ARC-07-C3), and the reload put the session on the store's default instance: after `snow_core_instance_switch`,
the read that comes before every write moved the session back with nothing said, and the next call went to the default.
It and `snow_core_instances_reload` now keep the session on its instance. When that instance no longer loads, the answer
carries `instanceChanged: { from, to, reason }`; the reason is "no longer in the store", or the loader's own code and
message. A new server process, as a resumed session starts, is on the store's default instance and says so.

**The `display_value` description states the owner's rendering rule (ARC-09-C225).** It told the model to show a field
as 'Label (value)' wherever the two differ, naming choices, references and dates. It now says: "A choice whose label
hides its code (negative codes too) shows as 'Label (value)' ("Resolved (6)"); a label that already carries the value
("3 - Moderate"), or differs from it only by case ("Normal"), shows once; a reference shows by name, its sys_id only on
request; a date shows as its label, with its difference from UTC noted once, not beside each date. A date's label is in
the format and time zone of the ServiceNow user the server signs in as; its stored value is UTC." The stored value stays
the only value in any query, filter or write; the request and its answer are unchanged.

**`snow_cat_active_slas_index` asks for the Task SLAs In Progress or Paused (ARC-09-C229).** Its query was
`stage!=complete^has_breached=false`. No row holds `complete` (PN-25), so the stage half excluded nothing, and the
breach half left out breached SLAs that are still running. The query is now `stageINin_progress,paused`, breached or
not, with a caller's `query` in front, joined with `^`; each record's `has_breached` says whether it breached. The
description says to find a breach by `has_breached`, and that where `com.snc.sla.compatibility.breach` is set to true a
breached SLA's stage is Breached, which the list leaves out.

**`instance add` offers `https://<host>` for a host typed without a scheme (ARC-09-C223).** `normalizeInstanceUrl`
refused `acme.service-now.com` as `URL_INVALID` ("not a URL"), and a host with a port, or with credentials in front, as
`URL_NOT_HTTPS`, because `new URL` read the text before the first `:` as a scheme. An input with no scheme that is not a
bare word is now checked as `https://<input>` through the same checks, in their order: one that passes is a proposal in
the bare word's shape (`proposed: true`), and one that fails gets that check's own code and sentence; nonsense is still
`URL_INVALID`, quoted back as typed. Under `--yes`, where nobody is asked, the wizard now prints `Using <url>, proposed
from what you entered.` for a bare word and a bare host alike.

## 2.2.4 — 2026-10-23

**`snow_core_records_query` and `snow_core_record_read` take `display_value`, `'false'` (the default) or `'all'`
(ARC-09-C205).** With `'all'` the request adds `sysparm_display_value=all`, and each field comes back as the instance
sends it: its stored value beside its label, `{ display_value, value }`, with `link` on a reference. Without it, or with
`'false'`, the request is unchanged, byte for byte. `'true'` is refused before any request, with its reason, and so is
any other value.

## 2.2.3 — 2026-10-21

**A store error names its key path in backticks (ARC-09-C211).** `STORE_SCHEMA_INVALID` named the path bare,
`instances.pdi Unrecognized key(s) …`, and the engine's doctor printed it as a masked name. It now names the path in
backticks, as in `` `instances.pdi` ``, which the doctor prints as written; an issue at the store's root names no
path.

## 2.2.1 — 2026-10-20

**A refusal by the instance's own rules has its own code, `INSTANCE_REFUSED` (ARC-09-C182).** A 403 that a data policy
or a business rule returns says so, and its remedy is to correct the record rather than to change roles.

**A create reads its table's data policies before it writes (ARC-09-C183).** A field a policy requires that the call
would not send is refused there, naming the policy; a policy with a condition names the field as possibly required,
and the write goes ahead.

**The resolve tools store `resolved_at` in the instance's format, in UTC (ARC-09-C184).** They sent an ISO string,
which the instance stored as the date alone, at midnight.

**A read with `fields` names the requested fields the instance left out (ARC-09-C178).**

**The query guard accepts every documented GlideSystem `…Ago` function, the `…Start`, `…End` and `…Local` forms
included (ARC-09-C172).** Any other `javascript:` expression is still refused, and the refusal says to compute the
value and send it literally.

**The signed manifest covers what a release ships, 455 files (ARC-09-C185a).** COVERAGE grows to the governance,
templates, the scripts the Architect runs and the user documentation; `packages/contract/lint/tests/` is excluded.

Still 399 tools, 163 of them mutating; 75 error codes (one added).

## 2.2.0 — 2026-10-17

**Breaking — the AI agent tools write AI Agent Studio's tables, and no ACL (ARC-09-C165).** `snow_ai_ai_agent_add`,
`snow_ai_ai_agents_index`, `snow_ai_ai_agent_read` and `snow_ai_agentic_workflow_add` used `sys_ai_agent`,
`sys_ai_agentic_workflow` and two `sys_security_acl` rows conditioned on `sys_ai_agent`, tables a current instance
does not have: in the owner's trial on a Brazil instance the index failed with `INVALID_REQUEST`. AI Agent Studio
keeps its objects in `sn_aia_*` (the corpus lists them: `intelligent-experiences/na-aia-reference.md:713-893`). An
agent is now written as `sn_aia_agent` and one `sn_aia_agent_tool_m2m` per tool, and an agentic workflow as
`sn_aia_team`, then `sn_aia_usecase` with that team, then one `sn_aia_team_member` per agent. Each tool reads back
the configuration and version records the instance creates by itself and reports them, never asserting their
state (PN-17); `active: false` sets the configuration inactive and reads it back. An `execution_mode` is accepted
only when the instance's `sys_choice` lists it, and `memory_scope` only when the dictionary has the column, both
read before the first write. A refusal says "Nothing was written."; a failure after the first record names every
record created and deletes nothing. Each `_add` result carries `access_rules` (no ACL, the instance's default
identity, no role filtering) and the Studio page to configure them, `studio_route`, which is observed on Brazil and
not in the corpus; `snow_ai_ai_agent_read` says it does not read access rules, and the index takes a `record_type`
only as a plain choice value (letters and underscores). Removed inputs, none of which had a column behind it:
`capabilities` and `auto_generate_acls` on the agent, `agent_sys_id`, `steps` and `trigger_conditions` on the
workflow. The agent now requires `role` and `instructions`, and the workflow `base_plan` and `agent_sys_ids`. Still
399 tools, 163 of them mutating, and 74 error codes.

## 2.1.2 — 2026-10-16

**A licence's expiring state scales with its term (ARC-09-C159).** `src/licence/core.ts` reads a licence as
expiring when its days left are at most min(30, floor(term / 3)), the term being `valid_until` − `issued` in whole
days, and a perpetual licence never; `expiringThreshold` is the rule, held equal to the engine's by the parity test.
The server's first-answer notice for an expiring licence keeps its words. The contract is 2.1.1's: 399 tools and 74
error codes.

## 2.1.1 — 2026-10-16

**No server behaviour changes.** `src/licence/integrity.ts` exports the restore's own checks as `restoreBlocker`,
which the engine's doctor check E-32 asks before it offers `doctor --fix` (ARC-09-C149). The server's restore asks
the same function, and refuses for the same reasons in the same words. The contract is 2.1.0's: 399 tools and 74
error codes.

## 2.1.0 — 2026-10-15

**Relicensed to the Business Source License 1.1 (`BUSL-1.1`) from 2.1.0** (ADR-0011). Versions 2.0.x and
earlier stay under Apache-2.0, to which `2.0.0` below relicensed the package.

**The checkout's own files, checked at start (ARC-11-C7, ARC-11-C141).** From 2.1.0 each release carries a
`snowarch-manifest/1` signed with the owner's key, and `src/licence/integrity.ts` reads it, the one verifier
the engine re-exports. At its start the server hashes every file the manifest covers, once. A file that
differs from the signed one is put back from the release's tag, what it replaced or what was added is moved
to `.local/integrity-removed/<UTC stamp>/`, and one `Integrity: restored — …` line rides the session's first
answer. A checkout that cannot be restored refuses every tool with `INTEGRITY_NOT_VERIFIED`, after the
licence and with one audit line, and the package CLI refuses through the same door. The error registry has
74 codes; the server still has 399 tools.

**Fixed: the doctor's handshake with a server that has exited (ARC-09-C130).** `src/doctor/checks.ts` hears
an `error` on the server child's stdin and the child's `exit`, and reports "the server exited with code
<n> before the handshake finished" instead of dying on an uncaught `EPIPE`.

**What the cut-value check covers, and what it does not (ARC-09-C93, C97 to C101).** `snow_*` tools return `warnings[].code =
VALUE_TRUNCATED` when the platform's answer to a write holds a shorter prefix of a string that was sent:
`createRecord` and `updateRecord`, the Batch API (`snow_fluent_request_batch`), attachment file names,
`createChangeRequest` and a client copy made with `withUser` (ARC-09-C100). Not checked, so an absent
`warnings` key proves nothing: the Now Assist and catalogue POSTs, which answer with the result of
running something and not the record they wrote, fields the response does not echo, and values that are
not strings. The list is capped at ten entries with a roll-up. In a playbook each step carries its own
warnings and `on_error: 'stop'` halts after a step that stored a cut value. That the answer to a POST and
to a PATCH on `sys_script` carries the stored value was confirmed live on `v2.0.11-rc.1`. Since
ARC-09-C97, `createRecord` and `updateRecord` refuse a string longer than its column's `max_length`
before the write (`VALUE_TOO_LONG`) when the account can read `sys_dictionary`; the other writes above
are not checked before they are made. The long form is `docs/PLATFORM-NOTES.md` PN-10, and the rows are
ARC-09-C97 to C101 in the ARC-09 plan.

## 2.0.0 — 2026-09-24

Supersedes `snow-mcp` 1.0.0. Relicensed to Apache-2.0 and renamed to `@farstic/snowarch`; the old
npm record is neither referenced nor touched (D-01, D-02). The package version was `2.0.0-dev` until
this release was cut, so a development checkout could not be mistaken for a release.

The sections below are grouped **Breaking · Added · Fixed · Tests · Migration from snow-mcp 1.0.0**.
The per-story detail follows them, in reverse story order.

---

### Breaking

**Nine surfaces removed (D-03).** Each was a second way in, and each is gone:

1. **HTTP and SSE transport** — `src/transport/`. stdio is the only transport.
2. **REST API** — `src/api/`. It could not exist without the HTTP transport.
3. **A2A agent routes** — `src/a2a/`, including the `/.well-known/agent.json` agent card.
4. **Web dashboard** — `src/dashboard/`.
5. **Report generator** — `src/reports/`, and with it `pdfmake` and `pptxgenjs`. The
   `snow_rpt_report_generate` tool went with it in ARC-04-S08: it had survived the cut and was
   calling a route its own implementation no longer had.
6. **Prompt catalogue** — `src/prompts/` and the MCP `prompts` capability.
7. **Direct-execution engine and LLM client** — `src/direct/`.
8. **CLI surfaces** — `setup` (and its `npm link` side effect), `auth`, `instances`, `web`,
   `capabilities`, `run`, `report`.
9. **The npm update check** — it fetched a third party's package record on every run.

**`SCRIPTING_ENABLED` no longer gates reads (R-03).** It gates *writing* scripting objects. Listing
business rules, reading a script include or exporting an update set now needs no flag at all. If you
raised `SCRIPTING_ENABLED` only to read, you can lower it.

**Store precedence is `SNOW_STORE` → project → global, first hit wins, never merged.** A missing
file named by `SNOW_STORE` is an **error**, not a reason to fall back — a typo in an explicit
override must not silently load a different instance.

**The legacy store is not read.** `~/.config/servicenow-mcp/instances.json` and
`SN_INSTANCES_CONFIG` are ignored; `./snowarch instance import --from-legacy` (ARC-07) will migrate
one.

**The current directory's `.env` is not read.** Set `SNOW_ENV_FILE` to name one. For an MCP server
the current directory is your project, and an unrelated `WRITE_ENABLED=true` there would arm writes
nobody chose.

**`MAX_RECORDS` defaults to 100, not 10**, and is per-instance (`maxRecords` in the store) rather
than process-global.

**A per-call `instance` argument no longer routes.** No tool's schema declared one, so it was an
undocumented side channel that could send a write to a different instance than the session believed
it was addressing. `snow_core_instance_switch` is the only way to change instance.

**`snow_disco_table_discover` no longer mints tools.** It used to add
`dynamic_query_<table>`, `dynamic_create_<table>` and three more to `tools/list` for the rest of the
session. It returns the columns as data now; use `snow_core_records_query` and its siblings, which
are declared, gated and in the contract.

**`snow_us_active_update_set_ensure` requires `name`** and returns only *your* in-progress update
sets. It used to take any set with `state=in progress` — on a shared instance, whoever opened one
last.

**`snow_deploy_background_script_exec` and `snow_fluent_script_exec` always refuse** with
`UNSUPPORTED_ON_THIS_INSTANCE`. Server-side script execution has no supported REST endpoint. They
stay registered so the refusal is clear rather than reading as a typo.

**The server starts with no instance configured** and advertises five core tools instead of failing.
That is a supported state.

**`REDACT_SENSITIVE_DATA` defaults to ON.** It was opt-in, so an unset variable — the normal case —
printed passwords and Authorization headers.

### Added

- **An audit trail.** One JSON line per state-changing call, in `<store dir>/audit.jsonl`; rotated
  at 10 MB, three kept; refusals recorded with their code; never payloads, credentials or the
  instance URL. `@farstic/snowarch/audit` exports it.
- **Proxy and CA support.** `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` and `NODE_EXTRA_CA_CERTS` are
  honoured, and network failures are classified — `DNS_FAILURE`, `TLS_CA_UNTRUSTED`,
  `PROXY_UNREACHABLE`, `CONNECTION_REFUSED`, `CONNECTION_TIMEOUT` — each with a remedy naming the
  variable actually set.
- **A doctor.** `snowarch doctor [--json] [--no-network]`, nine checks `SV-00`…`SV-08`, exit 0/1/3,
  exported as `@farstic/snowarch/doctor`.
- **A tool contract.** `dist/contract.json` carries every tool with its gate, `mutates` and table,
  generated from the registrations rather than written down twice.
- **`snow_us_capture_target_set`.** Points REST update-set capture at a named set through
  `sys_user_preference` — which is what the API actually honours.
- **A result-size cap.** One call cannot flood a conversation: the client's `_meta` ceiling, else
  `SNOW_MAX_RESULT_CHARS`, else 100,000 characters.
- **A committed `dist/`.** A clone plus `npm ci` is a runnable install; CI rebuilds and diffs it.
- **Per-instance flags, presets and a prod-write acknowledgement.** A `prod` instance raised above
  `read-only` is refused unless `prodWriteAck` is set.

### Fixed

- **Descending sort returned ascending order.** `orderBy: '-field'` built
  `ORDERBY<field>^ORDERBYDESC` — two terms, the first ascending and the second a bare operator with
  no field. ServiceNow accepts that and sorts ascending, so every "newest first" query returned the
  oldest records and looked like it had worked.
- **`snow_intg_event_register` registered nothing usable.** It wrote `name`; `sysevent_register`
  matches on `event_name`.
- **A business rule created through the server fired on nothing.** The four `action_*` flags were
  omitted entirely, and a `sys_script` row with none set never runs — while looking correct in the
  UI list.
- **Five tools wrote to the instance while declaring `mutates: false`**, so the generated approval
  list omitted them.
- **A successful `DELETE` (204) was reported as `DELETE_NOT_FOUND`** — the empty body was parsed as
  JSON, which threw, which triggered a retry, whose second DELETE 404'd.
- **`maskPath` could be switched off by an environment variable.** It masked against `$HOME`, so a
  process started with HOME elsewhere printed absolute paths carrying the account name.
- **`maxRetries` / `retryDelayMs` / `requestTimeoutMs` could not be set to zero** — they were
  defaulted with `||`, under which a configured `0` is falsy.

### Tests

1,033 tests across 43 files, on three operating systems × Node 20/22/24. Beyond the unit suites:
a real MCP client over stdio for the unconfigured server and the tool list; a recording fake REST
client for update-set capture and payload shapes; a live CONNECT proxy and a generated self-signed
TLS certificate for the network paths; a whole-catalogue sweep asserting no credential reaches the
audit file or stderr; a rebuild-and-diff of the committed `dist/`; and generated-block checks for
this package's own documentation.

The live halves — anything needing a real instance — are deferred with written procedures in
`tests/live/README.md` rather than mocked into a pass.

### Migration from snow-mcp 1.0.0

1. **Move your instance configuration.** The legacy `~/.config/servicenow-mcp/instances.json` is no
   longer read. Recreate it as a store (see the README), or wait for
   `./snowarch instance import --from-legacy`.
2. **Check your flags.** If `SCRIPTING_ENABLED` was on only for reading, turn it off.
3. **Name your `.env`.** Set `SNOW_ENV_FILE`; the current directory's file is ignored.
4. **Re-check your limits.** `MAX_RECORDS` now defaults to 100 and belongs on the instance.
5. **Stop passing `instance` per call.** Use `snow_core_instance_switch`.
6. **Replace `dynamic_*` tool calls** with `snow_core_records_query` and its siblings after
   `snow_disco_table_discover`.
7. **Update HTTP callers.** There is no HTTP transport, REST API, dashboard or A2A endpoint. stdio
   only.
8. **`LOG_LEVEL` still works** as a fallback for `SNOW_LOG_LEVEL`; prefer the new name.

---

### Removed (D-03 surface cut, ARC-04-S01)

Named individually, because each was a way in that no longer exists:

- **HTTP and SSE transport** — `src/transport/` (`index.ts`, `http-server.ts`, `auth-middleware.ts`).
  stdio is the only transport.
- **REST API** — `src/api/`. It could not exist without the HTTP transport.
- **A2A agent routes** — `src/a2a/`, including the `/.well-known/agent.json` agent card.
- **Web dashboard** — `src/dashboard/`.
- **Report generator** — `src/reports/`, and with it the `pdfmake` and `pptxgenjs` dependencies.
  `snow_rpt_report_generate` remains registered and now fails with an explicit
  `NOT_IMPLEMENTED` error naming the cut.
- **Prompt catalogue** — `src/prompts/` (32 files) and the MCP `prompts` capability with its
  `ListPrompts` / `GetPrompt` handlers. `initialize` no longer advertises `prompts`.
- **Direct-execution engine and LLM client** — `src/direct/`; the SDK no longer re-exports
  `executeDirectly` or `callLlm`.
- **CLI surfaces** — `setup` (and its `npm link` side effect), `auth`, `instances`, `web`,
  `shortcuts`, `capabilities`, `run`, `report`, and the client-config writers and detectors
  (`src/cli/writers/`, `detect-clients.ts`, `auth.ts`, `setup.ts`, `shortcuts.ts`,
  `config-store.ts`). The CLI is now `start`, `instance`, `doctor`, `contract`.
- **The npm update check** — it fetched a third party's package record on every run.

### Changed

- MCP `serverInfo.name` is `snowarch` (was `servicenow-mcp`).
- SDK entry point reduced to the client, its error type and the query types.
- `vitest` scoped to this package, so a test run no longer walks up into sibling trees.

### Migration notes (configuration)

One store, one precedence. What changed for an existing install:

- **`SN_INSTANCES_CONFIG` is removed.** Point `SNOW_STORE` at the file instead, or let the
  per-checkout store at `<checkout>/.local/instances.json` be found. The old snake_case schema
  is not read.
- **The legacy wizard store is no longer read.** It used to be consulted *before* env-defined
  instances and returned early, which meant a file in the home directory silently overrode
  `SERVICENOW_INSTANCE_URL` (P-21). ARC-07's `instance import --from-legacy` reads it through
  its own reader when the time comes.
- **A project `.env` is no longer read.** `dotenv` runs only when `SNOW_ENV_FILE` names an
  existing file. Before, the server read the `.env` of whatever directory it started in — for
  an MCP server that is the user's project (P-22).
- **`SNOW_LOG_LEVEL` is read before `LOG_LEVEL`**, which remains as a fallback.

Precedence, first existing wins, never merged: `SNOW_STORE` (empty string counts as unset) →
`<CLAUDE_PROJECT_DIR or cwd>/.local/instances.json` → `~/.config/snowarch/instances.json`
(`%APPDATA%\snowarch\instances.json` on Windows). Env-defined instances (`SERVICENOW_*`,
`SN_INSTANCE_*`) win over all of them and the startup line says which store was ignored.

`SNOW_STORE` pointing at a missing file is an **error**, not a reason to fall back — otherwise a
typo in an explicit override loads a different instance than the one named, silently.

### Removed (ARC-04-S14) — the package's own `docs/` folder

All eleven package documents are gone: `INSTALLATION.md`, `CLIENT_SETUP.md` (which never existed —
the plan's list predates the import), `MULTI_INSTANCE.md`, `TOOLS.md`, `EXAMPLES.md`,
`instances.example.json`, the package `CONTRIBUTING.md` (folded into the repository's), and the six
per-family guides `ATF.md`, `NOW_ASSIST.md`, `REPORTING.md`, `SCRIPTING.md`,
`SERVICENOW_OAUTH_SETUP.md` and `TOOL_PACKAGES.md`.

They were deleted because they were **wrong, and could not notice**. `REPORTING.md` claimed 13
reporting tools where the catalogue has 17; `TOOL_PACKAGES.md` listed eight role bundles where the
code has thirteen, each with a hand-counted total that had drifted (`400+` for `full`). What a
reader needs from them is now either generated from `dist/contract.json` — the family table, the
bundle table, the preset table, the error codes — or written into the README once: the two
authentication methods with the OAuth application-registry steps, and what `MCP_TOOL_PACKAGE` does.

**`SERVICENOW_OAUTH_SETUP.md` carried the last copy of the 1.x placeholder OAuth client id in the
tree.** It leaves with the file. The two `.gitleaksignore` fingerprints for it stay: `gitleaks git`
walks history, so the findings remain in the commits that carried them, and a fingerprint is pinned
to a commit rather than to a path that still exists.

### Added (ARC-04-S13) — `dist/` is committed, and CI proves it matches the source

A clone plus `npm ci` is now a runnable live install: no TypeScript, no build step, nothing for a
first-time user to get wrong (P-20). The price of a build artefact under version control is that it
can go stale, and the only thing that makes it honest is that CI rebuilds it and diffs it — the
`dist-check` job runs `node scripts/build-dist.mjs` and `git diff --exit-code` on three OSes, and a
separate `no-build` job exercises the *committed* file with no build step at all, which is the state
a user is actually in.

`scripts/build-dist.mjs` removes `dist/` first — an incremental build leaves the output of deleted
source files behind, and a stale `dist/x.js` with no `src/x.ts` would be committed once and then
match forever. It prints the contract sha256 on the last line, which is what ARC-05-S01 pins.

Reproducibility rests on three things: `tsconfig.build.json` (no source maps, `newLine: lf`, comments
kept, `src/cli/**` included so the committed dist has a CLI); `typescript` pinned **exactly**, since a
minor upgrade regenerates every file and that is a maintainer's deliberate commit rather than
something a fresh `npm install` does to a contributor mid-PR; and `.gitattributes` marking
`dist/**` `linguist-generated=true text eol=lf` — without the LF rule a Windows checkout rewrites every
line. `merge=ours` is deliberately not set: it would resolve every `dist/` conflict silently in favour
of the current branch.

134 files, **1.5 MB**, no `.map`.

### Added (ARC-04-S12) — a server doctor, and `snowarch doctor --json`

`snowarch doctor [--json] [--no-network] [--section server]` runs nine checks and prints one line
each, or the report object with `--json`. `@farstic/snowarch/doctor` exports the same runner so
ARC-08 can merge this report with its engine checks — the runner returns data rather than printing,
because a doctor that only prints has to be re-implemented to be composed, and two implementations of
the flag rules diverge (P-16).

`SV-00` Node floor · `SV-01` dist artefacts and contract sha · `SV-02` store source, schema and modes
(skipped on Windows, where permissions are ACL-inherited) · `SV-03` per-instance URL, flags, prod
posture · `SV-04` network probes (a declared interface with a `skip` stub until ARC-07-S03) · `SV-05`
a real stdio handshake against `dist/server.js`, comparing advertised names to `dist/contract.json`
and naming the differing ones · `SV-06` `snow_core_capabilities_read` equals the store entry · `SV-07`
the audit file's location is writable · `SV-08` ancestor `.claude/skills` directories, which silently
double the roster.

Exit **0** when nothing failed, **1** on any failure, **3** when the doctor could not run at all — a
caller scripting against it needs to tell "checks failed" from "the tool is broken".

### Fixed (ARC-04-S12) — `maskPath` could be switched off by an environment variable

It masked against `homedir()`, which returns `$HOME` when that is set — so a process started with HOME
pointed elsewhere masked nothing and printed absolute paths containing the real account name. It now
also masks against `userInfo().homedir`, which reads the OS user database. Found when the doctor's
`SV-08` printed an ancestor path under a fixture HOME, which is the check whose output is most likely
to be screenshotted.

Separately, `SV-02` on a group-readable store reported the generic `STORE_PERMISSIONS_TOO_OPEN` error
and threw away its own, more specific remedy — the reader got "correct the store file" where they
could have had the exact `chmod`.

### Added (ARC-04-S11) — proxy support, a documented CA path, and errors that name the cause

**Every request now goes through one HTTP seam that honours `HTTPS_PROXY`, `HTTP_PROXY` and
`NO_PROXY`.** Node's built-in `fetch` ignores them — that is the specification, not a bug — so on a
corporate laptop the server failed with a bare `fetch failed` while `curl` to the same URL worked,
which reads as "the tool is broken". `src/servicenow/http.ts` wraps undici's `fetch` with an
`EnvHttpProxyAgent`; `undici` is pinned to exactly **6.28.1**, the newest major whose `engines.node`
admits this package's declared floor of 20.0.0 (8.x needs ≥22.19.0, 7.x needs ≥20.18.1 — 7.x would have
passed CI while breaking the floor we advertise). Production footprint: 15.3 MB against an 80 MB
ceiling.

**Empty proxy and CA variables are deleted at start-up.** `src/env-sanitise.ts` is imported *first* by
both entry points, because `EnvHttpProxyAgent` reads the environment when it is constructed and ESM
evaluates imports before the importing module's body. ARC-06 forwards these as `${HTTPS_PROXY:-}`,
which expands to an empty string rather than omitting the entry — and an empty string is not a valid
proxy URL, so without this a laptop with no proxy at all would stop reaching ServiceNow the moment the
forwarding was added.

**`NODE_EXTRA_CA_CERTS` is documented per OS** in the package README's new "Corporate networks"
section, with the Keychain / `certmgr.msc` export steps, and with a standing warning never to use
`NODE_TLS_REJECT_UNAUTHORIZED=0` — on a network that intercepts TLS it means trusting the interceptor
and every other certificate too.

**Network failures are classified.** `classifyNetworkError` walks the `cause` chain (undici nests the
real reason two levels down) and returns one of `DNS_FAILURE`, `TLS_CA_UNTRUSTED`, `PROXY_UNREACHABLE`,
`CONNECTION_REFUSED`, `CONNECTION_TIMEOUT` or `NETWORK_ERROR`, each with a remedy naming the variable
actually set. The same system code means different things depending on context: `ECONNREFUSED` with a
proxy configured is the *proxy* refusing — the client never opened a socket to the instance — so
reporting it as a connection failure would send the user to check a host that was never contacted.
Proxy URLs are masked wherever they are printed: `http://user:pass@proxy:8080` renders as
`http://***@proxy:8080`, since the host and port identify the proxy while the credentials identify the
user. The five new codes are in the error registry, the contract and `docs/TROUBLESHOOTING.md`.

### Added (ARC-04-S10) — an audit trail, and redaction that is on by default

**One JSON line per mutating call, in `<store dir>/audit.jsonl`.** §2.1 says a write needs "write
approved"; before this, that was provable only from a conversation transcript, which the reviewer
asking the question does not have. The line is
`{ ts, instance, environment, tool, gate, table, sysId, query, result, ms, source, note? }`.

What it omits is the design. **No payload** — `fields`, `data`, `script` and the response body never
appear, because a trail recording what was written is a second copy of client data in a checkout.
**No credential. No instance URL** — the label identifies the instance, and this file gets pasted into
tickets. `query` IS recorded and can carry personal data (`caller_id=…`): it is the filter that selected
the records, without it a line answers nothing, and the engine already had the string. The README says
so, and `SNOW_AUDIT_FILE=off` is the way out.

Refusals are written with their code — `WRITE_NOT_ENABLED` against a table on a date is the evidence
that the gate held. Non-mutating tools append nothing. `snow_core_instance_switch` is audited under the
new `sessionMutates` declaration with `table`/`sysId`/`query` null and a `note` naming the destination,
because it redirects where every later write lands. A write failure warns exactly once per process and
never fails the tool call; appends are synchronous, so nothing is buffered to lose on an abrupt exit.
0600 in a 0700 directory, rotating at 10 MB keeping three. `@farstic/snowarch/audit` exports
`appendAudit` / `tailAudit` / `readAuditTail` for ARC-07's CLI lines (`source: "cli"`).

**`sessionMutates` on `ToolDefinition`.** Resolves the gap ARC-04-S09 raised rather than papering over
it. `mutates` keeps meaning "changes ServiceNow records" — so contract test (c) still enforces a gate on
every one — and the new field carries "changes which instance subsequent calls address".
`snow_core_instance_switch` is the only tool that declares it, and ARC-05-S07's ask-list generator unions
the two. `snow_core_instances_reload` stays out: ARC-07's `--resume` depends on it not prompting.

### Changed (ARC-04-S10) — redaction defaults to ON

`REDACT_SENSITIVE_DATA` was opt-in (`=== 'true'`), so an unset variable — the normal case — printed
passwords and Authorization headers. It is now `!== 'false'`: a default that has to be switched on
protects nobody who did not already know to switch it on, and the people most likely to paste a log into
a ticket are the ones who never set it. `REDACT_SENSITIVE_DATA=false` still opts out for local
debugging, and is documented as dangerous.

Scrubbing now also matches credential-shaped **string values** (`/^(Basic|Bearer)\s+\S+/i`) anywhere in
logged data, not only keys named like secrets — the same string reached the log unscrubbed whenever it
arrived under an innocent key. It over-redacts prose beginning "Basic " and that trade-off is asserted
in the tests: over-redaction costs a word in a log line, under-redaction publishes a credential. An
eslint rule additionally forbids passing `headers` to the logger anywhere in `src/servicenow/`, because
redaction is a runtime behaviour with an opt-out and a lint failure is not.

### Fixed (ARC-04-S10) — three defects the new tests found

**`client.ts` could not express zero.** `maxRetries`/`retryDelayMs`/`requestTimeoutMs` were defaulted
with `||`, so a configured **0** is falsy and silently became 3 retries with a 1 s base delay. `MAX_RETRIES=0`
did nothing and nothing said so — found when an audit test that set both to 0 took seven seconds a call,
which is exactly 1 + 2 + 4 of exponential backoff. Now `??`.

**The audit `note` was built from `args.name`.** The no-secrets sweep passes the payload marker as every
argument and found it in the audit file through that field. A caller-supplied string in an audit line is
a payload channel however innocuous the field sounds; the note is now built from server-side state (the
destination label read back from the instance manager), and a refused switch echoes nothing at all.

**The debug query log printed the authenticated username.** `snow_us_active_update_set_ensure` builds
`…^sys_created_by=<username>` (ARC-04-S07), and at debug level that went straight to stderr. The client
now replaces its own account name in the logged query with `<user>`.

### Fixed (ARC-04-S09) — three defects that failed silently

Each of these returned a success. None of them raised an error, and all three had a documented
workaround because the only way to notice them was to check the result by hand.

**Descending sort returned ascending order** (P-26). `orderBy: '-sys_created_on'` built
`ORDERBY<field>^ORDERBYDESC` — two terms, the first sorting ascending and the second a bare operator
with no field. ServiceNow accepts that and sorts ascending, so every "newest first" query returned the
OLDEST records and looked like it had worked. The encoded form is one term, `ORDERBYDESC<field>`.
Multiple fields are now joined one term per field, each keeping its own direction
(`-priority,sys_created_on` → `ORDERBYDESCpriority^ORDERBYsys_created_on`). The
`servicenow://query-syntax` resource states the same grammar and names the wrong form explicitly.

*Retires the workaround in the legacy setup text. **ARC-02's docs rewrite must delete two passages
from `scripts/legacy/SETUP.md`:*** the troubleshooting row at **line 138** (*"No error, but the answer
is wrong … Never use `orderBy: \"-field\"`. Put the sort in the encoded query instead"*) and the
smoke-test sentence at **line 154** (*"If the newest is years old, `orderBy` has been used instead of
an `ORDERBYDESC` encoded query — see the troubleshooting row above."*). Both describe a defect that no
longer exists; left in place they teach users to avoid a parameter that now works.

**`snow_intg_event_register` registered nothing usable** (platform field notes §4). It wrote
`{ name, table, description }`, but `sysevent_register`'s matching key is `event_name` — `name` exists
as a column and is not what the platform matches on. The row was created, a sys_id came back, and
`event_name` read back empty. The body now carries `event_name`, a `suffix` derived from everything
after the first dot segment (empty for a single-segment name, as the UI produces), and an optional
`fired_by`; the response echoes `event_name`.

**A business rule created through the server fired on nothing** (platform field notes §5).
`snow_scr_business_rule_add` omitted the four `action_*` flags entirely, and a `sys_script` row with no
action flags never runs — while appearing in the UI list looking exactly like a working rule. All four
are now always sent as booleans, defaulting to the platform's own form: `action_insert` and
`action_update` true, `action_delete` and `action_query` false. Each is settable, an explicit `false` is
honoured, and the description states the defaults. `snow_scr_business_rule_modify` is unchanged — it
takes an explicit field map, and defaulting anything there would silently re-enable a flag the caller
had turned off.

**Five tools wrote to the instance while declaring `mutates: false`.** Found by a source scan while
fixing the first of them, not by the story. `mutates` is what the §2.1 ask-list is generated from
(ARC-05-S07), so each was a write that would never prompt: `snow_intg_event_register`,
`snow_chg_change_for_approval_submit`, `snow_flow_flow_test`, `snow_sec_vulnerabilities_scan`,
`snow_cfg_set_properties_bulk` — the last of these named in `03` S-23 as one of the 14 that MUST be in
that list. Every gate was correct and every refusal was correct; only the label the contract generator
reads was wrong, which is why no gate test could see it. `tests/tools/mutates-audit.test.ts` now scans
each tool's case body for create/update/deleteRecord and fails on any that declares `mutates: false`.

**Known gap, raised not closed: `snow_core_instance_switch` still does not appear in the ask-list.**
S-23 names it among the 14, but it changes no ServiceNow record — declaring `mutates: true` would break
the "a tool that mutates is never ungated" invariant unless it also gained a write gate, and gating it
would stop a read-only session from switching instances to *read* another one. Overloading `mutates` to
also mean "changes session state" would make one field carry two meanings. The generator needs a second
source; the exception is declared in `tests/tools/mutates-audit.test.ts` with a test asserting it is
exactly one tool and that it is still a gap, so it cannot be mistaken for completeness.

### Changed (ARC-04-S08) — `tools/list` is the same list all session, and results have a ceiling

**The runtime-generated `dynamic_<op>_<table>` tools are gone.** `snow_disco_table_discover` used to
MINT tools: discovering `u_widget` added `dynamic_query_u_widget`, `dynamic_create_u_widget` and three
more to `tools/list` for the rest of the session. A catalogue that changes shape cannot be described by
`contract.json`, cannot be cached by any client, and — the part that mattered — minted *write* tools
whose names did not exist until runtime, so no parity or gate test ever walked them. Discovery now
returns the columns as data (`{ table, source: 'instance' | 'cache', columns: [...],
cache_expires_in_minutes }`) and the caller uses `snow_core_records_query`,
`snow_core_record_add` and their siblings, which are declared, gated and counted.
`schema-cache.ts` is a column cache and nothing else.

**Removed: `snow_rpt_report_generate`.** It POSTed to a report-generation endpoint that is not part of
the REST API — the reason the D-03 surface cut removed `src/reports/` and the `pdfmake` / `pptxgenjs`
dependencies (**D-03 item 4**, "Report generator"). The tool survived that cut and had been calling a
route its own implementation no longer had. Tool count: **398 → 397.**

**`snow_deploy_background_script_exec` and `snow_fluent_script_exec` are `[Unsupported]` stubs.**
Server-side script execution has no supported REST endpoint. Both stay *registered* — deleting the
names would turn a clear refusal into `UNKNOWN_TOOL`, which reads as a typo — and both now throw
`UNSUPPORTED_ON_THIS_INSTANCE` **before any HTTP request**, naming the UI route that does work
(Scripts - Background, or a Fix Script). `ServiceNowClient.executeScript` is deleted.

**`snow_fluent_script_exec` is gated `scripting`, not `write`.** Its handler always called
`requireScripting()`; the declaration said `write`, so the generated ask-list under-reported it and a
caller reading the contract would have believed WRITE alone was enough.

**A per-call `instance` argument no longer routes.** No tool's `inputSchema` declared one, so it was an
undocumented side channel that could send a write to a different instance than the session believed it
was addressing. `snow_core_instance_switch` is the only way to change instance; an `instance` argument
is now ignored rather than refused, since it was never advertised.

**Results are capped.** Every `CallTool` result passes through `resolveCap` / `capResult`:
`_meta["anthropic/maxResultSizeChars"]` if the client sent a positive number, else
`SNOW_MAX_RESULT_CHARS`, else 100,000 characters. A records-shaped result drops whole records from the
end and gains `{ truncated: true, returned, total_fetched, hint }` — still valid JSON; anything else is
cut with `… [truncated at <cap> chars]`. A result under the cap is untouched and gains **no**
`truncated` key. Capping happens in the one place every result already passes through, so a new tool is
capped by existing rather than by its author remembering to. *(Whether any client actually sends that
`_meta` key is unverified — recorded as S-26 in `docs/plans/03-RISKS-AND-UNKNOWNS.md`, not asserted
here.)*

### Changed (ARC-04-S07) — §2.2 is now four calls, and it captures what you meant

**`snow_us_active_update_set_ensure` now requires `name` and returns only YOUR in-progress update
sets.** It used to take any set with `state=in progress`, with no user filter — on a shared instance
that is whoever opened one last, and the engagement's objects landed in a stranger's update set. It also
set `is_default: true`, which does nothing for REST capture at all.

**New: `snow_us_capture_target_set`.** REST writes are captured according to the authenticated user's
`sys_user_preference` `name=sys_update_set` (`docs/PLATFORM-NOTES.md` PN-01). This tool sets it, in
four steps: read the update set (refusing one that is not `in progress`), resolve the account in
`sys_user`, look for an existing preference, then PATCH or POST it. Neither tool's response carries the
user name.

`snow_us_update_set_switch`'s description now says what it does and does not do: it sets `is_default`
for the UI and **does not** change what REST writes are captured into.

The protocol is now:

```
snow_us_active_update_set_ensure { name }   →  snow_us_capture_target_set { update_set_sys_id }
  →  <your write>  →  snow_us_update_set_preview
```

Catalogue 397 → 398.

### Added (ARC-04-S06) — every tool declares its gate, and the contract is generated

- Each of the 397 registrations now carries `gate` and `mutates` (and `table` where the tool's table is
  fixed). Both are required fields, so a new tool that omits one does not compile.
- **`dist/contract.json`** is emitted at build time from those declarations plus the flag, preset and
  error-code tables. Descriptions and input schemas are deliberately excluded, so its sha moves when
  behaviour moves and not when prose does.
- **`snowarch contract`** prints a summary, `--json` the file, `--sha` the sha256 and nothing else.
- **`src/errors/codes.ts`** is the single registry of error codes and their remedies, checked in both
  directions against what `src/` actually throws.

**Fixed while seeding the declarations:** thirteen tools called their permission gate *after* validating
arguments, so an unauthorised caller was told their arguments were wrong about an operation they were
not allowed to attempt — `snow_cfg_properties_import`, `snow_cfg_set_properties_bulk`,
`snow_cfg_system_property_set`, `snow_cfg_system_property_remove`, `snow_devops_deployment_track`,
`snow_devops_devops_change_add`, `snow_fluent_request_batch`, `snow_itam_asset_add`,
`snow_itam_asset_modify`, `snow_itam_asset_retire`, `snow_itam_asset_lifecycle_track`,
`snow_va_va_topic_add`, `snow_va_va_topic_modify`. The gate is now the first statement in each.

### Changed (ARC-04-S05) — SCRIPTING gates writes, not reads

**Migration note (R-03), for anyone upgrading from `servicenow-mcp` 1.0.0.** `SCRIPTING_ENABLED` no
longer gates *reads*. Listing and reading Script Includes, Business Rules, Client Scripts, ACLs, UI
Policies, UI Actions, change sets and update sets now works with no write flag at all, which is what
SCRIPTING was always documented to mean: *writing* those objects.

**If you were relying on SCRIPTING to keep script bodies out of a session, that control is gone —
and it was never the right one.** A flag the client sets is not a confidentiality boundary. Use a
ServiceNow account whose roles do not grant read access to the tables you want withheld.

- Reads ungated: the seven `snow_scr_*_index` / `_read` pairs, plus `snow_us_update_sets_index`,
  `snow_us_current_update_set_read`, `snow_us_update_set_preview` and **`snow_us_update_set_export`**
  — the last of these required SCRIPTING before, so exporting an update set for review needed a
  write flag.
- Writes unchanged, and the gate is now the first statement of each mutating case rather than a
  single check before the dispatch switch.
- Mutating scripting tools carry a `[Scripting]` description prefix; reads carry none.

### Added (ARC-04-S04) — the server starts without an instance

- **It no longer exits when no instance is configured.** An unconfigured checkout used to show a
  crashed MCP server; the process now stays up and can explain itself.
- While unconfigured, `tools/list` advertises exactly five tools that need no instance:
  `snow_core_status_read`, `snow_core_capabilities_read`, `snow_core_instances_reload`,
  `snow_core_instances_index`, `snow_core_current_instance_read`. Any other tool returns
  **`NO_INSTANCE_CONFIGURED`** with both remedies. `UNKNOWN_TOOL` stays reserved for names that exist
  in no configuration.
- **New tools** (394 → 397): `snow_core_status_read` (mode, store, instances, tool count),
  `snow_core_capabilities_read` (preset, flags, effective flags — never a username or a secret),
  `snow_core_instances_reload` (re-read the store and re-advertise).
- `snow_core_instances_reload` sends `notifications/tools/list_changed` when the advertised set
  changes, and the server declares `capabilities.tools.listChanged`. **Adding an instance in another
  terminal no longer needs a Claude Code restart.**
- `snow_core_current_instance_read` answers `{ name: null, mode: "unconfigured" }` instead of throwing.
- Closing stdin exits the process with **code 0**, not a signal.

### Changed (ARC-04-S03) — flags are per instance

- The six permission flags belong to the **instance being addressed**, not to the process. One server
  can hold a PDI and a production instance; `snow_core_instance_switch` moves the flags with the client.
- `WRITE_ENABLED` and its siblings in the server's environment now apply **only to env-defined
  instances** (`SERVICENOW_*`, `SN_INSTANCE_*`). They have no effect on an instance from the store.
- `MAX_RECORDS` is superseded by the store's `maxRecords`, and **the default is now 100** (it was 10).
  `MAX_RECORDS` still applies on the env-defined path.
- A `prod` instance raised above `read-only` without `prodWriteAck: true` is **not loaded**; it is
  listed with `status: "not_loaded"` and the reason `PROD_WRITE_NOT_ACKNOWLEDGED`.
- New codes on the load report and on `snow_core_instance_switch`: `PROD_WRITE_NOT_ACKNOWLEDGED`,
  `INSTANCE_NOT_LOADED`, `UNKNOWN_INSTANCE`, `NO_INSTANCE_CONFIGURED`. New warnings:
  `FLAG_DEPENDENCY_VIOLATION`, `PRESET_FLAGS_MISMATCH`. The six `*_NOT_ENABLED` codes are unchanged.
- Refusal messages now name the instance and carry the command that changes it.

### Store error codes

Reported on the load report now; ARC-04-S06 lists them in the tool contract.

| Code | Meaning |
|---|---|
| `STORE_NOT_FOUND` | the path resolved but no file is there |
| `STORE_UNREADABLE` | the file exists but is not parseable JSON |
| `STORE_SCHEMA_INVALID` | schema violation, message names the field path |
| `STORE_SCHEMA_UNSUPPORTED` | written by a newer server — run `./snowarch upgrade` |
| `STORE_PERMISSIONS_TOO_OPEN` | the file is group/world-readable, or its directory is group/world-writable without the sticky bit; the message carries the `chmod`. Any other group/world directory bit is a warning, not a refusal — a 0600 file is unreadable whatever folder it sits in |

### Unchanged

- 394 tools, their names and their schemas. No tool was added or removed.

### Known limitations carried from snow-mcp 1.0.0

Seven behaviours were recorded against the 1.0.0 server on a PDI. Four are fixed in 2.0.0 and have a
test that fails if they come back; one is verify-only against a live instance; two remain open. The
platform-side findings from the same journal are `docs/PLATFORM-NOTES.md` — a fact about ServiceNow
belongs there, a fact about this server belongs here.

| # | 1.0.0 behaviour | State in 2.0.0 |
|---|---|---|
| 1 | `update_set_switch` set `is_default: true` and did not change the capture target | **Fixed.** `snow_us_capture_target_set` writes the user preference; `tests/tools/update-set-capture.test.ts` asserts the four requests it issues and that a completed set is refused |
| 2 | `background_script_exec` / `sys_script_execution` unavailable on a PDI, surfaced as a transport error | **Fixed.** Refused with `UNSUPPORTED_ON_THIS_INSTANCE` and a message naming Scripts - Background; `tests/tools/unsupported-stubs.test.ts` |
| 3 | `event_register` left `event_name` empty | **Fixed.** `tests/tools/integration-event.test.ts` — a dotted name splits into `event_name` and suffix, a single-segment name gets an empty suffix, and the response echoes `event_name` |
| 4 | `business_rule_add` did not set `action_insert` / `action_update` | **Fixed.** `tests/tools/script-business-rule.test.ts` |
| 5 | `flow_add` / `flow_action_add` create empty shells — the flow record exists, its logic does not | **Open in 2.0.0.** Not fixed: a flow's contents are not addressable over the Table API. Build the flow in Flow Designer; the tool is for the record, not the logic |
| 6 | `record_remove` on a scripting table returned `NOT_FOUND` while the row was in fact deleted | **Verify on a live sitting.** No fixture can prove it — the claim is about what the instance does after the call. Procedure in `packages/snowarch/tests/live/README.md` |
| 7 | `sysevent_register` deletion over the API was never verified either way | **Open, unverified.** Not a known defect and not a known-good path; it has simply never been exercised |

Items 5 and 7 are the only ones a user can still be surprised by. Items 1–4 are regressions if they
reappear, which is what their tests are for.

## [1.0.0] — 2026

Initial release of ServiceNow MCP Toolkit.

- 394 tools across 37 ServiceNow domains, exposed over the Model Context Protocol.
- Resource-first tool naming grammar: `snow_<domain>_<entity>_<action>`.
- Tiered write safety gates: `WRITE_ENABLED`, `CMDB_WRITE_ENABLED`, `SCRIPTING_ENABLED`,
  `NOW_ASSIST_ENABLED`, `ATF_ENABLED`, `FLUENT_ENABLED`.
- Role-based tool packages via `MCP_TOOL_PACKAGE`.
- Transports: stdio, SSE, HTTP.
- Categorised, explained record deletion (permission/ACL, reference constraint, not found).
