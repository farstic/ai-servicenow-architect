/**
 * ARC-09-C335 — what the platform does not offer over REST, or this server does not, and the way that works.
 *
 * Each of these tools answered as if it had done its work. What it had written was the record that such work leaves behind (the
 * status of a discovery, a push message that was attempted, the run-time copy of a topic), a column that is not there, or nothing at
 * all; and a stopped job, or a notification that was off, it switched on for good. They refuse now, before any request, as the two
 * script runners do (ARC-04-S08), and stay registered so that the refusal can name the way. A proof on an instance may bring one back.
 *
 * The ways, by page under `markdown/`:
 *   application-development/system-update-sets/us-hier-create.md, t_SaveAnUpdateSetAsAnXMLFile.md, t_BackOutUpdateSet.md
 *   it-operations-management/agent-client-collector/installed-with-metrics.md (the Metric Learner job)
 *   it-operations-management/discovery/c_daw-disco-schedule-details.md
 *   api-reference/server-api-reference/GlideImportSetTransformerAPI.md, api-reference/rest-apis/c_ImportSetAPI.md
 *   conversational-interfaces/virtual-agent/installed-wth-virtual-agent.md, promote-demote-va-topics.md
 *   platform-administration/t_CreateANotification.md, build-workflows/workflow-studio/building-triggers.md
 *   platform-administration/time-configuration/t_ScheduleAScriptExecution.md, r_SpecialCasesInJobSchedules.md
 *   build-workflows/workflow-studio/flow-activate.md, flow-test.md, api-access-flow-designer.md, integrate-applications/integration-hub/rest-trigger.md
 *   platform-administration/r_PushMessageArchitecture.md, t_CreatePushNotification.md, r_InstalledWithPushNotifications.md
 */
import { ServiceNowError } from '../utils/errors.js';
/** What the tool cannot do, and the way that works. */
declare const NOT_OVER_REST: {
    readonly snow_core_natural_language_query: readonly ["This tool does not understand plain English: it looked for the whole sentence in the texts of incidents, and nowhere else", "Name the table and the filter: snow_core_records_query, for example { table: \"incident\", query: \"active=true^priority=1\" }."];
    readonly snow_core_natural_language_modify: readonly ["This tool does not understand plain English and changes no record", "Name the record and the fields: snow_core_record_modify, for example { table: \"incident\", sys_id: \"...\", fields: { priority: \"2\" } }."];
    readonly snow_deploy_solution_package_add: readonly [string, "Give the update sets a common parent, which keeps them together as a batch, then open each complete set and select Export to XML."];
    readonly snow_deploy_deployment_rollback: readonly ["This tool does not back out an update set", string];
    readonly snow_ml_anomaly_detector_train: readonly [string, string];
    readonly snow_core_discovery_scan_exec: readonly [string, "Open the discovery schedule and select Discover now."];
    readonly snow_intg_transform_map_exec: readonly [string, "Use System Import Sets > Run Transform, or send the rows through the Import Set API, which transforms them as they come in."];
    readonly snow_va_va_topic_add: readonly [string, "Build and publish it in Conversational Interfaces > Virtual Agent > Designer."];
    readonly snow_ntf_notification_schedule: readonly [string, "A notification goes out when its condition or event occurs; to send at a set time, use a scheduled job or a flow with a scheduled trigger."];
    readonly snow_rpt_scheduled_job_trigger: readonly [string, "Open the job in System Definition > Scheduled Jobs and select Execute Now."];
    readonly snow_flow_flow_trigger: readonly [string, string];
    readonly snow_flow_flow_test: readonly [string, "Open it in Workflow Studio and select Test, on an instance that is not production: a test creates and changes records."];
    readonly snow_mob_push_notification_send: readonly [string, "A push message goes out with a notification, when its condition or event occurs: System Notification > Create Push Notification."];
};
type NotOverRest = keyof typeof NOT_OVER_REST;
/** The description of such a tool: whoever would ask for approval reads first that there is nothing to approve. */
export declare const notOverRestText: (name: NotOverRest) => string;
/** The refusal, for a dispatcher to throw after its gate and before any request. */
export declare const notOverRest: (name: NotOverRest) => ServiceNowError;
export {};
