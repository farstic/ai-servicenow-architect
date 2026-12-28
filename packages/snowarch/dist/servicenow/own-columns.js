// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Columns that the tools filter by on their own account, and that no page of the documentation prints beside their table. An instance leaves out a condition that it cannot
 * read (`markdown/api-reference/rest-apis/c_TableAPI.md:347`): were `sys_cs_message.conversation` called otherwise, everybody's messages would come as this conversation. So
 * each of them is held against the instance as a name of the caller's is (`checkFilter`), once for a session.
 *
 * What counts as printed is a rule of this project and none of the documentation: the column stands as a name within 700 characters of the table's name on some page. It can
 * be wrong both ways: a column that a page prints further away is asked for needlessly, and one that stands near the table by chance is not asked for.
 *
 * tests/tools/own-columns.test.ts compares this list with what the tools ask: a new column is either printed, with its page, or stands here.
 */
const NOT_PRINTED = {
    atf_input_variable: ['model'],
    cmdb_ci_server: ['ip_address', 'serial_number'],
    discovery_schedule: ['active'],
    em_event: ['severity', 'time_of_event'],
    kb_knowledge_base: ['title'],
    ml_solution: ['name', 'solution_type', 'table_name'],
    ml_solution_version: ['solution'],
    pa_dashboards: ['name'],
    pa_indicators: ['active', 'category'],
    pa_process: ['active', 'description', 'name'],
    par_dashboard: ['name', 'title'],
    par_visualization: ['title'],
    rm_epic: ['number', 'project', 'short_description', 'state'],
    rm_scrum_task: ['assigned_to', 'story'],
    rm_sprint: ['number', 'short_description'],
    rm_story: ['active', 'number', 'short_description', 'sprint', 'state'],
    sn_aia_agent: ['record_type'],
    sn_aia_agent_config: ['agent'],
    sn_aia_agent_tool_m2m: ['agent'],
    sn_aia_version: ['target_id'],
    sn_audit_result: ['severity', 'state'],
    sn_compliance_assessment: ['control', 'policy'],
    sn_compliance_policy: ['state'],
    sn_devops_deploy_task: ['pipeline', 'stage', 'status'],
    sn_devops_pipeline: ['active'],
    sn_doc_template: ['active'],
    sn_doc_template_category: ['name'],
    sn_hr_core_case: ['active', 'hr_service', 'subject_person'],
    sn_hr_core_document_template: ['active'],
    sn_hr_core_document_type: ['name'],
    sn_hr_core_profile: ['user'],
    sn_hr_core_service: ['active', 'description', 'name'],
    sn_hr_core_task: ['active', 'parent'],
    sn_hr_le_lifecycle_event: ['employee', 'type'],
    sn_now_assist_skill: ['active'],
    sn_risk_risk: ['category', 'number', 'state'],
    sn_si_incident: ['active', 'category', 'closed_at', 'number', 'severity', 'state'],
    sn_si_playbook: ['active', 'category'],
    sn_ti_observable: ['value'],
    sn_ti_observable_type: ['name'],
    sn_vul_entry: ['state'],
    sn_vul_vulnerable_item: ['active', 'cmdb_ci'],
    sp_instance: ['sp_widget'],
    sp_portal: ['url_suffix'],
    sp_widget: ['description'],
    sys_alias: ['type'],
    sys_app: ['active', 'name', 'scope'],
    sys_atf_failure_insight: ['test_suite_result'],
    sys_atf_result: ['test_suite_result'],
    sys_atf_step: ['test'],
    sys_atf_step_config: ['name'],
    sys_atf_test: ['active'],
    sys_atf_test_suite: ['active', 'name'],
    sys_atf_test_suite_test: ['test', 'test_suite'],
    sys_audit: ['documentkey', 'fieldname', 'tablename'],
    sys_aw_list: ['table', 'title'],
    sys_aw_workspace: ['active'],
    sys_cb_topic: ['active'],
    sys_cb_topic_category: ['name'],
    sys_cs_conversation: ['topic', 'user'],
    sys_cs_message: ['conversation'],
    sys_data_policy2: ['active', 'model_table'],
    sys_data_policy_rule: ['mandatory'],
    sys_data_source: ['name', 'type'],
    sys_email: ['recipients', 'subject'],
    sys_flow_context: ['flow', 'state'],
    sys_hub_action_instance: ['category', 'name'],
    sys_hub_action_type_definition: ['active'],
    sys_hub_flow: ['active', 'category', 'description'],
    sys_hub_subflow: ['active', 'name'],
    sys_import_set: ['state'],
    sys_notif_subscription: ['notification', 'user'],
    sys_properties: ['description'],
    sys_properties_category: ['name'],
    sys_report: ['title'],
    sys_rest_message: ['description', 'name'],
    sys_rest_message_fn: ['rest_message'],
    sys_scope: ['name', 'scope'],
    sys_script: ['active', 'collection'],
    sys_script_client: ['active', 'name', 'type'],
    sys_script_include: ['api_name'],
    sys_security_acl: ['type'],
    sys_sg_mobile_app_config: ['active'],
    sys_sg_mobile_applet: ['app_config'],
    sys_transform_entry: ['map'],
    sys_transform_map: ['name', 'target_table'],
    sys_ui_action: ['action_type', 'active', 'name'],
    sys_ui_hp: ['title'],
    sys_ui_policy: ['short_description', 'table'],
    sys_update_set: ['application', 'is_default', 'name', 'state'],
    sys_update_xml: ['update_set'],
    sys_user_preference: ['user'],
    sys_ux_app_config: ['name'],
    sys_ux_data_broker_transform: ['page'],
    sys_ux_page: ['application', 'name', 'ux_app_config'],
    sys_variable_value: ['document_key', 'variable'],
    sysapproval_approver: ['approver'],
    sysauto: ['active', 'name'],
    sysauto_pa: ['active', 'name'],
    sysauto_trigger_log: ['status', 'sysauto'],
    sysevent_email_action: ['collection', 'event_name', 'name'],
    sysevent_email_template: ['name'],
    sysevent_register: ['description', 'event_name'],
    task_sla: ['stage'],
};
/** The columns of that kind in an encoded query for `table`; of `user.user_name` it is `user`. */
export function ownColumnsIn(table, query) {
    const listed = NOT_PRINTED[table];
    if (!listed || !query)
        return [];
    const names = [...query.replaceAll('^^', '').matchAll(/(?:^|\^)(?:NQ|OR(?!DERBY))?([a-z][\w]*)/g)].map((m) => m[1]);
    return listed.filter((column) => names.includes(column));
}
export const notPrinted = NOT_PRINTED;
/** `active=true` where it is the tool's own word, and not the caller's: he passed no `active` (ARC-09-C349, `unasked` of a query). */
export const activeUnasked = (args = {}) => (args.active === undefined ? ['active=true'] : []);
