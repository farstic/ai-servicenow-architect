import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function updateSetToolManifest(): ToolDefinition[];
/**
 * ARC-09-C335 — closes an update set: the one thing that the three tools for it do. Two of them were named "publish" and "commit" and
 * said so. A complete set is not reopened, and it tracks nothing more (`markdown/application-development/system-update-sets/t_CompleteUpdateSets.md`),
 * so whoever captures into it has to be told. The preference is read before the write; afterwards the instance may have changed it.
 */
export declare function completeUpdateSet(client: ServiceNowClient, sysId: string): Promise<{
    action: string;
    summary: string;
}>;
export declare function dispatchUpdateSetAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
