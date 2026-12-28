/**
 * Which shell the reader of a sentence types into, and what npm is called there (ARC-09-C311).
 *
 * A module of its own because the probes name npm too, and they take nothing from `src/cli/`: the doctor binds them without the command line.
 * `src/cli/tty.ts` spells the launcher from the same answer.
 */
/** Windows PowerShell or cmd. Git Bash on Windows runs `./snowarch` as it is; it sets `SHELL` or `MSYSTEM`. */
export declare const windowsShell: (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => boolean;
/**
 * npm as a reader can type it, by the system alone (ARC-09-C398): Claude Code on Windows starts this server from Git Bash, and its answer is read by
 * somebody who types into PowerShell. Windows PowerShell takes the script `npm.ps1` for the bare name, and the default policy blocks every script;
 * `npm.cmd` runs in PowerShell, in cmd and in Git Bash. The engine's `spellings()` holds the same answer, and the test that walks both copies over the four
 * shells walks this one too.
 */
export declare const npmSpelling: (platform?: NodeJS.Platform) => string;
/**
 * How this shell sets a variable for the programs started from it (ARC-09-C387), with `NAME` and `VALUE` to fill in. PowerShell has no `export`.
 * The engine's `spellings()` holds the same answer.
 */
export declare const setVarSpelling: (platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv) => string;
