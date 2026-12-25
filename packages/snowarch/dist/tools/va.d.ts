import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function vaToolManifest(): ToolDefinition[];
export declare function topics(client: ServiceNowClient, args: Record<string, any>, limit: number): Promise<Record<string, unknown>>;
export declare function dispatchVaAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
