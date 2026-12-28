/**
 * Change Request Management tools.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
/** ARC-09-C334 and C383: a standard change is pre-approved and comes from its template (`change-types.md`), so no tool here makes one. */
export declare function refuseStandard(type: unknown): void;
export declare function changeToolManifest(): ToolDefinition[];
export declare function dispatchChangeAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
