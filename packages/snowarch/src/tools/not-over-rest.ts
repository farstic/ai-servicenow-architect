// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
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

const none = (what: string): string => `Not available over REST: ${what}`;

/** What the tool cannot do, and the way that works. */
const NOT_OVER_REST = {
  snow_core_natural_language_query: ['This tool does not understand plain English: it looked for the whole sentence in the texts of incidents, and nowhere else',
    'Name the table and the filter: snow_core_records_query, for example { table: "incident", query: "active=true^priority=1" }.'],
  snow_core_natural_language_modify: ['This tool does not understand plain English and changes no record',
    'Name the record and the fields: snow_core_record_modify, for example { table: "incident", sys_id: "...", fields: { priority: "2" } }.'],
  snow_deploy_solution_package_add: [none('a package of update sets'),
    'Give the update sets a common parent, which keeps them together as a batch, then open each complete set and select Export to XML.'],
  // The platform does have a call for this one (`api-reference/rest-apis/cicd-update-set-api.md:869-879`); this server does not make it.
  snow_deploy_deployment_rollback: ['This tool does not back out an update set',
    'Use Back Out on the form (System Update Sets > Local Update Sets; the set complete, with a Release date, never the Default set, and a parent takes its '
    + 'children along), or the CI/CD API: POST /api/sn_cicd/update_set/back_out, with its plugin and role.'],
  snow_ml_anomaly_detector_train: [none('training an anomaly model'),
    'Metric Intelligence builds its models itself, in a daily job, from the metrics that it collects; '
    + 'snow_ml_anomalies_detect compares the values of one field and trains nothing.'],
  snow_core_discovery_scan_exec: [none('starting a discovery'),
    'Open the discovery schedule and select Discover now.'],
  snow_intg_transform_map_exec: [none('running a transform map on an import set'),
    'Use System Import Sets > Run Transform, or send the rows through the Import Set API, which transforms them as they come in; '
    + 'snow_fluent_request_batch can call it when all four switches are on: SCRIPTING, CMDB_WRITE, ATF and NOW_ASSIST.'],
  snow_va_va_topic_add: [none('a Virtual Agent topic'),
    'Build and publish it in Conversational Interfaces > Virtual Agent > Designer.'],
  snow_ntf_notification_schedule: [none('a send time for a notification'),
    'A notification goes out when its condition or event occurs; to send at a set time, use a scheduled job or a flow with a scheduled trigger.'],
  snow_rpt_scheduled_job_trigger: [none('running a scheduled job at once'),
    'Open the job in System Definition > Scheduled Jobs and select Execute Now.'],
  snow_flow_flow_trigger: [none('starting a flow by its sys_id'),
    'A flow starts when its trigger fires; one with a REST API trigger has an endpoint of its own. To try a flow, open it in Workflow Studio and select Test; '
    + 'a script on the server starts it through the FlowAPI.'],
  snow_flow_flow_test: [none('testing a flow'),
    'Open it in Workflow Studio and select Test, on an instance that is not production: a test creates and changes records.'],
  snow_mob_push_notification_send: [none('sending a push message'),
    'A push message goes out with a notification, when its condition or event occurs: System Notification > Create Push Notification.'],
} as const;
type NotOverRest = keyof typeof NOT_OVER_REST;

/** The description of such a tool: whoever would ask for approval reads first that there is nothing to approve. */
export const notOverRestText = (name: NotOverRest): string => `[Unsupported] ${NOT_OVER_REST[name].join('. ')}`;

/** The refusal, for a dispatcher to throw after its gate and before any request. */
export const notOverRest = (name: NotOverRest): ServiceNowError => {
  const [what, way] = NOT_OVER_REST[name];
  return new ServiceNowError(`${what}. Nothing was sent. ${way}`, 'UNSUPPORTED_ON_THIS_INSTANCE');
};
