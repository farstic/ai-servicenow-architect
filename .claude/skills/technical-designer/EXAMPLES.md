# Technical Designer — Examples

Three gold-standard examples of Technical Designer output. Each example shows the input prompt, the produced design spec, and an explanation of why each choice was made.

---

## Example 1 — Story → component design for SLA breach risk surface on Incident form

### Input prompt

> Technical Designer task: produce a design spec for the SLA breach risk surface on the Incident form per the story below.
>
> Story:
> ```gherkin
> Feature: SLA breach risk surface on Incident form
>   As an itil agent
>   I want the breach risk score and band displayed on the incident form
>   So that I can prioritise interventions before SLAs breach
>
>   Background:
>     Given the user is logged into Service Operations Workspace
>     And the user holds the role itil
>
>   Scenario: High-risk incident shows red badge
>     Given an incident is open
>     And the breach risk score for the incident is 75
>     When the agent opens the incident form
>     Then the SLA Risk badge displays "High" in red
>     And the badge shows the score "75"
>
>   Scenario: Risk score below threshold shows green badge
>     Given an incident is open
>     And the breach risk score is 25
>     When the agent opens the incident
>     Then the SLA Risk badge displays "Low" in green
>
>   Scenario: Risk calculation fails
>     Given the breach risk service is unavailable
>     When the agent opens the incident
>     Then the badge displays "—" with tooltip "Risk unavailable"
> ```
>
> Module: ITSM
> Volume context: ~500K incidents, ~50K active concurrent.
> Sensitive data: none beyond standard ITSM.
> Scoped app prefix: x_acme_itsm
> Pre-approved custom objects: the `x_acme_itsm` scope (the client's ITSM app; the baseline weighed was the global scope). No custom tables.
> Release family: Australia
>
> Surface §3.1 routing-time consults that fire.

### Expected output

**File suggestion:** `clients/acme/itsm/sla-breach-risk-surface-design.md`

```markdown
# SLA Breach Risk Surface — Component Design

| | |
|---|---|
| Parent story | Feature: SLA breach risk surface on Incident form |
| Scope | x_acme_itsm |
| Author | Technical Designer |
| Date | 2026-05-09 |
| Release family | Australia |

## 1. Purpose

Surface the SLA breach risk score and qualitative band ("Low" / "Medium" / "High") on the Incident form within Service Operations Workspace, so itil agents can prioritise interventions on risk before SLA breach occurs. The score is sourced at form-load time from the existing `SLABreachRiskCalculator` Script Include (see x_acme_itsm developer artefact).

## 2. Scope decision

**Scoped:** `x_acme_itsm`. The risk surface is ITSM-domain functionality on the baseline `incident` table; it has no reuse expectations outside the engagement and must be portable as part of the x_acme_itsm app's deployment.

## 3. Data model

No persistent storage proposed. The risk score is computed at form load and rendered transiently. Persistence is rejected because:
- Risk recomputes from historical data continuously; persisting would create staleness.
- Form-load latency budget (sub-200ms for the badge call) accommodates real-time computation per the existing `SLABreachRiskCalculator` performance profile.

If persistence is later required (e.g., for list views or reporting), the recommended design is a stored field (`x_acme_itsm_sla_risk_score`, the app's field on another scope's table *(citation: `markdown/application-development/r_ExampleNamespaceIdentifiers.md`)*) on `incident` populated by an async BR — that is a follow-up design, not in scope here.

**No new tables. No new fields. No indexes.** Section captured explicitly to confirm absence is intentional.

## 4. Access control matrix

The badge is a read-only UI surface. The gates are the execute ACL on the new client-callable wrapper and the calculator's existing role guard (`itil` or system context).

| Component | Operation | Role | Condition | Rationale |
|---|---|---|---|---|
| Client-side badge UI | render | itil | (none — handled by SOW) | The badge is a UI surface; visibility follows the form's existing ACL on `incident`. |
| `SLABreachRiskCalculator.calculateRisk` | execute | itil OR system | implicit in Script Include | Existing role guard preserved; no change required for this design. |
| `SLABreachRiskClient` | execute | itil | (none) | New: users must satisfy an ACL on a client-callable Script Include *(citation: `markdown/api-reference/scripts/c_ScriptIncludes.md`)*. |

One new ACL: the last row.

## 5. Server-side logic outline

**No new calculation logic.** The existing `x_acme_itsm.SLABreachRiskCalculator` Script Include is reused as-is. A new `client_callable` wrapper Script Include is required to expose `calculateRisk` to the Client Script's GlideAjax call:

| Item | Type | Purpose | Inputs | Outputs | Rationale |
|---|---|---|---|---|---|
| `SLABreachRiskClient` | Script Include (client_callable: **true**) | GlideAjax wrapper around `SLABreachRiskCalculator.calculateRisk` | `sysparm_incident_sysid` | JSON: `{ risk, score, basis }` | Client cannot invoke a non-client-callable Script Include directly. The wrapper enforces role check (`itil`) and delegates. **Rationale: server not client because the calculator's data access requires server-side aggregation; Script Include not flow because this is request-response, not event-driven orchestration.** |

The delegation code is the Developer's deliverable.

## 6. Client-side logic outline

| Item | Type | Table | When | Condition | Rationale |
|---|---|---|---|---|---|
| `SLA Risk Badge` | Client Script (onLoad) | incident | onLoad | not `g_form.isNewRecord()` | **Rationale client not server: the badge is a UI affordance, rendered transiently per form load with no side effects on the record.** Calls `new GlideAjax('x_acme_itsm.SLABreachRiskClient')`, `addParam` for `sysparm_name` = `calculateRisk` and `sysparm_incident_sysid` = `g_form.getUniqueValue()`, then `getXMLAnswer(callback)`, and renders the result via a Service Operations Workspace badge component. On error, renders `"—"` with tooltip "Risk unavailable" per the story's third scenario. |

## 7. Process automation outline

**No flows required for this surface.** The badge is render-time only; no event-driven orchestration is needed.

## 8. Integration touchpoints

**None.** The risk calculation reads only from local ServiceNow tables (`task_sla`, `incident`).

## 9. Notifications

**None.** The badge is a UI affordance; no notifications dispatched.

## 10. Performance considerations

**Critical performance budget: form-load + badge render ≤ 200ms.**

- Existing `SLABreachRiskCalculator` profile shows ~80ms for two `GlideAggregate` queries on the `task_sla` historical lookback — within budget.
- The GlideAjax round-trip adds ~50ms typical, ~100ms p95 — total ~130–180ms, within budget.
- Caching: server-side caching is rejected because the calculation is per-incident and must reflect the current SLA state. Per-form-session caching is acceptable but not required — the Client Script can hold the result in a closure for the duration of the form session.
- Async load: the badge SHOULD render asynchronously after form paint (don't block form load on the GlideAjax call): a placeholder first, then the result.

**Consult flag: Performance & Scale Specialist** — fires on volume context (~500K incidents). The existing Script Include profile must be re-validated against current production query plans before go-live.

## 11. Security review

| Concern | Mitigation |
|---|---|
| Privilege escalation via GlideAjax | The execute ACL refuses callers without `itil`, and the wrapper checks `gs.hasRole('itil')` before delegation. They get no result; the badge renders "—". |
| Information disclosure — risk band reveals operational data | The score and band are derived from the caller's already-readable incident; no privilege escalation. |
| Injection via `sysparm_incident_sysid` | The wrapper validates the parameter as a sys_id format (32-char hex) before delegation. |
| Audit | The risk calculation is a read; no audit record is required; auditing records changes, not views. |

**No consult flag.** Sensitive-data classification is "none beyond standard ITSM" and ACLs are minimal.

## 12. CMDB / CSDM impact

**None.** The design touches `incident` and `task_sla` only.

## 13. Test strategy outline

| Coverage area | Test approach |
|---|---|
| Happy path — high score | ATF: open incident with mocked task_sla data producing score=75, assert badge text "High", colour red, score "75". |
| Happy path — low score | ATF: open incident with mocked task_sla data producing score=25, assert badge text "Low", colour green. |
| Risk service unavailable | ATF: temporarily break `SLABreachRiskClient` (rename or fail-fast), open incident, assert badge shows "—" with tooltip. |
| Non-itil caller | ATF: impersonate non-itil user with read access to the incident, confirm the execute ACL refuses the call, badge renders "—". |
| Performance | Load test: 50 concurrent form opens, assert p95 badge-render time <200ms. |

**Hand-off:** ATF Author writes the actual test cases.

## 14. Open questions

OQ-DS-1. **Workspace badge component** — does Service Operations Workspace's UX framework provide a reusable badge component, or does the Client Script render via inline HTML? **ASSUMPTION:** SOW exposes `g_form.getControl()`-compatible badge rendering; confirm with UI/UX Specialist before implementation.
OQ-DS-2. **Tooltip content for the failure case** — "Risk unavailable" is generic. Should this surface the underlying cause (timeout / no SLA / non-itil caller)? Product owner decision.
OQ-DS-3. **Caching policy** — per-form-session caching is recommended but not required; confirm whether the engagement has a standing rule on client-side caching for derived data.

## Downstream handoff manifest

- **Developer** — implements `x_acme_itsm.SLABreachRiskClient` Script Include (client_callable wrapper) with its execute ACL and the `SLA Risk Badge` Client Script.
- **Flow Designer Specialist** — not required. No flows in this design.
- **Integration Specialist** — not required. No integrations in this design.
- **UI/UX Specialist** — consult required for SOW badge component pattern (see OQ-DS-1).

## Consult flags

- **Performance & Scale Specialist** (§3.1) — fires on volume context (~500K incidents). Re-validate existing Script Include against current query plans before go-live.
- **Security & GRC Specialist** — does not fire. ACLs are minimal, no PII.
- **CMDB & CSDM Specialist** — does not fire. No `cmdb_*` access.
- **DevOps / Release Manager** — does not fire. No new scoped app (extending existing x_acme_itsm).
```

### §6.2 post-build manifest

> *Technical design produced. Proposing handoff to Developer for the `SLABreachRiskClient` Script Include and `SLA Risk Badge` Client Script implementations listed in the spec — proceed?*
>
> **Routing-time consult flag (§3.1) standing:** Performance & Scale Specialist, before go-live.
>
> **UI/UX Specialist consult** — OQ-DS-1 (SOW badge component pattern) should be resolved before Developer implementation begins.

### Explanation

The design spec uses all 14 sections in order; an empty section states its rationale, which confirms that the absence is intentional, not an oversight.

The performance section gives the latency budget and flags the §3.1 consult; the security section answers each concern rather than handwaving "ACLs are fine".

The handoff manifest names exactly which builders consume the design. UI/UX Specialist is a consult because Technical Designer doesn't pretend to know the SOW UX framework. The Code Reviewer trigger will fire on the Developer's two JS artefacts, not on this design spec, which is text.

---

## Example 2 — Net-new component: HR Lifecycle Event for Internal Transfer

### Input prompt

> Technical Designer task: design the HR Lifecycle Event for Internal Transfer per the story below.
>
> Story (high-level):
> - As an HR business partner, I want to initiate an Internal Transfer Lifecycle Event when an employee accepts an internal role.
> - The Lifecycle Event creates HR cases for the source manager (offboarding tasks) and target manager (onboarding tasks), and notifies the employee of timelines.
> - The Lifecycle Event integrates with an external HRIS to update the employee's reporting line on the effective date.
>
> Module: HRSD + Integration to Workday HRIS
> Volume: ~50 transfers/month
> Sensitive data: HR PII (employee compensation, reporting line, performance notes excluded)
> Scoped app prefix: x_acme_hrsd
> Pre-approved custom objects: the `x_acme_hrsd` scope (the client's HRSD app; the baseline weighed was the module's own scopes, `sn_hr_core` and `sn_hr_le`). No custom tables: the Jobs records [`sn_hr_core_job`] carry the business titles and the effective date, and the target cost centre and the Workday sync state go on `sn_hr_le_case` as fields — the first rung of the §1.1 hierarchy *(citations: `markdown/api-reference/server-api-reference/hr_ActivitySetAPI.md`, `markdown/employee-service-management/lifecycle-events/adopt-jobs-table.md`)*.
> Release family: Australia
>
> Surface all routing-time consults that fire.

### Expected output

**File suggestion:** `clients/acme/hrsd/internal-transfer-lifecycle-event-design.md`

```markdown
# Internal Transfer Lifecycle Event — Component Design

| | |
|---|---|
| Parent story | Internal Transfer Lifecycle Event (HR business partner initiates on internal role acceptance) |
| Scope | x_acme_hrsd; LE case rules another scope may not create: `sn_hr_le` |
| Author | Technical Designer |
| Date | 2026-05-09 |
| Release family | Australia |

## 1. Purpose

Provide an HR Lifecycle Event in HRSD that, on initiation by an HR business partner, orchestrates the offboarding tasks for the source manager, the onboarding tasks for the target manager, employee communication, and the Workday HRIS reporting-line update on the transfer's effective date. The Lifecycle Event is the single point of coordination for an Internal Transfer.

## 2. Scope decision

**Scoped:** `x_acme_hrsd`, pre-approved in the dispatch envelope over the module's own scopes (`sn_hr_core`, `sn_hr_le`): the scripts and the two Workday sync fields with their role-only field ACLs live in the existing HRSD app. The target cost centre with its data policy, and the ACLs on the LE case with a condition or on the whole table, are created in `sn_hr_le`, the table's own scope: another scope may create neither a mandatory field nor such ACLs *(citation: `markdown/application-development/r_CreationRestrsAcrossAppScopes.md`)*.

## 3. Data model

| Table | Action | Rationale |
|---|---|---|
| `sn_hr_le_case` (baseline) | Extend — three fields | The target cost centre and the Workday sync state have no baseline home, and the LE case is one record per transfer, so they are fields on it — the first rung of the §1.1 hierarchy, a new field on a baseline table. No table. |
| `sn_hr_core_case` (baseline) | Reuse | Activity-level HR cases generated by the LE. |
| `sn_hr_core_job` (baseline) | Reuse | The target job — the LE case's `subject_person_job`, the subject person's business title in the Jobs table — and the source job, the primary job on the employee's HR profile. The target job's start date is the transfer's effective date *(citations: `markdown/api-reference/server-api-reference/hr_ActivitySetAPI.md`, `markdown/employee-service-management/hr-service-delivery/support-hr-users-with-multiple-jobs.md`, `markdown/employee-service-management/lifecycle-events/adopt-jobs-table.md`)*. |

Weighed and not used: Job Profile [`sn_hr_core_job_profile`] and Position [`sn_hr_core_position`] are baseline *(citation: `markdown/employee-service-management/hr-service-delivery/components-installed-with-case-and-knowledge-management.md`)*, but the corpus documents no cost centre on them or on a job, and the titles already come from the Jobs records.

### New fields on `sn_hr_le_case`

| Name | Type | Label | Mandatory | Default | Reference | Description |
|---|---|---|---|---|---|---|
| `u_cost_center` (in `sn_hr_le`) | reference | Target cost centre | on Internal Transfer LEs (data policy) | — | `cmn_cost_center` | Cost-centre alignment for the new role. |
| `x_acme_hrsd_workday_sync_status` | choice | Workday sync status | no | (empty) | — | Values: pending, in_progress, success, failed. Empty on every other LE; a before rule sets `pending` (Section 5). |
| `x_acme_hrsd_workday_sync_attempts` | integer | Workday sync attempts | no | 0 | — | Used by retry logic. |

### Indexes

| Index | Columns | Rationale |
|---|---|---|
| `idx_workday_sync_status` | `x_acme_hrsd_workday_sync_status` | The scheduled job's "ready-to-sync transfers" query filters on it. Created by hand on each instance: update sets do not carry indexes *(citation: `markdown/application-development/deploy-your-app.md`)*. |

## 4. Access control matrix

| Table | Operation | Role | Condition | Rationale |
|---|---|---|---|---|
| `sn_hr_le_case` (Internal Transfer LE) | create | `x_acme_hrsd.hr_business_partner` | (none: a new record's fields are empty) | HRBPs initiate transfers. The baseline role for creating LE cases is `sn_hr_le.case_writer` *(citation: `markdown/employee-service-management/lifecycle-events/create-hr-lifecycle-event-case.md`)*. |
| `sn_hr_le_case` | read | no employee ACL added | — | Whether the transferring employee sees their LE case as its subject person is left to the HR service's **Show case to subject person** option (Employee Service Center only), which shows the HR case to the subject person when it is created *(citation: `markdown/employee-service-management/hr-service-delivery/configure-hr-service.md`)*, and the design selects that option on the Internal Transfer HR service, because the Section 9 notification points the employee to the HR case. Users such as the case's Opened for, Opened by, Watch list and Collaborators keep access to it even where a COE security policy restricts it, and `sn_hr_le_case` is one of the tables those policies secure *(citations: `markdown/employee-service-management/hr-service-delivery/hr-create-coe-security-policy.md`, `markdown/employee-service-management/hr-service-delivery/hr-coe-security-policies.md`)*. Employees hold client roles such as `sn_hr_core.hrsm_employee`, which client role assignment rules assign *(citations: `markdown/employee-service-management/hr-service-delivery/components-installed-with-case-and-knowledge-management.md`, `markdown/employee-service-management/hr-service-delivery/c_ClientRoles.md`, `markdown/employee-service-management/hr-service-delivery/t_ClientRoleAssignRules.md`)*. |
| `sn_hr_le_case` (Internal Transfer LE) | read | `x_acme_hrsd.hr_business_partner` | `assigned_to` = current user | HRBPs read the transfers assigned to them. Confirm that no baseline HR ACL grants this role wider read: where two or more ACLs match, passing any one of them grants access *(citation: `markdown/platform-security/access-control/exploring-access-control-list.md`)*. |
| `sn_hr_le_case`, and field-level on its `u_cost_center` | write | `x_acme_hrsd.hr_business_partner` | HR service = Internal Transfer AND `assigned_to` = current user AND the LE is open | HRBPs set the target cost centre while the transfer is open; the table ACL and the field ACL must both pass *(citation: `markdown/platform-security/access-control/exploring-access-control-list.md`)*. |
| `sn_hr_le_case.x_acme_hrsd_workday_sync_status`, `x_acme_hrsd_workday_sync_attempts` field-level | write | `sn_hr_core.admin` | (none) | The sync job writes them in system context; admins correct them by hand. Role only: another scope's ACL carries no condition. |
| `sn_hr_le_case.x_acme_hrsd_workday_sync_status` field-level | read | `sn_hr_core.case_reader` | Deny-Unless: anyone without the role is denied | Sync status is operational metadata, not employee-facing. A Deny-Unless ACL denies access unless its role, condition and script requirements are met, and it is evaluated before Allow-If ACLs; a user who passes it gets access only when a matching Allow-If ACL permits it, or by default when no Allow-If ACL matches *(citation: `markdown/platform-security/access-control/acl-denial-behavior.md`)*. The role reads all HR cases; HR agents and HR admins hold it: the HR agent role `sn_hr_core.basic` contains `sn_hr_core.case_writer` and through it `sn_hr_core.case_reader`, and `sn_hr_core.admin` contains `sn_hr_core.manager`, which contains `sn_hr_core.basic` *(citation: `markdown/employee-service-management/hr-service-delivery/components-installed-with-case-and-knowledge-management.md`)*. |

## 5. Server-side logic outline

| Item | Type | Table | When | Order | Condition | Rationale |
|---|---|---|---|---|---|---|
| `SyncToWorkday` | Scheduled Job | (no table) | daily 06:00 AEST | n/a | n/a | Queries Internal Transfer `sn_hr_le_case` records, not Draft or Cancelled, whose target job has started AND `x_acme_hrsd_workday_sync_status IN (pending, failed)` AND `x_acme_hrsd_workday_sync_attempts < 5`. Calls the Workday HR spoke per record. **Scheduled not BR because the trigger is date-based, not event-based.** |
| `WorkdayTransferUtils` | Script Include | n/a | n/a | n/a | n/a | Encapsulates the Workday call (input shaping, response parsing, retry-status update). Called by `SyncToWorkday` and the Workday subflow. **Script Include not inline because both reuse it.** |
| `SetWorkdaySyncPending` | Business Rule | `sn_hr_le_case` | before insert | 100 | HR service = Internal Transfer | **Set field values**: `x_acme_hrsd_workday_sync_status` = `pending`. **BR not flow because the value belongs to the first save; no script, because a before rule on another scope's table may only set values** *(citation: `markdown/application-development/r_CreationRestrsAcrossAppScopes.md`)*. |
| `Require Target Cost Centre` | Data Policy, created with its field in `sn_hr_le` (from `x_acme_hrsd` it could not make a field mandatory); try it on the instance first (OQ-DS-6) | `sn_hr_le_case` | insert and update | n/a | HR service = Internal Transfer AND state is neither Draft, in which the case is created, nor Cancelled *(citation: `markdown/employee-service-management/lifecycle-events/create-hr-lifecycle-event-case.md`)* | Makes `u_cost_center` mandatory on transfers only, on every route into the table: by default a data policy applies to all GlideRecord operations, the REST Table API and Scripted REST APIs included, and to the form as a client-side UI policy *(citation: `markdown/platform-administration/c_DataPolicy.md`)*. **Data policy, not a dictionary mandatory, because the field stays optional on every other LE; and no separate UI policy, because the data policy already applies on the form.** |

No effective-date rule: the effective date is the target job's start date, held on the job record.

## 6. Client-side logic outline

**Not applicable.** The `Require Target Cost Centre` data policy (Section 5) applies on the transfer form as a client-side UI policy by default, so no UI policy or Client Script is needed *(citation: `markdown/platform-administration/c_DataPolicy.md`)*.

## 7. Process automation outline

| Item | Type | Trigger | Inputs | Outputs | Step list (high-level) | Error handling |
|---|---|---|---|---|---|---|
| `Internal Transfer` LE type | Activity sets of the LE type [`sn_hr_le_type`] that the Internal Transfer HR service names | Three sets: Immediate; Date, 7 days before and 1 day before the start date of `subject_person_job` *(citations: `markdown/employee-service-management/lifecycle-events/le-activity-set-trigger-types.md`, `markdown/employee-service-management/lifecycle-events/adopt-jobs-table.md`)* | LE case | (none — orchestrates only) | 1) Immediate: Notification activity to the employee. 2) 7 days before: Fulfiller activity (HR Service) that opens the source-manager offboarding HR case. 3) 1 day before: the same for the target-manager onboarding HR case *(citation: `markdown/employee-service-management/lifecycle-events/configure-hr-lifecycle-event-activity.md`)*. | The HRBP follows the status of the sets and activities on the LE case *(citation: `markdown/employee-service-management/lifecycle-events/create-hr-lifecycle-event-case.md`)* — no custom state value. |
| `WorkdaySyncOnDemand` | Subflow | Called from scheduled job per record | LE case sys_id | Updated `x_acme_hrsd_workday_sync_status` | 1) Call `WorkdayTransferUtils.syncReportingLine` through the Workday HR spoke. 2) Update the LE case's sync fields. 3) On success, append note to LE case. 4) On failure, increment attempt count; if ≥5, escalate to HR admin. | Built into the subflow. |

**Hand-off note:** the LE type, its sets and its HR service are HRSD configuration, not a flow. Flow Designer Specialist consumes the subflow outline and produces the actual flow design.

## 8. Integration touchpoints

| Direction | System | Purpose | Auth | Payload | Volume | MID Server |
|---|---|---|---|---|---|---|
| Outbound | Workday HRIS | Update employee reporting line, cost centre, role title | OAuth 2.0, configured for the baseline Workday HR spoke on each instance — no custom Connection & Credential Alias *(citations: `markdown/integrate-applications/integration-hub/workday-hr-spoke.md`, `markdown/integrate-applications/integration-hub/configs-workday-hr-soap-oauth.md`)* | The spoke's Change Job action (transfers, promotions, lateral moves) and Change Organization action (cost center); the corpus lists no inputs for either — see OQ-DS-3 *(citation: `markdown/integrate-applications/integration-hub/workday-hr-spoke.md`)* | ~50/month, batched daily | Required if Workday is on-prem proxy; cloud Workday tenant: not required. **Confirm with Acme network team (Open Question).** |

**Hand-off note:** Integration Specialist consumes this list and produces the integration architecture spec, including the retry pattern (the attempt count on the LE case, HR admin escalation after five), the Workday HR spoke's OAuth 2.0 configuration, and the `WorkdayTransferUtils` Script Include's spoke invocation pattern.

## 9. Notifications

| Item | Trigger | Recipient | Content | Channel |
|---|---|---|---|---|
| Employee transfer comms | The Immediate set's Notification activity | Employee (subject_person) | "Your transfer to <target role> is scheduled for <effective date>. See HR case for details." | Email. |
| HR admin escalation | `x_acme_hrsd_workday_sync_attempts` ≥ 5 | HR admin group | "Workday sync for transfer <LE case number> failed 5 attempts. Manual intervention required." | Email + in-platform task. |

## 10. Performance considerations

- Volume is low (~50/month) — no scale concerns for the LE itself.
- The scheduled job processes all due transfers in a single 06:00 AEST run. At ~50/month with ~5 ready per day, this is well within batch budget.
- Workday API latency: assume 500–1500ms per call. Sequential processing is acceptable at this volume; parallelisation not required.

**Consult flag: Performance & Scale Specialist — does not fire.** Volume well below 1M record threshold; no async/batch design pressure.

## 11. Security review

| Concern | Mitigation |
|---|---|
| HR PII in transit to Workday | OAuth 2.0 over TLS 1.2+ through the Workday HR spoke's configuration, managed by the Integration Specialist; no PII logged outside the HR case tables. |
| HR PII on the LE case | A field-level Deny-Unless ACL on `x_acme_hrsd_workday_sync_status` requires `sn_hr_core.case_reader`, which HR agents and HR admins hold, so a user without it cannot read it, such as an employee whose only HR role is `sn_hr_core.hrsm_employee`, which contains no other role *(citation: `markdown/employee-service-management/hr-service-delivery/components-installed-with-case-and-knowledge-management.md`)*; Section 4 settles what employees and HRBPs read, and the baseline HRSD ACLs govern the rest. |
| Workday credential leakage | The credential lives in the spoke's OAuth 2.0 configuration, never in code. Integration Specialist owns this design. |
| Audit | Confirm **Audit** is set on `sn_hr_le_case` itself: it is not inherited *(citation: `markdown/platform-security/exploring-auditing.md`)*. |

**Consult flag: Security & GRC Specialist — fires.** HR PII in scope; non-trivial field-level ACLs on the LE case; outbound integration with regulated employee data. Recommend Security & GRC review of:
- The ACL matrix above (especially the field-level Deny-Unless ACL on `x_acme_hrsd_workday_sync_status`).
- The Integration Specialist's Workday auth and data-in-transit pattern.
- Audit retention for the three new LE case fields.

## 12. CMDB / CSDM impact

**None.** No `cmdb_*` access. Cost centre is referenced from `cmn_cost_center` *(citation: `markdown/application-development/app-engine-studio/add-data.md`)*, which is HR/Finance domain, not CMDB.

## 13. Test strategy outline

| Coverage area | Test approach |
|---|---|
| LE initiation creates correct sub-cases | ATF: HRBP initiates LE, assert the sets trigger and the source-manager and target-manager HR cases are created. |
| Effective date from the target job | ATF: initiate an Internal Transfer LE whose `subject_person_job` starts on a known date; assert the offboarding and onboarding cases are opened 7 days and 1 day before it. |
| Target cost centre required | ATF: move an Internal Transfer LE without a target cost centre out of Draft; assert the form will not save, and that a server-side script making the same update is rejected by the data policy. |
| Workday sync happy path | ATF + integration mock: scheduled job runs, mock Workday returns success, assert status = success and LE case has confirmation note. |
| Workday sync retry | ATF + integration mock: mock Workday returns 500, assert `x_acme_hrsd_workday_sync_attempts` increments and re-runs next day. |
| Workday sync escalation | ATF + integration mock: 5 consecutive failures, assert HR admin escalation notification dispatched. |
| ACL — HRBP cannot read others' transfers | ATF: HRBP A initiates transfer; HRBP B attempts read; assert ACL denies. |

## 14. Open questions

OQ-DS-1. **Workday tenant deployment** — cloud or on-prem? Drives MID Server requirement (Section 8). Open Question for Acme infra team.
OQ-DS-2. **Effective date source** — the design takes the target job's start date. Confirm with HR that the target job record exists, with its start date, before the LE starts.
OQ-DS-3. **Workday API contract** — the spoke's Change Job and Change Organization actions cover the transfer and the cost centre, and the corpus lists no inputs for them; confirm their inputs with Integration Specialist (next handoff).
OQ-DS-4. **Source manager change scenarios** — what happens if the source manager changes between LE initiation and effective date? Out of scope here; flag for product owner.
OQ-DS-5. **Compensation changes** — explicitly out of scope per the input. Compensation flows through a separate Lifecycle Event.
OQ-DS-6. **Scope access** — new fields from `x_acme_hrsd` need **Can read** and **Allow configuration** on `sn_hr_le_case` *(citation: `markdown/application-development/c_ExampleGrantingAccessToConfigRecs.md`)*, and the sync scripts **Can update**; the corpus does not print the table's settings. Check them, and try the data policy in `sn_hr_le`, on the instance before build.

## Downstream handoff manifest

- **Developer** — implements the `SyncToWorkday` Scheduled Job and the `WorkdayTransferUtils` Script Include, and configures the three fields, the ACLs, the before rule and the `Require Target Cost Centre` Data Policy, each in the scope named above.
- **Flow Designer Specialist** — designs the `WorkdaySyncOnDemand` Subflow per Section 7 outline.
- **Integration Specialist** — designs the Workday HR spoke invocation and its OAuth 2.0 configuration — no custom alias — and the retry pattern `WorkdayTransferUtils` uses.
- **HRSD Specialist** — consult on the LE type, its three activity sets, its HR service and the notification template.

## Consult flags

- **Performance & Scale Specialist** (§3.1) — does not fire (~50/month volume).
- **Security & GRC Specialist** (§3.1) — fires. HR PII in scope, non-trivial ACLs, regulated outbound integration.
- **CMDB & CSDM Specialist** (§3.1) — does not fire.
- **DevOps / Release Manager** (§3.1) — does not fire (existing scoped app, not new).
- **Licensing & Entitlement** (§3.1) — fires: the Workday HR spoke requires an Integration Hub subscription *(citation: `markdown/integrate-applications/integration-hub/workday-hr-spoke.md`)*.
```

### §6.2 post-build manifest

> *Technical design produced. Proposing handoffs:*
>
> 1. *Developer for the `SyncToWorkday` Scheduled Job and the `WorkdayTransferUtils` Script Include, with the `Require Target Cost Centre` Data Policy, the before rule, the ACLs and the three LE case fields — proceed?*
> 2. *Flow Designer Specialist for the Workday Sync Subflow design — proceed?*
> 3. *Integration Specialist for the Workday HR spoke invocation, its OAuth 2.0 configuration and the retry design — proceed?*
>
> **Standing routing-time consults (§3.1):**
> - **Security & GRC Specialist** — fires on HR PII + non-trivial ACL design + outbound regulated integration.
> - **Licensing & Entitlement** — fires on the Integration Hub subscription the Workday HR spoke requires.
>
> **Domain consults:**
> - **HRSD Specialist** — consult recommended on the LE type and activity-set configuration before the build.

### Explanation

Three builders consume the spec (Developer, Flow Designer Specialist, Integration Specialist), so it uses tables, not prose.

Section 2 decides the scope record by record: what another scope may not create on `sn_hr_le_case` is built in `sn_hr_le`, the rest in the approved app.

The rationale column on the server-side list is mandatory ("scheduled not BR because…", "data policy, not a dictionary mandatory, because…"): without it, the design is just a list, and the Developer can't second-guess the choices.

The LE type with its activity sets does the orchestration, and no custom flow rebuilds it. Technical Designer doesn't pretend to know HRSD's activity-set conventions: that's a domain expert handoff.

OQ-DS-4 (source manager change scenarios) is a real question that the input didn't cover: it is surfaced, not designed.

---

## Example 3 — Scoped-app structure design for new CSM Customer Portal extension

### Input prompt

> Technical Designer task: design the scoped-app structure for a new Acme CSM Customer Portal extension that adds case-deflection AI on the customer-facing portal.
>
> Story:
> - As a customer using the portal, I want AI-driven case deflection that suggests KB articles before I submit a case.
> - The deflection AI calls a Now Assist skill on the platform.
> - If deflection succeeds (customer accepts an article), no case is created. If deflection fails, the customer's draft is preserved and a case is submitted.
>
> Module: CSM + Now Assist
> Volume: ~10K case submissions/month attempted; deflection rate target 30% (~3K deflections/month).
> Sensitive data: customer-supplied case content (varies; assume none until classified).
> Scoped app prefix: x_acme_csm_portal (NEW scoped app)
> Pre-approved custom objects: the new `x_acme_csm_portal` scope, approved over the existing `x_acme_csm` scope, and the table `x_acme_csm_portal_deflection_event`, approved over Self-Service Analytics, which measures deflection outcomes from activity patterns but does not keep which articles the skill suggested on each attempt *(citation: `markdown/servicenow-platform/knowledge-management/ssa-concepts.md`)*.
> Release family: Australia
>
> Surface all routing-time consults that fire.

### Expected output

**File suggestion:** `clients/acme/csm/customer-portal-deflection-design.md`

```markdown
# Customer Portal AI Case Deflection — Component Design

| | |
|---|---|
| Parent story | AI-driven case deflection on Acme Customer Portal |
| Scope | x_acme_csm_portal (NEW) |
| Author | Technical Designer |
| Date | 2026-05-09 |
| Release family | Australia |

## 1. Purpose

Add AI-driven case deflection to the Acme customer-facing portal. Before a customer submits a case, the deflection skill (a Now Assist skill backed by AI Search over the published Knowledge Base; OQ-DS-3 weighs the shipped case form first) suggests relevant KB articles. If the customer accepts an article, the case submission is abandoned and a deflection event is logged. If not, the case is submitted with the customer's draft preserved.

## 2. Scope decision

**New scoped app: `x_acme_csm_portal`,** pre-approved in the dispatch envelope over the existing `x_acme_csm` scope. The approval rests on the extension's own deployment cadence: it should not co-deploy with the existing `x_acme_csm` scoped app. The portal extension is also a candidate for App Repository distribution to other Acme business units in future, which requires a clean scope boundary now.

**DevOps / Release Manager consult fires** — new scoped app warrants a deployment-pipeline review.

## 3. Data model

| Table | Action | Rationale |
|---|---|---|
| `sn_customerservice_case` (baseline) | Reuse | Standard CSM cases. |
| `x_acme_csm_portal_deflection_event` | Net-new, pre-approved | One record per deflection attempt: which articles the skill suggested and which, if any, the customer accepted — the part Self-Service Analytics does not keep. Used for skill tuning. Deflection outcomes and the deflection rate are assumed to come from Self-Service Analytics, whose scheduled job stores matched outcomes in Deflection Metric [`ssa_deflection_metric`] *(citation: `markdown/servicenow-platform/knowledge-management/ssa-concepts.md`)* — an assumption, see OQ-DS-6. |

### `x_acme_csm_portal_deflection_event` field list

| Name | Type | Label | Mandatory | Default | Reference | Description |
|---|---|---|---|---|---|---|
| `session_id` | string(64) | Session ID | yes | — | — | Portal session correlation. |
| `customer_account` | reference | Customer account | yes | — | `customer_account` | Account submitting. |
| `attempted_subject` | string(255) | Attempted subject | yes | — | — | Customer's draft case subject. |
| `suggested_articles` | string(2000) | Suggested articles (JSON) | no | — | — | JSON array of `{ article_sys_id, score }`. |
| `accepted_article` | reference | Accepted article | no | — | `kb_knowledge` | Set if customer accepted; null if not. |
| `sys_created_on` | glide_date_time | Created | auto | — | — | System field; do not add. |

### Indexes

| Index | Columns | Rationale |
|---|---|---|
| `idx_account_created` | `customer_account`, `sys_created_on` | Per-customer review of suggestions and acceptances. |
| `idx_session` | `session_id` | Reconciliation if portal logs and platform logs need correlation. |

## 4. Access control matrix

| Table | Operation | Role | Condition | Rationale |
|---|---|---|---|---|
| `x_acme_csm_portal_deflection_event` | create | no role granted | — | No user creates it; the subflow writes it, run as system user. |
| `x_acme_csm_portal_deflection_event` | read | `sn_customerservice_agent` | `customer_account = caller account` | CSM agents see deflection events for accounts they support. |
| `x_acme_csm_portal_deflection_event` | read | `csm_admin` | (none) | Admins see all. |
| `x_acme_csm_portal_deflection_event` | write | (none) | (none) | Read-only after creation. Audit integrity. |
| `x_acme_csm_portal_deflection_event.attempted_subject` | read | `sn_customerservice_agent` | `customer_account = caller account` | Subject may contain customer-confidential text; restrict to entitled agents. |

## 5. Server-side logic outline

| Item | Type | Table | When | Order | Condition | Rationale |
|---|---|---|---|---|---|---|
| `LogDeflectionEvent` | Script Include | n/a | n/a | n/a | n/a | Public method `logEvent(sessionId, accountSysId, subject, suggestedArticles, acceptedArticleOrNull)`. Called by the portal flow after each deflection attempt. **Script Include not inline because the accept and decline paths of the callback both use it.** |

No deflection-rate job: Self-Service Analytics is assumed to supply the rate (Section 3, OQ-DS-6).

## 6. Client-side logic outline

**Not applicable.** The portal is its own UI surface (Service Portal widget); customer-facing client logic lives in the widget, not as Client Scripts on the case form. The widget design is owned by **UI/UX Specialist**.

## 7. Process automation outline

| Item | Type | Trigger | Inputs | Outputs | Step list (high-level) | Error handling |
|---|---|---|---|---|---|---|
| `Portal Deflection Orchestrator` | Subflow | Called from the Service Portal widget on customer subject submission, and again when the customer accepts or declines | session_id, account, subject text; on the second call the suggestions and the accepted article | { suggested_articles, status } | 1) First call: call Now Assist deflection skill (see Section 8). 2) Return suggested articles to widget. 3) Second call: call `LogDeflectionEvent` with the suggestions and the accepted article, if any. 4) If declined, allow widget to submit case via standard CSM portal path. | If Now Assist skill fails or times out (>3s), return empty suggestions; widget falls back to standard case-submission path. |

**Hand-off note:** Flow Designer Specialist consumes this outline and produces the actual subflow design.

## 8. Integration touchpoints

| Direction | System | Purpose | Auth | Payload | Volume | MID Server |
|---|---|---|---|---|---|---|
| Internal | Now Assist deflection skill | Suggest KB articles for a customer subject | Platform-internal (no external auth) | { subject, account_context } → { articles: [{article_sys_id, score}] } | ~10K/month | n/a |

**No external integrations.** The Now Assist skill is platform-internal.

**Hand-off note:** Now Assist Specialist designs the deflection skill itself (prompt, tools, confidence thresholds, governance via AI Control Tower). Integration Specialist not required for this design.

## 9. Notifications

**Not applicable for this surface.** Customer-facing notifications during deflection are part of the widget UX, not platform-side. CSM agents receive standard case-creation notifications via baseline CSM (no change).

## 10. Performance considerations

- Deflection skill latency: budget ≤ 2 seconds (perceptual budget for "while customer waits"). Now Assist Specialist must validate this against the chosen LLM and AI Search index size.
- Volume: ~10K/month attempted, ~250 peak per business day, ~30 per business hour. Concurrent peak: ~3 skill calls; provider throughput limit not documented: verify.
- `x_acme_csm_portal_deflection_event` write rate: ~10K/month, no concern.

**Consult flag: Performance & Scale Specialist — does not fire** at this volume. The 2-second perceptual latency budget on the skill is a Now Assist concern, not a platform-scale concern.

## 11. Security review

| Concern | Mitigation |
|---|---|
| Customer-supplied subject text — could contain PII or competitive-sensitive content | Logged to `x_acme_csm_portal_deflection_event.attempted_subject` with field-level read restriction (Section 4). Now Assist skill governance must address content classification (Now Assist Specialist scope). |
| KB article exposure to customers without entitlement | The deflection skill must filter suggestions to KBs published to the customer's portal context. Now Assist Specialist owns this filtering logic. |
| Deflection-event tampering | Read-only after creation (Section 4); no write ACLs. **Audit** is set on the table. |
| Cross-account leakage in deflection-event reads | ACL condition `customer_account = caller account` enforced for `sn_customerservice_agent`. |

**Consult flag: Security & GRC Specialist — fires.** Customer-supplied content logged to the platform; non-trivial ACLs; new scoped app crossing into customer-facing surface. Security & GRC review of:
- The field-level ACL on `attempted_subject`.
- The deflection skill's content-classification policy (delegated to Now Assist Specialist).
- Audit retention policy for `x_acme_csm_portal_deflection_event`.

## 12. CMDB / CSDM impact

**None.** No `cmdb_*` access.

## 13. Test strategy outline

| Coverage area | Test approach |
|---|---|
| Deflection happy path — customer accepts | ATF + skill mock: customer submits subject, mock skill returns articles, customer accepts → assert no case created and the deflection event records the accepted article. |
| Deflection rejected | ATF + skill mock: customer rejects suggestions, submits case → assert case created and the deflection event holds the suggestions with no accepted article. |
| Deflection abandoned | ATF: customer closes portal session without accepting or submitting → assert no deflection event is written and no case is created: the subflow logs only on the widget's accept or decline callback. |
| Skill timeout fallback | ATF + skill mock with 5s delay: assert widget falls back to standard case path, no skill suggestions returned. |
| ACL — agent cannot read other accounts | ATF: agent A reads x_acme_csm_portal_deflection_event for account B → assert denied. |
| Performance — skill latency | Load test: 50 concurrent customer submissions, assert p95 skill round-trip ≤ 2s. |

## 14. Open questions

OQ-DS-1. **Customer-content classification policy** — does Acme have a published policy on what customer-submitted text can be logged to the platform vs. tokenised/redacted? Decision required before go-live. Routing to Security & GRC Specialist.
OQ-DS-2. **Portal widget design** — the Service Portal widget UX (suggestion display, accept/decline interactions, draft preservation) is owned by UI/UX Specialist; this design covers only the platform-side surface.
OQ-DS-3. **Deflection skill design** — first weigh the shipped record producer *Create case for a product (Otto)*: it shows Genius Results and related articles on the case form before Submit, and a copy serves another case type *(citations: `markdown/customer-service-management/using-ai-search-with-q-a-within-the-portal-form.md`, `markdown/customer-service-management/now-assist-for-csm/set-up-now-assist-in-the-portal-case-form.md`)*; only what it lacks needs a skill, a widget and a subflow. The Now Assist skill itself (prompt, tools, confidence routing, AI Control Tower governance) is owned by Now Assist Specialist; this design covers only the platform integration point.
OQ-DS-4. **Multi-language support** — is the deflection skill expected to support multiple languages? Drives Now Assist Specialist's skill design.
OQ-DS-5. **Deflection-event retention** — how long do we keep deflection events for skill tuning? 12 months default; confirm with Acme legal.
OQ-DS-6. **Self-Service Analytics activity** — Self-Service Analytics derives deflection outcomes from recorded activity types (for example, viewed knowledge article, submitted positive feedback) within a configured window, and needs the Self-Service Analytics Core plugin (`com.snc.self_service_analytics_core`). Confirm that the widget's accept and decline are recorded as activities it reads; if they are not, the 30% target cannot be measured from it *(citations: `markdown/servicenow-platform/knowledge-management/ssa-concepts.md`, `markdown/servicenow-platform/knowledge-management/self-service-analytics.md`)*.

## Downstream handoff manifest

- **Developer** — implements the `LogDeflectionEvent` Script Include.
- **Flow Designer Specialist** — designs the `Portal Deflection Orchestrator` Subflow per Section 7 outline.
- **Now Assist Specialist** — designs the deflection skill, its prompt, tool list (AI Search wrapper), confidence thresholds, and AI Control Tower governance.
- **UI/UX Specialist** — designs the Service Portal widget for customer-facing interaction.
- **Reporting & Analytics Specialist** — designs the deflection reporting on Self-Service Analytics' Deflection Metric [`ssa_deflection_metric`].

## Consult flags

- **Performance & Scale Specialist** (§3.1) — does not fire at platform-side volume.
- **Security & GRC Specialist** (§3.1) — fires. Customer-supplied content logged; non-trivial ACLs; new scoped app crossing customer-facing surface.
- **CMDB & CSDM Specialist** (§3.1) — does not fire.
- **DevOps / Release Manager** (§3.1) — fires. New scoped app warrants deployment-pipeline review and App Repository distribution policy decision.
```

### §6.2 post-build manifest

> *Technical design produced. Proposing handoffs, 2 and 3 once OQ-DS-3 is settled:*
>
> 1. *Developer for the `LogDeflectionEvent` Script Include — proceed?*
> 2. *Flow Designer Specialist for the Portal Deflection Orchestrator Subflow — proceed?*
> 3. *Now Assist Specialist for the deflection skill design (prompt, tools, governance) — proceed?*
>
> **Standing routing-time consults (§3.1):**
> - **Security & GRC Specialist** — fires. Customer content + new scoped app + non-trivial ACLs.
> - **DevOps / Release Manager** — fires. New scoped app warrants deployment-pipeline and App Repository review.
>
> **Additional handoffs:**
> - **UI/UX Specialist** — Service Portal widget design (customer-facing UX).
> - **Reporting & Analytics Specialist** — deflection reporting on Self-Service Analytics' Deflection Metric.

### Explanation

This design exercises **multiple consult flags simultaneously** and surfaces **multiple builder handoffs**. Technical Designer's job is to identify all of these correctly and refuse to encroach on their territory: Section 6 is "Not applicable" with a rationale pointing to UI/UX Specialist, and Section 8 hands the skill itself to Now Assist Specialist.

The ACL matrix in Section 4 has a **field-level** restriction on `attempted_subject` (customer-supplied content) — an anti-pattern guard against logging PII without protection.

OQ-DS-1 (customer-content classification policy) routes to Security & GRC Specialist rather than being resolved here: Technical Designer surfaces what cannot be answered without policy input.

---

*End of Technical Designer EXAMPLES.md v1.0.*
