/** What Windows answers to a rename, or a removal, of a file that another program has open. */
export declare const IN_USE: ReadonlySet<string>;
/** The tries, and the wait after each: a second in all. A scanner that looks at a file which was just written holds it for less. */
export declare const TRIES = 5;
export declare const waitAfter: (n: number) => void;
/**
 * Rename over what is there, and try again while another program holds one of the two files. Only the rename is repeated: `from` is whole and is not
 * written again, and `to` is the old file or the new one at every moment. Elsewhere than on Windows a refusal is an answer, and it is given at once.
 */
export declare function renameOver(from: string, to: string, platform?: NodeJS.Platform): void;
/** JSON that a person may have saved: Windows PowerShell 5.1 and an older Notepad put a byte order mark before UTF-8, and `JSON.parse` refuses it. */
export declare const parseJson: (text: string) => unknown;
