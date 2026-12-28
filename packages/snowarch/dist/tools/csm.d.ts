import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function csmToolManifest(): ToolDefinition[];
export declare function dispatchCsmAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
