/**
 * Who is root: the effective user id is 0. Where the platform has no `geteuid` (Windows) nobody is.
 *
 * ARC-09-C305 asks, because the settings of the root account are not those of the person who uses the checkout. A caller that must
 * name the id passes it, which is how the cases ask without being root.
 */
/** The effective user id of this process, or `null` where there is no such thing (Windows). */
export declare const currentEuid: () => number | null;
/** Is this id root? With no id given, this process's own is asked. */
export declare const isElevated: (euid?: number | null) => boolean;
