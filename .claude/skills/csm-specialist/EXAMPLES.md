# CSM Specialist v2.0 — Worked Examples

Three examples exercising each §1.1 verdict path. Each example shows the whole reply to a realistic dispatch input: the answer first, here without its block of steps, then the full 5-Part Constraint Envelope. With the steps in place, Parts 1, 2 and 4 point up to them instead of repeating them; the Architect's own `Proposal:` line is left out too. Release family: Australia. No engagement is named, so each reply goes to `clients/_unfiled/`, which never holds an instance change. Read these alongside `SKILL.md` to understand the gateway's output format and depth.

---

## Example 1 — Verdict A (Fully Baseline)

### Dispatch input

**Source:** Chief Architect, routing from a user request.
**User request:** *"We need work-notes audit trail on customer cases — every change made to a case should be logged with the agent's name, timestamp, and what changed. Show me how to design this."*
**Module:** CSM
**Workspace:** CSM Configurable Workspace (CRM Workspace)
**Volume:** ~50K cases/year, ~3K active concurrent
**Sensitivity:** PII (customer contact details on cases)

### Gateway Response

```markdown
Switch on Audit for the case table: the platform then logs every field change with the old and new value, the agent and the time, and the activity stream shows it next to the work notes. No new table or field is needed. One doubt: Audit may already be on for cases; an administrator checks that first (OQ-EV-1).

# CSM Specialist Gateway Response — audit trail on customer cases capturing agent, timestamp, and changed fields (Phase 1 Step 5)

## Part 1 — OOB Process Map

The case table extends `task` but takes no audit flag from it: Audit is set on `sn_customerservice_case` itself. The OOB audit flow for a case is:

1. **User opens case in CSM Configurable Workspace** — the page shows `work_notes`, `comments` and the activity stream; the entries come from `sys_journal_field`, the field changes from `sys_audit`.
2. **Agent makes a change** — once Audit is on for the case table, each field change writes a `sys_audit` row (old value, new value, who, when); `sys_history_set` is generated from it when the history is viewed.
3. **Agent adds a work note** — appends to `case.work_notes` journal; the activity stream renders it with agent name, timestamp, and the work-note body.
4. **Activity stream** — the Activity Stream component in the workspace, or the activity formatter on the Core UI form, shows both in one chronological log.

Baseline notifications fire on key state transitions but are not required for this audit-trail requirement.

(citation: markdown/customer-service-management/csm-case-management.md, markdown/customer-service-management/migration-activity-stream.md, markdown/platform-security/c_DiffBtwnAuditHistSets.md and markdown/platform-security/exploring-auditing.md for audit history)

## Part 2 — Data Model Alignment

**Primary baseline table:** `sn_customerservice_case` (extends `task` parent)

**Critical baseline fields:**

| Field | Type | Purpose |
|---|---|---|
| `sn_customerservice_case.work_notes` | Journal | Internal agent notes; appended-only, agent-stamped |
| `sn_customerservice_case.comments` | Journal | Customer-visible communication |
| `task.sys_updated_on` | DateTime | Last update timestamp (inherited) |
| `task.sys_updated_by` | String | Last update user (inherited) |

**Related baseline tables in scope:**

- `sys_history_set` — the records with history, generated from `sys_audit`
- `sys_history_line` — the field changes of a history set
- `sys_journal_field` — `work_notes` and `comments` content
- `sys_audit` — the stored field changes, once Audit (`sys_dictionary.audit`) is on for the case table
- `task_sla` — the SLA records of a case: they keep when a commitment is met or breached, not who changed a field, so they do not serve this need *(citation: `markdown/it-service-management/service-level-management/r_InstalledWithServiceLevelMgmt.md`)*

(citation: markdown/platform-security/c_DiffBtwnAuditHistSets.md, markdown/platform-security/c_UnderstandingTheSysAuditTable.md, markdown/customer-service-management/csm-data-management.md)

## Part 3 — §1.1 Baseline-First Verdict

**Verdict: A — Fully covered by baseline.**

The audit-trail requirement is fully satisfied by three baseline constructs:

1. **`work_notes` journal field** on `sn_customerservice_case` — captures agent commentary, timestamped, attributed.
2. **`sys_audit`** — keeps the field-level changes (old value, new value, who, when) once Audit is on for the case table.
3. **Activity stream** — shows the combined timeline in CSM Configurable Workspace and on the Core UI form.

No custom object needed. No new table. No new field. Pure configuration: set Audit on the case table's Collection dictionary entry; for a subset use an inclusion list or `no_audit` (typically all of: `state`, `assigned_to`, `priority`, `category`, `account`, `contact`, `consumer`, `contract`, `entitlement`).

(citation: markdown/platform-security/c_DiffBtwnAuditHistSets.md, markdown/platform-security/t_EnableAuditingForATable.md)

## Part 4 — Routing Recommendation

**PROCEED — baseline configuration only.**

No Technical Designer dispatch needed. The configuration path:

1. Open the case table's Collection entry in `sys_dictionary`. The pages name incident, problem and change as audited by default, not the case table: check it and set Audit.
2. Confirm the Activity Stream component in UI Builder; for the Core UI form, list the fields in `glide.ui.sn_customerservice_case_activity.fields`.
3. If a structured *export* of the audit trail is needed (e.g., for compliance reporting), export from `sys_audit`; `sys_history_set` keeps only a recent subset. No custom storage needed.

Consult flags: **Security & GRC** — the case form holds PII, and `sys_audit` keeps the old and new values of each audited field.

## Part 5 — Anti-Patterns to Block

If Technical Designer or Developer is invoked downstream for unrelated work on this case form, block these:

- **Do not create a custom audit table** (`u_case_audit`, `x_acme_csm_case_audit`, etc.). Baseline `sys_audit` covers field-level audit; baseline `work_notes` covers commentary. Custom audit table is a §1.1 violation.
- **Do not duplicate audit-write logic in a Business Rule.** Once Audit is on for the case table, the platform writes the rows — a custom BR that writes audit rows on update is redundant and risks doubled rows.
- **Do not write a custom activity-stream renderer.** The Activity Stream component and the activity formatter handle this.
- **Do not query `sys_audit` or `sys_history_set` with deep joins in a Script Include** without indexing review. On high-volume case tables this becomes a performance trap. Use the baseline `HistoryWalker` API.

## Open Questions

**For an administrator:**
OQ-EV-1. **Audit on the case table.** Is Audit already set on the Collection entry of `sn_customerservice_case`?

Mode: design-only. Release: Australia. Reply saved in `clients/_unfiled/` until you name an engagement.
```

---

## Example 2 — Verdict B (Baseline Extension)

### Dispatch input

**Source:** Chief Architect, routing from a user request.
**User request:** *"We need to add a 'customer journey stage' on every customer service case — onboarding, adoption, expansion, renewal, churn. Agents should set it on case create; we want to report on case volume per stage."*
**Module:** CSM
**Workspace:** CSM Configurable Workspace
**Volume:** ~80K cases/year
**Sensitivity:** Internal CRM data, not PII

### Gateway Response

```markdown
Add one new choice field to the case, `u_customer_journey_stage`, with your five stages; no baseline field on the case holds them. Agents set it on the case form and the reports count by it, with no new table and no code. One doubt: if the stage should fill itself from the account, one small business rule is added (OQ-EV-1).

**Your decision:**
OQ-EV-1. **Auto-population** — should the field auto-populate from an account-level stage? Where Customer Success Management is active — a separate subscription — an Engagement record tied to the account carries a Stage of Initial onboarding, Adoption, Expand, Renew or Lost *(citations: `markdown/acct-lifecycle-events/account-lifecycle-create-engage.md`, `markdown/acct-lifecycle-events/account-lifecycle-activate.md`)*; a stage field on `customer_account` itself is not documented in the bundled corpus — verify on the instance before design. Proposed default: no, agents set it as asked.

# CSM Specialist Gateway Response — "customer journey stage" attribute on customer service cases with five values for reporting (Phase 1 Step 5)

## Part 1 — OOB Process Map

`sn_customerservice_case` is the baseline CSM case table. The OOB flow:

1. **Case create** — agent or auto-create from email/chat/portal. Form renders fields from baseline `sn_customerservice_case` and `task` parent.
2. **Case categorisation** — agent sets `category`, `subcategory`, `priority`, `account`, `contact`/`consumer`, `contract`, `entitlement`.
3. **Case work** — state transitions through `1` New → `10` Open → `18` Awaiting Info → `6` Resolved → `3` Closed *(citation: `markdown/api-reference/rest-apis/case-api.md`)*.
4. **Reporting** — Performance Analytics indicators and reports run against `sn_customerservice_case` and join to `customer_account` for customer-segment analysis.

The proposed "customer journey stage" is a **dimension** of the case record itself, not a new entity. It belongs on the case, not in a separate table.

(citation: markdown/customer-service-management/csm-case-management.md)

## Part 2 — Data Model Alignment

**Primary baseline table:** `sn_customerservice_case` (extends `task`)

**Existing baseline fields that are NOT a fit for "journey stage":**

| Field | Why not |
|---|---|
| `sn_customerservice_case.state` | Lifecycle state, not customer journey |
| `sn_customerservice_case.priority` | Severity, not journey |
| `sn_customerservice_case.category` | Question, Issue or Feature, not journey |
| An account-level lifecycle stage: Customer Success Management, a separate subscription, has an Engagement record (`sn_acct_lc_engagement`) whose required Account field ties it to an account and whose Stage is Initial onboarding, Adoption, Expand, Renew or Lost *(citations: `markdown/acct-lifecycle-events/account-lifecycle-create-engage.md`, `markdown/acct-lifecycle-events/account-lifecycle-domain-separation.md`, `markdown/acct-lifecycle-events/account-lifecycle-activate.md`)*; a stage field on `customer_account` itself is not documented in the bundled corpus — verify on the instance | This lives on the *account*, not the case. Cases inherit account context but the request is per-case journey, which may differ from account-level stage. |

**Critical baseline fields to respect:** `account`, `contact`, `consumer`, `state`, `priority`, `category` — all already exist and the journey-stage field must not conflict with their semantics.

**Related baseline tables:** `customer_account` for account-level context; `ast_contract` for contract-stage context (its State, Starts and Ends) *(citation: `markdown/customer-service-management/r_BRIWCustomerService.md`, `markdown/customer-service-management/create-csm-service-contracts.md`)*.

(citation: markdown/customer-service-management/configure-csm-accounts-contacts.md)

## Part 3 — §1.1 Baseline-First Verdict

**Verdict: B — Requires baseline extension.**

The smallest viable extension:

**Add a single Choice field on baseline `sn_customerservice_case`.**

- **Field name:** `sn_customerservice_case.u_customer_journey_stage` (engagement scope prefix per engagement convention; field type Choice)
- **Choice values:** `onboarding` / `adoption` / `expansion` / `renewal` / `churn`
- **Mandatory:** No (agent may leave blank on case create if unknown; populate on next-touch)
- **ACL:** Inherits `sn_customerservice_case` field ACL — no new ACLs required.
- **Reporting:** Add to case-list view in CSM Configurable Workspace; Performance Analytics indicator `Cases by Customer Journey Stage`.

(citation: markdown/customer-service-management/csm-data-management.md)

**Why this is Verdict B, not Verdict A:**

The five values map a *new dimension* that does not exist on `sn_customerservice_case` today. Reusing `category` would mix with its Question, Issue and Feature values and break existing reports. Reusing `state` would collide with case-lifecycle semantics. The smallest possible extension is one Choice field on the baseline table — no new table, no new scoped app, no state-machine change.

**Why this is Verdict B, not Verdict C:**

A new field on a baseline table is the one schema addition Verdict B allows, at the top of §1.1's preference hierarchy. It is not a new table, not a new scoped app, not a new Connection Alias, not a state extension on a baseline state field, so it is not a §1.1 custom object: it proceeds at routing time without a halt, and its name follows the engagement's naming conventions.

(citation: markdown/customer-service-management/csm-data-management.md — case data model)

## Part 4 — Routing Recommendation

**PROCEED — dispatch to Technical Designer with constraints.**

Technical Designer's deliverable should include:

1. **Field definition** — `u_customer_journey_stage` (Choice, 5 values), mandatory=No, default=blank.
2. **Form layout update** — surface the field on the CSM Configurable Workspace case form, near `account` / `contract` (customer-context cluster).
3. **List view update** — add column to baseline case list view (engagement default view).
4. **Choice population** — populate `sys_choice` records for the five values.
5. **Reporting note** — direction to Reporting & Analytics for the indicator (not Technical Designer's deliverable).
6. **No new ACLs** — explicitly note that field ACLs inherit from `sn_customerservice_case`.
7. **No code** — this is pure configuration. No Developer dispatch needed unless agents request auto-population logic, in which case a small Business Rule is acceptable and would route through Developer + Code Reviewer.

Consult flags:

- **Reporting & Analytics Specialist** — for the Performance Analytics indicator definition (downstream, not blocking).

## Part 5 — Anti-Patterns to Block

- **Do not create a `u_customer_journey` child table.** One field on the baseline table is enough; a child table is a §1.1 custom object.
- **Do not put the journey stage on `customer_account` instead of the case.** Account-level journey is a separate concern; cases within one account can sit at different journey points (a churned customer can still have open support cases).
- **Do not extend `sn_customerservice_case.state` with new state values for journey stages.** State is lifecycle; journey is a dimension. Conflating them breaks SLA definitions and case-flow reports.
- **Do not duplicate journey logic in a Business Rule that writes to a new table.** A Choice field is enough; if auto-population is needed, the BR writes to `u_customer_journey_stage` on the same case record.
- **Do not name the field with a global prefix** if engagement convention uses scope prefix `x_acme_*` — coordinate with App Engine Specialist on naming.

## Open Questions

**For an administrator:**
OQ-EV-2. **Engagement field-naming convention** — is `u_customer_journey_stage` correct? On `sn_customerservice_case` the platform names a new field by where it is created: in the table's own scope it takes no prefix, so `u_` there is the engagement's mark for a custom field; created from global, the platform adds `u_`; from a scoped app, that app's namespace, `x_<vendor>_<app>_customer_journey_stage` *(citation: `markdown/platform-administration/table-administration-and-data-management/r_DictionaryEntryForm.md`)*. Confirm the engagement's rule before the design starts.
OQ-EV-3. **Choice value localisation** — does the engagement need localised choice labels? Affects sys_choice record design.

Mode: design-only. Release: Australia. Reply saved in `clients/_unfiled/` until you name an engagement.
```

---

## Example 3 — Verdict C (§1.1 Halt)

### Dispatch input

**Source:** Chief Architect, routing from a user request.
**User request:** *"We need a separate 'case escalation' table for our CSM cases. Each escalation should track from-tier, to-tier, reason code, business-impact summary, and stakeholder list. We need a related list on the case form with full escalation history. Build the table and the Script Include that creates an escalation record when the agent clicks an Escalate button."*
**Module:** CSM
**Workspace:** CSM Configurable Workspace
**Volume:** ~80K cases/year, ~10% escalate at least once (~8K escalation events/year)
**Sensitivity:** Customer escalations include business-impact statements (potentially commercially sensitive)

### Gateway Response

```markdown
**OPEN QUESTION:** do you approve a separate case escalation table (OQ-EV-1)? Neither the table nor its Script Include is designed before your own yes, in a separate message.

Today the baseline **Escalate Case** link creates an Escalation record with the reason, the business impact and a watch list, and the case form lists it; it has no tiers (OQ-EV-2), and a case takes only one escalation (OQ-EV-5).

# CSM Specialist Gateway Response — custom case-escalation table, related list on the case form and Script Include (Phase 1 Step 5)

## Part 1 — OOB Process Map

The baseline case and account escalation feature does what the request describes:

1. **Escalate.** "Users with the escalation requester role can escalate a case or account" (`sn_customerservice.escalation_requester`): the agent opens the case, clicks the **Escalate Case** related link and fills in the Escalation form *(citation: `markdown/customer-service-management/escalate-csm-case.md`)*.
2. **The Escalation record** carries the Reason (for example "Inactivity" or "Lack of Progress"), the Escalation Justification — "additional information that explains why this escalation is needed" — the Escalation Severity, the Escalation Type and a Watch List *(citation: `markdown/customer-service-management/case-escalation-form.md`)*.
3. **State.** The record is Requested, then Escalated or Declined; de-escalating it (`sn_customerservice.deescalation_requester`) closes it *(citations: `markdown/customer-service-management/case-escalation-form.md`, `markdown/customer-service-management/de-escalate-csm-case.md`)*.
4. **Notification and history.** Users on the watch list receive email notifications, and "for case escalations, updates are replicated to the case activity history as work notes so they aren't visible to the customer" *(citation: `markdown/customer-service-management/case-escalation-form.md`)*.
5. **On the case form,** "the case or account form for the source record includes an **Escalations** related list" *(citation: `markdown/customer-service-management/case-escalation-form.md`)*.
6. **Templates and severities** shape the escalation; a template can add the case assignment group's manager to the approvers *(citation: `markdown/customer-service-management/create-escalation-template.md`)*.

## Part 2 — Data Model Alignment

**Primary baseline table:** Escalations [`sn_customerservice_escalation`] — "Stores records created for escalated cases and accounts" — with Escalation Templates [`sn_customerservice_escalation_template`] and Escalation Severity [`sn_customerservice_escalation_severity`] *(citation: `markdown/customer-service-management/case-escalation-components.md`)*. The case, `sn_customerservice_case` (extends `task`), keeps its own state.

| The request asks for | Baseline home |
|---|---|
| "a separate 'case escalation' table" | the Escalation record, one per case |
| "reason code" | Reason |
| "business-impact summary" | Escalation Justification |
| "stakeholder list" | Watch List |
| "a related list on the case form with full escalation history" | the case form's Escalations related list with the case's one record and its state, its updates replicated to the case's work notes; a second escalation — OQ-EV-5 |
| "the Script Include that creates an escalation record when the agent clicks an Escalate button" | the **Escalate Case** related link creates the record — no Script Include |
| "from-tier, to-tier" | no field on a case escalation: the escalation's Assignment group is "for account escalations" — OQ-EV-2 |

## Part 3 — §1.1 Baseline-First Verdict

**Verdict C — the request names a custom table ("a separate 'case escalation' table"), and the §1.1 halt fires.** Part 2's finding — the baseline case and account escalation feature covers the request but for the tiers and repeat escalations — is the OPEN QUESTION's recommendation, not a different verdict.

```
🚨 OPEN QUESTION — CUSTOM OBJECT PROPOSAL (§1.1 Blocking)

Before any specialist may be dispatched, §1.1 requires honest evaluation of baseline alternatives. This proposal halts dispatch until the user's decision is received.

1. Baseline option evaluated [citations REQUIRED]:

   The case and account escalation feature: the Escalate Case related link, the Escalation record with its Reason, Escalation Justification, Escalation Severity and Watch List, the case form's Escalations related list, and its updates replicated to the case's work notes.
      - Covers: the record, the reason, the business-impact summary, the stakeholders, the related list, and the Escalate button.
      - Falls short: no field for "from-tier, to-tier" (OQ-EV-2); one escalation per case, so repeat escalations are an OPEN QUESTION (OQ-EV-5).
      - Citations: markdown/customer-service-management/case-escalation-form.md, markdown/customer-service-management/escalate-csm-case.md

2. Custom object proposed (smallest viable scope):

   - Object: the separate "case escalation" table the request names — `sn_customerservice_case_escalation` (proposed — not baseline; a table in the `sn_customerservice` scope begins with that namespace *(citation: `markdown/application-development/r_ExampleNamespaceIdentifiers.md`)*).
   - Kind and place in the §1.1 hierarchy: a new table extending a baseline table, in the baseline `sn_customerservice` scope — the "acceptable" rung.
   - What it would hold, in the request's words: "from-tier, to-tier, reason code, business-impact summary, and stakeholder list", shown as "a related list on the case form with full escalation history".
   - Rejected as unnecessary: the baseline Escalation record holds all of it but the tiers (OQ-EV-2) and a second escalation of one case (OQ-EV-5).

3. Consequences of approval:
   - **Data model:** a second escalation store beside the baseline Escalation record; the Escalate Case related link and the escalation states would not reach it.
   - **Support cost:** a custom form, related list and Script Include to maintain, where the feature ships its own.
   - **Licensing:** the table consumes a custom table entitlement of the subscription it is mapped to *(citation: `markdown/platform-administration/allocating-custom-tables-subscr-apps-v2.md`)*.
   - **Security & GRC:** business-impact statements can be commercially sensitive — the consult fires either way.

4. Alternatives if rejected:
   - **Recommended:** the baseline escalation feature — escalation templates and severities configured for the engagement, agents hold the escalation requester role already.
   - **For the tiers and repeats:** the defaults of OQ-EV-2 and OQ-EV-5.

Decision required from the user before any specialist is dispatched.
```

## Part 4 — Routing Recommendation

**HALT — §1.1: the request names a custom table.**

No specialist is dispatched until the user decides. Options:

- **Reject in favour of the baseline escalation feature (recommended).** Configure the templates and severities; no table and no Script Include. Security & GRC consult on the Escalation Justification content.
- **Approve the table as requested.** Re-dispatch the CSM Specialist with the approval in the envelope; the Security & GRC and Licensing & Entitlement consults fire before Technical Designer.

## Part 5 — Anti-Patterns to Block

- **Do not build a custom escalation table.** The Escalation record [`sn_customerservice_escalation`] is baseline in Australia *(citation: `markdown/customer-service-management/case-escalation-components.md`)*.
- **Do not write a Script Include and a UI Action to create escalation records.** The Escalate Case related link does it *(citation: `markdown/customer-service-management/escalate-csm-case.md`)*.
- **Do not copy escalation updates into the case's work notes by script.** The feature replicates them *(citation: `markdown/customer-service-management/case-escalation-form.md`)*.
- **Do not add an "Escalated" state to the case.** The Escalation record carries the escalation's state; the case keeps its baseline state.
- **Do not skip the Security & GRC consult on the Escalation Justification.** Customer business-impact statements can be commercially sensitive.

## Open Questions

**Your decisions:**
OQ-EV-1 (blocking). **The custom table.** Do you approve a separate case escalation table, or does the baseline escalation feature take its place, as Part 3 recommends?
OQ-EV-2. **OPEN QUESTION: from-tier and to-tier.** Are the tiers severity levels or support teams? **Proposed default:** the Escalation Severity for the level; a move between teams is the case's own reassignment, kept in `sys_audit` once Audit is on for the case table. Confirm with the business which one they mean.
OQ-EV-3. **Requester roles.** Every `sn_customerservice_agent` holds both requester roles: should all agents escalate and de-escalate *(citation: `markdown/customer-service-management/r_RolesInstalledWithCustomerService.md`)*? **Proposed default:** yes, as shipped.
OQ-EV-4. **Templates and approvals.** Which escalation templates does the engagement need, and does an escalation need approval? A template can add the case assignment group's manager to the approvers *(citation: `markdown/customer-service-management/create-escalation-template.md`)*. **Proposed default:** one template for case escalations, with its approval skipped.
OQ-EV-5. **Repeat escalations.** "Multiple escalations cannot be created for the same case" *(citation: `markdown/customer-service-management/escalate-csm-case.md`)*: must one case escalate more than once? **Proposed default:** one record per case, its severity and work notes updated as the case goes on.

Mode: design-only. Release: Australia. Reply saved in `clients/_unfiled/` until you name an engagement.
```

---

## Reading these examples

- **Example 1 (Verdict A)** — pattern for the most common request type. The Domain Expert proves baseline covers it and the build chain is short-circuited. PROCEED — baseline configuration only. No Technical Designer dispatch.
- **Example 2 (Verdict B)** — pattern for legitimate baseline extensions. One field on a baseline table. §1.1 accepts this at the smallest scope. PROCEED — Technical Designer dispatch with envelope as constraints.
- **Example 3 (Verdict C)** — pattern for a §1.1 halt on a named object. The request names a custom table, so the verdict is C; Part 2 finds the baseline case and account escalation feature covers it, and the halt recommends that feature. The two gaps, the tiers and repeat escalations, are open questions with proposed defaults. HALT — wait for decision.

The §6.2 post-build review fires after Technical Designer returns a spec for Verdict B and Verdict C (approved) cases. The Domain Expert re-validates the spec against the envelope before Developer is dispatched.

---

*End of CSM Specialist EXAMPLES.md v2.0.*
