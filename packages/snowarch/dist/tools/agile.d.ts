import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function agileToolManifest(): ToolDefinition[];
export declare function dispatchAgileAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
