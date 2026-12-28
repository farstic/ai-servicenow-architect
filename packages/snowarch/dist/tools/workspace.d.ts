import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function workspaceToolManifest(): ToolDefinition[];
export declare function dispatchWorkspaceAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
