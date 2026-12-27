import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function knowledgeToolManifest(): ToolDefinition[];
export declare function dispatchKnowledgeAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
