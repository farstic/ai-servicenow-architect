// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * What a refusal of a store says on its SECOND line, in the words the architect approved on 2026-12-19 (ARC-09-C316), written out.
 *
 * They are not derived from the product. A test that rebuilt a sentence from the function it tests would pass whatever the function said;
 * these are what a person reads. `cli` is the launcher as the platform under test spells it, `shown` the store as a message shows it
 * (masked), and `chmod` the clause that says where to run the command (`from the checkout run chmod 600 .local/instances.json`).
 *
 * Two families speak. The commands (`instance add`, `import`, `list`, `test`, `set-*`, `remove`, `store migrate`) print a line that begins with
 * their own word for "it did not do what it was for" (`Nothing saved`, `Nothing imported`, `Nothing listed` for `list`, which never changes anything,
 * and `Nothing changed` for `test` and `store migrate`); the installer's step (B06) has its words in a clause, with no full stop,
 * after a detail line that already says nothing was changed.
 */
export type Nothing = 'Nothing saved' | 'Nothing imported' | 'Nothing changed' | 'Nothing listed';

const passwords = (shown: string): string => `${shown} may hold saved passwords, so it was left as it is.`;

export function refusalWords(cli: string, shown: string, chmod: string) {
  const restore = `restore a backup if ${cli} store backups lists one (${cli} store restore with its file name)`;
  return {
    /** STORE_UNREADABLE: the text is not JSON. `store migrate`, `store restore` and `--instance-file` write a backup (ARC-09-C323, C405), so there may be none. */
    notJson: (n: Nothing): string => `${n}: ${passwords(shown)} If ${cli} store backups lists a backup, run ${cli} store restore with its file name `
      + `(${cli} store migrate, store restore and an installer run with --instance-file write them, so there may be none). If it lists none, move the file aside, which starts an empty store, `
      + `and add the instances again with ${cli} instance add.`,
    /** STORE_UNREADABLE: this account cannot read the file (EACCES, EPERM), on macOS and Linux. A backup is not the fix. */
    cannotRead: (n: Nothing): string => `${n}: ${passwords(shown)} This account cannot read it: ${chmod} as the account that owns the file; `
      + 'if another account owns it, ask that account or an administrator to change the owner or the mode. A backup is not the fix.',
    /** ...and on Windows, where no POSIX command is printed. */
    cannotReadWindows: (n: Nothing): string => `${n}: ${passwords(shown)} This account cannot read it: give this account read access to the file, `
      + 'or ask the account that owns it or an administrator to do so. A backup is not the fix.',
    /** STORE_UNREADABLE with ENOENT, which only a link gives: to a drive that is not connected, for example. Nobody is told to start an empty store. */
    linkToNowhere: (n: Nothing): string => `${n}: ${passwords(shown)} It, or a folder on the way to it, is a link to a place that is not there now: `
      + 'connect the drive or repair the link, then run this again.',
    /** STORE_UNREADABLE: a read that failed for another reason that is not permissions (a folder at the path): a chmod would do harm. */
    cannotReadOther: (n: Nothing, errno: string): string => `${n}: ${passwords(shown)} The system could not read it (${errno}), so it is not a permissions problem: `
      + `look at what is at that path, move it aside, which starts an empty store, and add the instances again with ${cli} instance add.`,
    /** STORE_PERMISSIONS_TOO_OPEN: the first line holds the chmod. */
    tooOpen: (n: Nothing): string => `${n}: the store was left as it is. Run that command, then run this again.`,
    /** STORE_SCHEMA_NEWER. */
    newer: (n: Nothing): string => `${n}: the store was left as it is. Run ${cli} upgrade, then run this again.`,
    /** STORE_SCHEMA_OUTDATED. */
    outdated: (n: Nothing): string => `${n}: the store was left as it is. Run ${cli} store migrate, which keeps a backup, then run this again.`,
    /** STORE_SCHEMA_INVALID, and `store migrate` meeting a version it cannot read. */
    invalid: (n: Nothing): string => `${n}: ${passwords(shown)} The first line names the field that is wrong: correct it in the file yourself, in an editor and not through Claude, or ${restore}, `
      + `or move the file aside and add the instances again with ${cli} instance add.`,
    /** `store migrate` meeting a store older than the build with no migration for it (a chain with a gap: no shipped build has one). */
    noMigration: (n: Nothing): string => `${n}: ${passwords(shown)} This build has no migration for it: ${restore}, `
      + `or move the file aside and add the instances again with ${cli} instance add.`,
    /** A code this build does not know: the generic line it has always had. */
    unknown: (n: Nothing): string => `${n}: the store was left as it is.`,
  };
}

/** The installer's remedies: clauses, no full stop, each ending in how to run the step again. `file` is the store as the step shows it (`.local/instances.json`). */
export function installerWords(cli: string, file: string) {
  const again = `run ${cli} mode live again`;
  const restore = `restore a backup if ${cli} store backups lists one (${cli} store restore with its file name)`;
  return {
    notJson: `if ${cli} store backups lists a backup, run ${cli} store restore with its file name (${cli} store migrate, store restore and an installer run with --instance-file write them, so there may be none) and ${again}; `
      + `if it lists none, move the file aside, which starts an empty store, and ${again}`,
    cannotRead: `give this account read access: run chmod 600 ${file} (from the checkout) as the account that owns the file, or ask that account or an administrator `
      + `to change the owner or the mode, then ${again}; a backup is not the fix`,
    cannotReadWindows: `give this account read access to the file, or ask the account that owns it or an administrator to do so, then ${again}; a backup is not the fix`,
    linkToNowhere: `it, or a folder on the way to it, is a link to a place that is not there now: connect the drive or repair the link, then ${again}`,
    cannotReadOther: (errno: string): string => `the system could not read it (${errno}), so it is not a permissions problem: look at what is at that path, `
      + `move it aside, which starts an empty store, and ${again}`,
    tooOpen: `run chmod 600 ${file} (from the checkout), then ${again}`,
    newer: `run ${cli} upgrade, then ${again}`,
    outdated: `run ${cli} store migrate, which keeps a backup, then ${again}`,
    invalid: `run ${cli} instance list, which names the field that is wrong, then correct it in the file yourself, in an editor and not through Claude, or ${restore}, or move the file aside, and ${again}`,
  };
}
