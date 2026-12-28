/**
 * Which shell the reader of a sentence types into, and what npm is called there (ARC-09-C311).
 *
 * A module of its own because the probes name npm too, and they take nothing from `src/cli/`: the doctor binds them without the command line.
 * `src/cli/tty.ts` spells the launcher from the same answer.
 */
/** Windows PowerShell or cmd. Git Bash on Windows runs `./snowarch` and `npm` as they are; it sets `SHELL` or `MSYSTEM`. */
export declare const windowsShell: (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => boolean;
/**
 * npm as a reader can type it. Windows PowerShell takes the script `npm.ps1` for the bare name, and the default policy blocks every script;
 * `npm.cmd` runs in PowerShell and in cmd. The engine's `spellings()` holds the same answer, and the test that walks both copies over the four
 * shells walks this one too.
 */
export declare const npmSpelling: (platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv) => string;
