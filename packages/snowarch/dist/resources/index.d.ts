import type { ServiceNowClient } from '../servicenow/client.js';
export interface McpResource {
    uri: string;
    name: string;
    description: string;
    mimeType: string;
}
/** Static resource list exposed to AI clients. */
export declare function getResources(): McpResource[];
/** Read a resource URI and return live data from ServiceNow. */
export declare function readResource(client: ServiceNowClient, uri: string): Promise<unknown>;
