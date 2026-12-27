import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function hrsdToolManifest(): ToolDefinition[];
export declare function dispatchHrsdAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
