import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function catalogToolManifest(): ToolDefinition[];
export declare function dispatchCatalogAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
