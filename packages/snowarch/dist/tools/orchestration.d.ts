import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function orchestrationToolManifest(): ToolDefinition[];
export declare function dispatchOrchestrationAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
