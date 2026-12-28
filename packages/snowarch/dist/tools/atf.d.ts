import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function atfToolManifest(): ToolDefinition[];
export declare function dispatchAtfAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
