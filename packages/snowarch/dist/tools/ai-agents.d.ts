import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function aiAgentsToolManifest(): ToolDefinition[];
export declare function dispatchAiAgentsAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
