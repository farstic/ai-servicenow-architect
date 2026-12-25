import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function coreToolManifest(): ToolDefinition[];
export declare function dispatchCoreAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
