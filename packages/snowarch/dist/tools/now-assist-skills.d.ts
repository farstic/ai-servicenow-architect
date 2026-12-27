import { type ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function nowAssistSkillsToolManifest(): ToolDefinition[];
export declare function dispatchNowAssistSkillsAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
