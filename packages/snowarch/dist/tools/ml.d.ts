import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function mlToolManifest(): ToolDefinition[];
export declare function dispatchMlAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
