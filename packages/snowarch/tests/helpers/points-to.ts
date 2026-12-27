// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/** The tables that the columns of these point to: a tool asks the dictionary for them, because no page prints the columns. */
export const POINTS_TO: Record<string, string[]> = {
  sys_properties_category_m2m: ['sys_properties', 'sys_properties_category'], clm_m2m_contract_asset: ['alm_asset', 'ast_contract'], sn_risk_m2m_risk_control: ['sn_risk_risk', 'sn_compliance_control'],
  svc_ci_assoc: ['cmdb_ci_service', 'cmdb_ci'], sc_cat_item_category: ['sc_cat_item', 'sc_category'], io_set_item: ['item_option_new_set', 'sc_cat_item'], item_option_new: ['sc_cat_item', 'item_option_new_set'],
  sys_atf_test_suite: ['sys_atf_test_suite'], sn_doc_template: ['sn_doc_template_category'], sn_hr_core_document_template: ['sn_hr_core_document_type'],
  sys_cb_topic: ['sys_cb_topic_category'], sys_cs_topic: ['sys_cb_topic_category'],
};
