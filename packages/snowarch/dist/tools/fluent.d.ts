import type { ServiceNowClient } from '../servicenow/client.js';
import { type FluentCheck } from '../servicenow/probes.js';
import type { ToolDefinition } from './types.js';
/** What starting the ServiceNow SDK takes from this machine. A test gives its own. */
export interface SdkMachine {
    /** The SDK of a project, from its folder upwards (`own`); without a project, or when it has none, the one that the doctor finds. */
    find: (project?: string) => FluentCheck & {
        own?: boolean;
    };
    start: (file: string, args: string[], timeoutMs: number) => Promise<{
        stdout: string;
        stderr: string;
    }>;
    /** npm as a reader of the error can type it. */
    npm: string;
}
/** Exported for the test of the start itself, which no stand-in can hold. */
export declare const thisMachine: () => SdkMachine;
export declare function fluentToolManifest(): ToolDefinition[];
export declare function dispatchFluentAction(client: ServiceNowClient, name: string, args: Record<string, any>, machine?: SdkMachine): Promise<any>;
