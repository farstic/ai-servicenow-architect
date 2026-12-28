/** `folder`: a folder with everything in it. Without it a folder is refused, so that a wrong path to a file cannot empty one. */
export interface TakeAwayOptions {
    folder?: boolean;
}
export declare function takeAway(path: string, { folder }?: TakeAwayOptions): boolean;
/** The same for a server that must not stand still: the first try is made now, the others while it works. A process that ends sooner leaves it. */
export declare function takeAwayMeanwhile(path: string, { folder }?: TakeAwayOptions, n?: number): void;
