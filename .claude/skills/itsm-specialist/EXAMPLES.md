# ITSM Specialist v2.0 — Examples

Three gold-standard examples of ITSM Specialist gateway output. One per §1.1 verdict (A — fully baseline, B — baseline extension, C — §1.1 halt). Each example shows the input dispatch envelope, the whole reply (the answer, here without its block of steps, then the full 5-Part Constraint Envelope) and why each choice was made. With the steps in place, Parts 1, 2 and 4 point up to them instead of repeating them; the Architect's own `Proposal:` line is left out too.

---

## Example 1 — Verdict A (Fully Baseline)

### Input dispatch envelope

> **Domain Expert dispatch — ITSM Specialist gateway**
>
> **Request:** "We need to escalate P1 and P2 incidents to the on-call duty manager if they're not acknowledged within 15 minutes. The escalation should email the duty manager and add a work note explaining the escalation."
>
> Module: ITSM
> Volume: ~500K incidents/year, ~50K active concurrent
> Sensitivity: standard ITSM (no PII beyond caller name and email)
> Engagement: Acme — uses baseline `cmn_rota` for on-call, has `Major Incident Management` plugin active, no current state-model customisations.
> Release family: Australia

### Expected gateway output

```markdown
Configure the baseline on-call escalation: a trigger rule on P1 and P2 incidents and an escalation policy that emails the duty manager after 15 minutes without an acknowledgement. No new table or field is needed. One doubt: if the escalation does not write your work note, one business rule adds it.

**Your decisions:**
OQ-EV-1. **Acknowledgement definition.** Baseline counts an accepted on-call notification, which also assigns the incident. Does the business also count an engineer who assigns the incident by hand? Proposed default: the accepted notification.
OQ-EV-2. **15-minute timer reference point.** The policy counts from the first on-call notification, when the trigger rule fires, not from the creation of the incident. Is that acceptable? Proposed default: yes.
OQ-EV-3. **Re-escalation behaviour.** If the duty manager does not acknowledge within another 15 minutes, who is next? One more step in the policy; proposed default: out of scope.

# ITSM Specialist Gateway Response — P1/P2 incident escalation to on-call duty manager on 15-min no-acknowledgement (Phase 1 Step 5)

## Part 1 — OOB Process Map

This request touches three core baseline ITSM processes: incident lifecycle, on-call escalation, and baseline notifications.

### Incident lifecycle (relevant subset)

- `incident.priority` is set to 1 (Critical) or 2 (High) by the baseline Priority Lookup Rules from the incident's `impact` and `urgency` *(citation: `markdown/it-service-management/incident-management/def-prio-lookup-rules.md`)*.
- `incident.assignment_group` is set by the baseline business rule **Populate Assignment Group based on CI/SO**, from the support group of the CI, then of the service offering *(citation: `markdown/it-service-management/incident-management/create-an-incident.md`)*, or by baseline assignment rules, which run on an unassigned record by their Execution Order *(citation: `markdown/platform-administration/table-administration-and-data-management/c_AssignmentRulesModule.md`)*.
- `incident.state` holds New (1), In Progress (2) and On Hold (3) while the incident is worked *(citation: `markdown/healthcare-life-sciences/cto-it-modify-decision-tables.md`)*. "Not acknowledged" is not a state: an escalation is acknowledged when an on-call member accepts its notification *(citation: `markdown/it-service-management/on-call-scheduling/subflows-installed-on-call-scheduling.md`)*.

### On-call escalation

- A Trigger Rule compares a created or updated task with its conditions and starts the escalation; an escalation policy sets who is notified, in what order and how long each step waits *(citation: `markdown/it-service-management/on-call-scheduling/designing-escalation-process-oncall.md`)*.
- The On-Call: Assign By Acknowledgement subflow notifies by SMS, voice or email along that policy until someone acknowledges, then assigns the task; On-Call: Escalations by Email does so by email alone *(citation: `markdown/it-service-management/on-call-scheduling/subflows-installed-on-call-scheduling.md`)*.
- The engineer on call at a given time is read with `whoIsOnCall(groupSysIds, rotaSysIds, rosterSysIds, gdt)` of the baseline `OnCallRotation` Script Include, should a report or script need it *(citation: `markdown/api-reference/server-api-reference/c_OnCallRotationAPI.md`)*.
- In baseline on-call scheduling a shift typically has one roster per escalation level (primary, secondary, tertiary), so the duty manager sits on a later level's roster; the shift manager (`rota_manager` role) may or may not be a roster member. Names such as "On-Call Engineer" and "On-Call Manager" are the engagement's own, not baseline values.
- *(citation: `markdown/it-service-management/on-call-scheduling/c_OnCallSchedulingConcepts.md`)*

### Baseline notifications

- Baseline ServiceNow notification records on `incident` include "Incident Opened", "Incident Commented", "Incident Resolved" and "Incident Closed" *(citation: `markdown/platform-administration/r_BaselineEmailNotifications.md`)*; a major incident email notification's name is not documented in the bundled corpus — verify on the instance. The escalation email is none of these: the on-call subflow sends it, so no notification record is built.

## Part 2 — Data Model Alignment

| Table | Action | Critical fields |
|---|---|---|
| `incident` | No extension; the subflow assigns it | `priority` (1–5), `state` (1–3, 6–8), `assignment_group` (ref to `sys_user_group`), `assigned_to` (ref to `sys_user`), `work_notes` |
| `trigger_rule` (extends `sysrule_assignment`) | New record | Table, Conditions, Trigger action, Trigger subflow |
| `cmn_rota_escalation_set`, `cmn_rota_esc_step_def` | New records: the shift's escalation policy and its steps | Condition, Order; per step: audience, Number of reminders, Time between reminders, Time to next step |
| `cmn_rota`, `cmn_rota_roster`, `cmn_rota_member` | Pre-existing in engagement | The shift, its rosters, and their members |
| `on_call_escalation`, `on_call_escalation_level` | Written by the subflow | The escalation and each level it reached |
| `sys_user_group` | Read only | `manager` — the static manager, *not* the on-call duty manager |

No new tables. No new scoped app. No new state values. No new Connection Aliases. No new sys_user_group structures.

*(citation: `markdown/it-service-management/on-call-scheduling/tables-oob-oncall.md`, `markdown/it-service-management/on-call-scheduling/create-custom-esc-policy-oncall.md`, `markdown/api-reference/server-api-reference/OnCallEscalationTemplateSNCAPI.md`)*

## Part 3 — §1.1 Baseline-First Verdict

**Verdict A — Fully covered by baseline.**

Two baseline records meet the escalation, and a third construct the work note:

1. **An on-call Trigger Rule [`trigger_rule`]** on P1/P2 incidents, subflow On-Call: Assign By Acknowledgement *(citation: `markdown/it-service-management/on-call-scheduling/create-trigger-rule-oncall.md`)*.
2. **An escalation policy on the shift**, with the condition P1 or P2: step 1 the on-call engineer, step 2 the duty manager's roster, both by email. **Time to next step** counts from the last reminder: two reminders five minutes apart and five minutes to the next step make the 15 minutes *(citation: `markdown/it-service-management/on-call-scheduling/create-custom-esc-policy-oncall.md`)*.
3. **The work note.** On-Call Escalation [`on_call_escalation`] and its levels log the escalation *(citation: `markdown/it-service-management/on-call-scheduling/tables-oob-oncall.md`)* while `com.snc.on_call_rotation.log_escalations` is on *(citation: `markdown/it-service-management/on-call-scheduling/view-escalation-logs-oncall.md`)*. A table's Trigger Rule Table Configuration [`trigger_rule_table_cfg`] record has a **Journal field** for the ongoing escalation activity *(citation: `markdown/it-service-management/on-call-scheduling/configure-tables-for-escalation-trigger-rule.md`)*; that the subflow writes it to the incident's work notes is not documented in the bundled corpus — verify on the instance. If it does not, a business rule on On-Call Escalation Level [`on_call_escalation_level`] adds the note: a configuration record, its script included.

No custom tables. No new scope. No state-machine changes.

Not a baseline inactivity monitor (**System Policy > SLA > Inactivity Monitors**): it fires `incident.inactivity` when users do not update the incident, and an update is not an acknowledgement *(citation: `markdown/platform-administration/time-configuration/t_SetAnInactivityMonitor.md`)*.

## Part 4 — Routing Recommendation

**PROCEED — baseline configuration only.** No Technical Designer needed.

- **Configuration steps:** a user with `rota_admin` creates the trigger rule *(citation: `markdown/it-service-management/on-call-scheduling/create-trigger-rule-oncall.md`)* and the escalation policy, and sets email as the contact method.
- **Developer:** only the work-note business rule, if the instance needs it. Post-build, ITSM Specialist re-fires for the §6.2 review, and Code Reviewer fires for its script.

## Part 5 — Anti-Patterns to Block

The following are explicitly blocked in any downstream design:

- **Do not create a custom escalation table per priority tier.** The trigger rule and the shift's escalation policy handle this; `on_call_escalation` logs it. *(citation: `markdown/it-service-management/on-call-scheduling/tables-oob-oncall.md`)*
- **Do not extend `incident.state` with a new "Escalated" value.** Escalation is an event, not a state — the incident keeps its life-cycle state. *(citation: `markdown/it-service-management/incident-management/c_IncidentManagementStateModel.md`)*
- **Do not write a scheduled job, a custom event or a notification record for the escalation.** The trigger rule starts it, and the subflow waits, reminds and sends the email. *(citation: `markdown/it-service-management/on-call-scheduling/escalations-oncall.md`)*
- **Do not re-route the incident in the trigger rule.** Its **Group** field becomes the task's assignment group when the rule fires; left empty, the rule applies to every group. *(citation: `markdown/it-service-management/on-call-scheduling/create-trigger-rule-oncall.md`)*
- **Do not name the duty manager as a user in the step.** Name a roster, so that the rotation decides. *(citation: `markdown/it-service-management/on-call-scheduling/create-custom-esc-policy-oncall.md`)*
- **Do not write the work note in a custom audit table** — use `incident.work_notes`. This is a §1.1 hot spot; work notes hold the operational events, Audit [`sys_audit`] the state changes. *(citation: `markdown/platform-security/c_DiffBtwnAuditHistSets.md`)*
- **Do not query `task_sla.stage='complete'` if SLA tracking is added** — a finished SLA's stage is stored as `completed` (PN-25), labelled Completed, and appears as Achieved under the 2010-compatibility SLA property; verify against the instance's choice list. (Defensive — relevant if SLA-aware logic is added.)

## Open Questions

**For an administrator:**
OQ-EV-4. **Duty manager resolution.** A shift [`cmn_rota`] typically has one roster per escalation level. Is the duty manager on a later roster of the assignment group's shift, or in a shift of a separate group? Proposed default: a later roster, named in step 2.

Mode: design-only. Release: Australia. Reply saved in `clients/acme/envelopes/`.
```

### Explanation

Most "escalation", "routing" and "priority matrix" requests in ITSM are configuration, not development. The envelope demonstrates:

- **Part 3 names the records that do the work** — a trigger rule and an escalation policy — instead of building a scheduled job, an event and a notification beside them.
- **Part 3 says what the corpus leaves open**, the work note, and what to do on either answer.
- **Part 4 follows the letter:** Verdict A is configuration, so no Technical Designer is proposed.
- **Part 5** blocks the custom escalation table before any builder starts, so the §6.2 review can flag it.

---

## Example 2 — Verdict B (Baseline Extension)

### Input dispatch envelope

> **Domain Expert dispatch — ITSM Specialist gateway**
>
> **Request:** "We need to track 'business severity' separately from technical severity on incidents. Business severity is set by the Service Owner and reflects revenue/customer impact. It should drive escalation timing, not technical priority."
>
> Module: ITSM
> Volume: ~200K incidents/year
> Sensitivity: standard ITSM
> Engagement: BankCo — Service Owners are a defined role (`u_service_owner`, BankCo's own global role), Service Owners are already mapped to `cmdb_ci_service` records via a custom group structure. No current customisations to the Priority or Impact fields of `incident`.
> Release family: Australia

### Expected gateway output

```markdown
Add one new field to the incident, `u_business_severity`, that only Service Owners can change; its level sets the escalation timing, and `priority` stays as it is. The rest is configuration. One doubt: a new scoped app for the field would need your approval first (OQ-EV-4).

**Your decisions:**
OQ-EV-1. **Backfill strategy.** NULL = implicit Low, or explicit Service-Owner-driven backfill exercise? Proposed default: NULL, with a backfill story later if reporting needs it.
OQ-EV-2. **Read access.** Should `u_business_severity` be visible to all `itil` users (read-only) or restricted to Service Owners? Proposed default: all `itil` users read, only Service Owners write.
OQ-EV-3. **Escalation-timing linkage.** The request says business severity "drives escalation timing". Which waits and audience does each level get? And if the Service Owner sets the field after the escalation has started, should the trigger rule run again, with **Run Trigger** set to **Every time trigger field changes** *(citation: `markdown/it-service-management/on-call-scheduling/create-trigger-rule-oncall.md`)*? Proposed default: yes.
OQ-EV-4. **Scope convention.** The proposal uses `u_` prefix on a baseline-scope field. Does the engagement have a standing rule for `u_` or scoped-app custom fields? If an existing scoped app is preferred, the field takes the app's namespace in place of `u_`, `x_<vendor>_<app>_business_severity` *(citation: `markdown/application-development/r_ExampleNamespaceIdentifiers.md`)*, and ACL/BR records move into the scoped app. A new scoped app would be a custom object: Verdict C. Proposed default: `u_` on the baseline table.

# ITSM Specialist Gateway Response — Business severity tracking on incidents, distinct from technical priority (Phase 1 Step 5)

## Part 1 — OOB Process Map

This request touches incident lifecycle, priority/impact handling, on-call escalation timing, and Service-Owner role gating. It does **not** touch SLA directly.

### Incident priority handling (baseline)

- Baseline `incident.priority` is a 1–5 derived field, calculated from `incident.impact` (1–3) and `incident.urgency` (1–3) via the baseline Priority Lookup Rules, whose rows can be reconfigured per engagement.
- Both `impact` and `urgency` are choice fields with baseline labels: Impact = High/Medium/Low, Urgency = High/Medium/Low.
- *(citation: `markdown/it-service-management/incident-management/def-prio-lookup-rules.md`)*

The request introduces a new dimension — "business severity" — that is conceptually adjacent to `impact` but driven by a different role (Service Owner) and a different signal (revenue and customer impact). This does **not** map cleanly to `impact` or `urgency`.

### Service Owner role and `cmdb_ci_service` linkage

- Baseline `incident.cmdb_ci` references the configuration item the incident is logged against.
- The engagement has Service Owners mapped to `cmdb_ci_service` records via an existing group structure (per dispatch envelope) — so the resolution path "incident → cmdb_ci → service → Service Owner" is already in place.

## Part 2 — Data Model Alignment

| Table | Action | Reasoning |
|---|---|---|
| `incident` | **Add one new field** — `u_business_severity` (Integer or Choice) | A new field on a baseline table: the one schema addition Verdict B allows, with no §1.1 halt. |
| `cmdb_ci_service` | Read only — no extension needed | Service Owner resolution path is already in place. |
| `sys_user_grmember` | Read only | Service Owner group membership lookup. |
| Business rule on `incident` | New record: configuration, Verdict A by itself, its script included | To restrict who can update `u_business_severity` to Service Owners. |
| `cmn_rota_escalation_set` | New records: configuration | One escalation policy per severity level, its condition on `u_business_severity`: a shift can hold several policies *(citation: `markdown/it-service-management/on-call-scheduling/create-custom-esc-policy-oncall.md`)*. |
| ACL rule on `incident.u_business_severity` | New record: configuration, Verdict A by itself | The same role gate: an ACL restricts access to the data itself *(citation: `markdown/platform-security/access-control/access-control-rules.md`)*; the business rule repeats the check as a defensive layer. |

**Field design (Verdict B):**

```
Field name:      u_business_severity
Field label:     Business Severity
Type:            Choice (Integer 1–4)
Choices:         1 - Critical (Revenue stoppage)
                 2 - High (Major customer impact)
                 3 - Medium (Single-tenant degradation)
                 4 - Low (Cosmetic or no customer impact)
Default value:   4
Mandatory:       false (not all incidents need business severity assessment)
```

The `u_` prefix is the engagement's convention for non-scoped custom fields on baseline tables. The dispatch envelope didn't specify scoped app vs. global; given this is a single field on a baseline table without complex logic attached, baseline scope + `u_` prefix is the standing pattern (OQ-EV-4).

*(citation: `markdown/it-service-management/incident-management/incident-mangmt-data-model.md` for the incident data model that we are extending)*

## Part 3 — §1.1 Baseline-First Verdict

**Verdict B — Requires baseline extension.**

### Baseline option evaluated and why it falls short

| Baseline option | Why it falls short |
|---|---|
| **Reuse `incident.impact`** | `impact` measures the effect on business processes and, with `urgency`, sets `priority` *(citation: `markdown/it-service-management/incident-management/def-prio-lookup-rules.md`)*. The Service Owner's assessment must drive escalation without changing `priority`. |
| **Reuse `incident.urgency`** | `urgency` measures how long the resolution can be delayed, and it sets `priority` too. Business severity assesses revenue and customer impact, not delay. |
| **Compound priority field** | The request rules it out: business severity "should drive escalation timing, not technical priority". It is not smaller either: the baseline Priority Lookup Rules match on two fields, `impact` and `urgency`, and a third needs the same new field on `incident` as its source, a new matcher column on Priority Data Lookup [`dl_u_priority`] and a Matcher Field Definition *(citation: `markdown/platform-administration/r_CreateCustomDataLookups.md`)*, and it changes `priority` for every incident *(citation: `markdown/it-service-management/incident-management/def-prio-lookup-rules.md`)*. |
| **Use `incident.business_impact`** | A text on the **Major Incident** tab *(citation: `markdown/it-service-management/incident-management/view-major-info.md`)* and on the incident form in Service Operations Workspace *(citation: `markdown/it-service-management/service-operations-workspace/create-incident-sow.md`)*, which scripts append to as text *(citation: `markdown/api-reference/g_modalClientAPINX.md`)*: not a structured severity, so it cannot drive escalation timing. |
| **Use a related Service Owner attestation table** | A new table is a custom object: Verdict C and the §1.1 halt (governance §1.1). The field holds the value without one. |

The need is met by **one new integer/choice field on the baseline `incident` table**; everything else is configuration.

### New field proposed

- **One new field on `incident`:** `u_business_severity` (Choice, 1–4) — the one schema addition, and the reason the verdict is B *(citation: `markdown/it-service-management/incident-management/incident-mangmt-data-model.md`)*.

### Configuration alongside the field (Verdict A by itself, scripts included)

- **One new ACL** restricting write to Service Owners.
- **One new Business Rule** (server-side enforcement, complements ACL).
- **One escalation policy per business-severity level** on the shift, its condition on `u_business_severity` and its steps holding the level's timing *(citation: `markdown/it-service-management/on-call-scheduling/create-custom-esc-policy-oncall.md`)*, started by a trigger rule as in Example 1. Not a data lookup: one on these values would need its own table extending `dl_matcher`, a new table (Verdict C) *(citation: `markdown/platform-administration/r_CreateCustomDataLookups.md`)*.

No new tables. No new scoped app. No new state values. The "extension" is a column addition on a baseline table.

### Consequences of the new field

- **Data model:** `+1 field` on `incident`. Backfill consideration — existing ~200K incidents will have `u_business_severity` = NULL until a backfill script or accept-NULL-as-implicit-Low policy is decided.
- **Deployment:** No new update set or scoped app required. Goes in the engagement's existing customisation update set.
- **Support cost:** Service Owners need training on the field and its meaning. Minor.
- **Platform-upgrade risk:** Low. `u_` prefix isolates from baseline-field naming. Upgrade-safe.

### Alternatives without the new field

- **Degraded design:** Use `incident.urgency` for business severity, document the semantic deviation in operational documentation, accept that ITIL purists will object. (Not recommended — creates reporting confusion.)
- **Deferred functionality:** Document business severity in `work_notes` only ("Business severity: Critical — revenue stoppage observed"), no structured field. Loses queryability and reporting.
- **Out-of-band tracking:** Track business severity in a spreadsheet or external system, reconcile manually. Loses tight coupling to incident lifecycle.

## Part 4 — Routing Recommendation

**PROCEED — dispatch to Technical Designer with constraints.**

Technical Designer receives this reply and produces:
- The full field-extension spec for `incident.u_business_severity` (type, label, choices, default, mandatory).
- The ACL rule (target table=`incident`, field=`u_business_severity`, operation=write, role=Service Owner role, condition=Service Owner is mapped to this incident's `cmdb_ci`).
- The Business Rule (server-side enforcement, same logic as ACL but as a defensive layer).
- The trigger rule and the escalation policies (`u_business_severity` level → steps and waits), as in Example 1.

## Part 5 — Anti-Patterns to Block

- **Do not create a custom `business_severity_log` table** to track changes to the field. `sys_audit` baseline audit captures field-level changes *(citation: `markdown/platform-security/c_DiffBtwnAuditHistSets.md`)* on `incident` when audit is enabled for the table and the column *(citation: `markdown/platform-security/audit-mgmt-console.md`)*.
- **Do not reuse `incident.impact` or `incident.urgency`** for business severity. The two ITIL dimensions are well-defined; conflating them with revenue-impact causes long-term reporting confusion.
- **Do not extend `incident.priority` directly** — `priority` is derived. Changing it means altering the baseline Priority Lookup Rules, or disabling the **Priority is managed by Data Lookup - set as read-only** UI policy and writing business logic in their place *(citation: `markdown/it-service-management/incident-management/def-prio-lookup-rules.md`)*; either changes `priority` for every incident and risks breaking baseline reports and Performance Analytics indicators.
- **Do not hardcode the Service Owner role name** in the ACL condition — reference the role via name lookup or sys_id with a comment explaining why.
- **Do not implement Service Owner resolution as a custom Script Include** if the engagement already has a working "incident → cmdb_ci → service → Service Owner" path. Reuse it.
- **Do not skip backfill consideration** — the design carries the answer to OQ-EV-1.

## Open Questions

**For an administrator:**
OQ-EV-5. **Service Owner role identity.** The dispatch envelope names `u_service_owner` as the role. Confirm this is the engagement's actual role name and that it's already populated for the relevant CIs.

Mode: design-only. Release: Australia. Reply saved in `clients/bankco/envelopes/`.
```

### Explanation

Verdict B: the request needs one schema addition, a new field on a baseline table, and everything else is configuration. The envelope demonstrates:

- **Part 3's structured baseline evaluation** — five alternatives considered, each with an explicit "why it falls short", before the field is named. This is the citation discipline Verdict B requires, not a §1.1 halt: a new field on a baseline table needs no custom-object approval, so Part 4 proceeds. Had the need called for a new table — the attestation table, or a data lookup on values of its own — the verdict would be C (Example 3).
- **Part 3's note on `incident.business_impact`** — a baseline field whose name sounds right is opened before it is rejected: the corpus describes it as the incident's impact on the business and prints no severity levels for it.
- **Part 4's hand-off to Technical Designer** — Technical Designer now has a clear spec to design against. The envelope did not design the ACL matrix or write the BR; that's Technical Designer's job downstream.
- **Part 5's anti-patterns** include "do not create a custom `business_severity_log` table" — pre-empting the most likely §1.1 violation a builder might introduce when implementing this.

Each open question, left ambiguous, leads to rework downstream.

---

## Example 3 — Verdict C (§1.1 Halt)

### Input dispatch envelope

> **Domain Expert dispatch — ITSM Specialist gateway**
>
> **Request:** "We need a multi-tier change-approval matrix, held in a custom table `u_approval_matrix`, that considers: (1) change risk score, (2) the business unit owning the affected service, (3) whether the change touches PCI-scoped systems, (4) whether the change window overlaps a frozen period, and (5) the change requester's seniority level. The matrix should return: which approval groups are required, in what order, with what SLA per approval step. Today we have ~50 different approval scenarios documented in spreadsheets that change quarterly."
>
> Module: ITSM (Change Management)
> Volume: ~10K change requests/year
> Sensitivity: PCI-scope flag is sensitive (regulated)
> Engagement: GlobalCo — uses baseline `change_request`, has CAB process active, PCI compliance is audited, no current custom change tables. Service-Owner-to-BU mapping exists in CMDB.
> Release family: Australia

### Expected gateway output

```markdown
**OPEN QUESTION:** do you approve the new table `u_approval_matrix` (OQ-EV-1)? Nothing is designed before your own yes, in a separate message.

Baseline covers the matrix today: Change approval policies hold the ~50 scenarios and the approval groups, and one flow action per step sets their order; only an SLA per approval step is open (OQ-EV-2).

# ITSM Specialist Gateway Response — Multi-dimensional change-approval matrix, requested as a custom table (Phase 1 Step 5)

## Part 1 — OOB Process Map

This request touches change approval routing, change risk, frozen periods and approval timing.

### Baseline change-approval pattern

- A Normal `change_request` moves New → Assess → Authorize → Scheduled → Implement → Review → Closed *(citation: `markdown/it-service-management/change-management/c_ChangeStateModel.md`)*; other processes are change models *(citation: `markdown/it-service-management/change-management/manage-change-models.md`)*.
- A Normal change is approved in `Assess` (peer, technical) and `Authorize` (CAB), an Emergency change in `Authorize`, as `sysapproval_approver` records *(citation: `markdown/it-service-management/change-management/change-types.md`)*. Classic approval rules have been replaced by the Workflow Studio Ask for Approval action *(citation: `markdown/build-workflows/approvals/c_ApprovalRules.md`)*.
- **Change approval policies generate a change's approvals.** "A change approval policy is a course of action that can be applied to a change request. It uses a set of variable inputs to evaluate the decisions that are associated with it. For each matching decision, the associated approval definition is applied." And "an approval policy can contain multiple decisions allowing a single policy to handle every approval required for a change type" *(citation: `markdown/it-service-management/change-management/change-approval-policy.md`)*. The policy is a Change Approval Policy [`chg_policy_approval`] record *(citation: `markdown/it-service-management/change-management/installed-with-approval-policy.md`)*.
  - **Policy inputs** are the variable sources a decision evaluates. The default `change_request` input "provides access to the change request table and to any table change request references" *(citation: `markdown/it-service-management/change-management/create-policy-input.md`)*.
  - **Decisions** carry the conditions, and each answers with an approval definition *(citation: `markdown/it-service-management/change-management/create-decisions.md`)*. With the decision builder, a policy runs either the first decision that matches, in order, or every decision that matches *(citation: `markdown/it-service-management/change-management/change-approval-policy-decision-builder.md`)*.
  - **Approval definitions** add a user or a group approval, mandatory or not. The approver comes from the definition or from a reference field on the change, and a group approval waits for the first response, all responses or a percentage *(citation: `markdown/it-service-management/change-management/create-approval-definitions.md`)*.
- The Apply Change Approval Policy flow action "automatically generates the required user and group approvals". Its fields are the policy, the change request and a Due Date: None, or Approve, Reject or Cancel on the due date *(citation: `markdown/it-service-management/change-management/use-apply-change-approval-policy-flow-activity.md`)*. "Multiple actions can be used in a flow, where each action references the same or different Change approval policies" *(citation: `markdown/it-service-management/change-management/change-flow-actions.md`)*.
- Baseline `change_request.risk` is a choice: **-- None --** until it is set to **High**, **Moderate** or **Low**. The Change Risk Calculator, on by default, or an optional Risk Assessment questionnaire can drive it (the baseline Assessment Metric Type [`asmt_metric_type`] and Assessment Metric [`asmt_metric`] tables *(citation: `markdown/api-reference/rest-apis/copy-assessments-api.md`, `markdown/build-workflows/workflow-studio/activate-process-automation-designer-for-app-engine.md`)*). *(citations: `markdown/it-service-management/change-management/t_CreateAChange.md`, `markdown/it-service-management/change-management/c_RskAsmtCalc.md`)*
- Baseline `change_request.type` distinguishes Standard (pre-approved, no CAB), Normal (CAB review), Emergency (expedited CAB) *(citation: `markdown/it-service-management/change-management/change-types.md`)*.

### Frozen periods / change windows

- Blackout windows are Blackout Schedule [`cmn_schedule_blackout`] records. "Conflict detection uses blackout and maintenance schedules to find potential scheduling conflicts for the configuration items (CIs) associated with a change request" *(citation: `markdown/it-service-management/change-management/t_CreateBlkoutMaintSched.md`)*.
- Conflict detection writes its result on the change: `conflict_status` holds the "Current conflict status as detected by the conflict detection script, such as Conflict and Not Run" *(citation: `markdown/api-reference/rest-apis/change-management-api.md`)*. A decision can read it.

### PCI scope tracking

- Baseline shows that a business application uses PCI DSS data through a related Information Object [`cmdb_ci_information_object`] *(citation: `markdown/servicenow-platform/common-service-data-model-csdm/design-domain.md`)*; the corpus names no PCI flag on `cmdb_ci` itself. Confirm whether the engagement uses information objects or a CI field of its own, such as `cmdb_ci.u_compliance_scope`.

### Business Unit / Service Owner / requester seniority

- BU is typically `cmdb_ci.business_unit` or via service hierarchy. Baseline.
- Requester seniority is typically `sys_user.title` or a `sys_user.<level>` custom field. Not in baseline ITSM scope per se — comes from HR/Identity.
- The CI and the requester are references on the change, so the default policy input reaches all five dimensions.

## Part 2 — Data Model Alignment

The request names a custom table for the matrix. The baseline tables that already hold it:

| Table | Role in this request |
|---|---|
| `change_request` | The record being approved; its risk, type, `conflict_status`, CI and requester are what the decisions read |
| `chg_policy_approval` | The Change Approval Policy: its inputs, one decision per scenario, and the approval definitions they answer with |
| `sysapproval_approver` | Where the generated approvals are written |
| `asmt_metric` | The questions of the baseline risk-scoring questionnaire; the questionnaire itself is a Change Risk Assessment [`change_risk_asmt`] record |
| `cmn_schedule_blackout` | Frozen period definition |
| `cmdb_ci` | CI being changed (carries the PCI flag if implemented) |
| `sys_user` | Requester seniority |

**The matrix is a Change approval policy.**
- Each of the ~50 scenarios is a decision. Its condition reads the five dimensions through the policy input, and its answer is the approval definition that names the approval group.
- A quarterly change edits decision records on the policy, not a flow and not a script.
- The order of the approval steps is a sequence of Apply Change Approval Policy actions, one policy per step, in a copy of the baseline change flow: the base flows are read-only, and the original is deactivated *(citation: `markdown/it-service-management/change-management/change-flows.md`)*.

**What the policy does not hold: an SLA per approval step.** Each action carries one Due Date, and the Due Date decides what happens when it falls due. Whether the scenarios need different durations is OQ-EV-2.

## Part 3 — §1.1 Baseline-First Verdict

**Verdict C — the request names a custom table, `u_approval_matrix`, and the §1.1 halt fires.** Part 2's finding — the baseline Change approval policy covers the matrix — is the OPEN QUESTION's recommendation, not a different verdict.

### OPEN QUESTION — CUSTOM OBJECT PROPOSAL

#### 1. Baseline option evaluated and why it falls short

| Baseline option | What it covers | Where it falls short |
|---|---|---|
| **Change approval policy** — one decision per scenario, approval definitions naming the groups, one Apply Change Approval Policy action per approval step | The five dimensions as decision conditions on the change and the records it references; the groups; their order; quarterly edits as decision records | An SLA per step: each action carries a single Due Date. Verify against the scenarios (OQ-EV-2). |
| **One Ask for Approval branch per scenario in the flow** | Every scenario, as ~50 conditioned branches | Each quarterly change edits the flow, and each branch's condition becomes a mini-ruleset. The policy holds the same thing as records. |
| **Decision Table** (`sys_decision`), read by the flow beside the policy | A duration per scenario and step, if OQ-EV-2 needs one | A second place where scenarios are kept, beside the policy's decisions *(citation: `markdown/api-reference/server-api-reference/DecisionTableAPI.md`)* |

The Change approval policy covers the request. Nothing in it calls for a new table.

#### 2. Custom object proposed (smallest possible scope)

- **Object:** `u_approval_matrix`, as the request names it.
- **Kind and place in the §1.1 hierarchy:** a custom table that extends no baseline table — a new top-level table. The hierarchy places top-level tables after every extension of a baseline table, where justification is required *(citation: `governance/governance-rules.md` §1.1 halt protocol)*.
- **What it would hold, in the request's words:** "which approval groups are required, in what order, with what SLA per approval step", for ~50 scenarios.
- **Rejected as unnecessary.** The Change approval policy holds the scenarios as decisions, the groups as approval definitions and the order as one action per step (Part 2). No smaller custom object is proposed.

#### 3. Consequences of approval

- **Data model:** one custom table holding the scenarios a second time, beside the policy the Change module uses. Each quarterly change edits both, in step.
- **Platform-upgrade risk:** the flow that reads the table is custom logic, retested at each upgrade, and the change's approvals no longer come from a Change approval policy.
- **Audit and PCI implications:** a PCI-scope condition carries regulatory weight, so audit and retention apply to it. **Security & GRC Specialist consult is required** if this proposal is approved.
- **Licensing:** the table consumes a custom table entitlement of the subscription it is mapped to *(citation: `markdown/platform-administration/allocating-custom-tables-subscr-apps-v2.md`)*. **Licensing & Entitlement consult** if approved.

#### 4. Alternatives if rejected

- **Recommended:** the Change approval policy as in Part 2. First reduce the dimensions — BU and PCI derived from the CI — so that ~50 scenarios become fewer decisions.
- **If the per-step SLA must vary by scenario:** add a Decision Table returning the duration, read by the flow beside the policy.
- **Manual workaround:** Change Manager keeps the spreadsheets, with a Service Catalog item that captures the inputs and creates a `change_request` plus a manual approval-routing task. No automation; the status quo.

### Recommendation

Reject the custom table. The Change approval policy holds the scenarios as decisions and generates the approvals; the per-step SLA is an open question with a baseline answer, not a reason for a table.

## Part 4 — Routing Recommendation

**HALT — §1.1: the request names a custom table.**

Do not dispatch Technical Designer or Flow Designer Specialist until the user decides. Options:

- **Reject in favour of the Change approval policy (recommended).** Re-dispatch ITSM Specialist with the ruling. Flow Designer Specialist then designs the approval steps in the copied change flow, with one Apply Change Approval Policy action per step, and the policy's inputs, decisions and approval definitions.
- **Approve the table as requested.** Re-dispatch ITSM Specialist with the approval in the envelope. **Fire the Security & GRC and Licensing & Entitlement consults before Technical Designer.**

## Part 5 — Anti-Patterns to Block

- **Do not build a matrix table for what the policy's decisions hold.** One decision per scenario, answered by an approval definition *(citation: `markdown/it-service-management/change-management/change-approval-policy.md`)*.
- **Do not write one approval branch per scenario in the flow.** One Apply Change Approval Policy action per step generates the approvals *(citation: `markdown/it-service-management/change-management/use-apply-change-approval-policy-flow-activity.md`)*.
- **Do not set the approval fields on the change by hand.** "You do not need to set the approval fields on the change request manually" *(citation: `markdown/it-service-management/change-management/use-apply-change-approval-policy-flow-activity.md`)*.
- **Do not duplicate `change_request.risk`** — the decisions read it.
- **Do not duplicate baseline blackout-window checks** — the decisions read `conflict_status`, which conflict detection sets *(citation: `markdown/api-reference/rest-apis/change-management-api.md`)*; a script that needs the check itself calls the baseline `ChangeCollisionHelper` script include of the Collision Detector plugin (`getBlackoutsByDate`, `isDateInCiMaintenanceWindows`) *(citation: `markdown/api-reference/server-api-reference/c_ChangeCollisionHelperAPI.md`)*.
- **Do not store PCI scope anywhere but `cmdb_ci`** — the decisions read it through the change's CI.

## Open Questions

**Your decisions:**
OQ-EV-1 (blocking). **The custom table.** Do you approve `u_approval_matrix`, or do Change approval policies take its place, as Part 3 recommends?
OQ-EV-2. **OPEN QUESTION: per-step SLA.** Do the scenarios need different approval durations per step, or one per step? Each Apply Change Approval Policy action has one Due Date: the due date and what happens when it falls due are both set there *(citation: `markdown/it-service-management/change-management/use-change-policy-wf-activity.md`)*. The action uses Ask for Approval, whose Due Date is a Schedule Date/Time, for example one business day on an 8–5 weekday schedule *(citation: `markdown/build-workflows/workflow-studio/ask-approval-flow-designer.md`)*. **Proposed default:** one duration per step, on each step's action; a Decision Table beside the policy only if the scenarios prove to need different durations.
OQ-EV-3. **Quarterly cadence ownership.** Who edits the decisions each quarter? Decisions are created by an admin or a change manager *(citation: `markdown/it-service-management/change-management/create-decisions.md`)*. Affects who holds the role. Proposed default: a change manager.
OQ-EV-4. **Standard changes.** Does the policy apply to Standard changes (pre-approved by definition) or only Normal and Emergency? Standard changes typically bypass approval entirely. Proposed default: Normal and Emergency only.

**For an administrator:**
OQ-EV-5. **Dimension orthogonality.** Can BU and PCI be derived from `cmdb_ci`? Fewer dimensions mean fewer decisions.
OQ-EV-6. **Audit retention.** How long must the change history for PCI systems be kept? The compliance owner names the period. Confirm the engagement's retention covers the approval records and the edits to the policy's decisions.

Mode: design-only. Release: Australia. Reply saved in `clients/globalco/envelopes/`.
```

### Explanation

Verdict C is the rarest verdict and the most carefully structured. Here it comes from the request, not from the baseline falling short. The request names a custom table, and a request that names one is Verdict C however well the baseline answers it. The envelope demonstrates:

- **Part 2 does the baseline work anyway.** The Change approval policy — inputs, one decision per scenario, approval definitions, one action per step — holds the ~50 scenarios as records, with each claim cited. That finding becomes the halt's recommendation.
- **The residual is named, not inflated.** The policy action carries one Due Date. A per-step SLA is therefore an open question with a baseline answer (a Decision Table), not a reason for a table.
- **Part 4's HALT** gives the user two options, the recommended one first. There is no silent default.
- **Part 5** blocks the drift back to a matrix table or to per-scenario branches.

The Open Questions shape the policy before anyone builds it: the per-step SLA, dimension reduction, who edits the decisions, and audit retention.
