import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function nowAssistToolManifest(): ToolDefinition[];
export declare function dispatchNowAssistAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
