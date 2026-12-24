import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function performanceToolManifest(): ToolDefinition[];
export declare function dispatchPerformanceAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
