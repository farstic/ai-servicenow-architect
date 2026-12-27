import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function notificationToolManifest(): ToolDefinition[];
export declare function dispatchNotificationAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
