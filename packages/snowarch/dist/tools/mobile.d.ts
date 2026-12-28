import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function mobileToolManifest(): ToolDefinition[];
export declare function dispatchMobileAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
