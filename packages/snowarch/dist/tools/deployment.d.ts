import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function deploymentToolManifest(): ToolDefinition[];
export declare function dispatchDeploymentAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
