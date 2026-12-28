import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function devopsToolManifest(): ToolDefinition[];
export declare function dispatchDevopsAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
