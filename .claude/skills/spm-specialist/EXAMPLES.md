# SPM Specialist v1.1 — Worked Examples

Two examples: a full guidance (Verdict A) and a §1.1 halt. Read alongside `SKILL.md`.

---

## Example 1 — Full guidance (Verdict A): idea → scored demand → project, with resourcing & agile delivery

### Input
"Ideas should flow into scored demands; approved ones become projects we deliver with agile teams, with resource planning and a tie to our strategic goals."

```markdown
# SPM Specialist Guidance — idea → demand → project (agile) with resourcing & goal alignment

## OOB process map
- **Ideation/demand:** `idea` (captured/voted) → promote to `dmn_demand` → assess via an assessment metric
  set (size/alignment/risk/ROI/cost) → stakeholder review/approve → create the artifact that **Category** and **Type** allow.
  *(citations: markdown/it-business-management/demand-management/r_UsingDemandManagement.md, markdown/it-business-management/demand-management/t_CreateAnAssessmentCategory.md)*
- **Delivery (agile):** approved demand (Type Epic, or EAP Epic) → **epic** + **stories** (`rm_story`) on a backlog; sprints/boards.
  Use **Enterprise Agile Planning**: SAFe if scaled (ARTs/PIs), its Scrum Configuration otherwise. Agile Development 2.0 is planned for deprecation (August 2030), with Collaborative Work Management named as its replacement.
  *(citations: markdown/it-business-management/agile-development/create-an-epic.md, markdown/it-business-management/enterprise-agile-planning/agile-configurations-in-eap.md, markdown/release-notes/agile-development-2-rn.md)*
- **Resourcing:** resource assignments (classic plans: Confirmed = soft, Allocated = hard).
  *(citation: markdown/it-business-management/resource-management/c_ResourcePlans.md)*
- **Alignment:** goal framework links demands/epics to strategic objectives (OKR-style); `sn_gf` is a separate install.
  *(citation: markdown/it-business-management/goal-framework/install-goal-framework.md)*
- **(If waterfall instead:)** `pm_project` + phases + `pm_project_task` + baselines + status reports.
  *(citation: markdown/it-business-management/project-management/c_ProjectApplicationOverview.md)*

## Data model alignment
`idea`, `dmn_demand`, assessment metric/scoring records; `rm_story` + epics + sprints (agile) OR
`pm_project`/`pm_project_task` (waterfall); resource assignments; goal records.
Configure a demand experience + scoring criteria + project/epic templates. An extra captured field = a dynamic
attribute of the experience, else a field extension on the baseline table (Verdict B), not a new table.

## §1.1 verdict
**A — Fully baseline.** The whole chain (idea → scored demand → epic/stories or project → resource assignments →
goal link) is baseline SPM configuration. No custom demand/project/portfolio/story table.

## Routing & consults
- **Technical Designer** — demand experience, assessment metric sets, epic/project templates, the approval flow,
  any field extensions.
- **Reporting & Analytics** — demand-funnel + delivery + capacity dashboards: start from the shipped *Demands* and *Execution* dashboards (the latter has a Capacity tab) of Strategic Planning Workspace *(citations: `markdown/it-business-management/strategic-planning/c_demand_dashboards.md`, `markdown/it-business-management/strategic-planning/execution-dashboard-spw.md`)*; PA indicators over `dmn_demand`/`rm_story`/resource assignments for the rest.
- **UI/UX** — only what the shipped Project Workspace, Portfolio Planning Workspace and Strategic Planning Workspace lack *(citations: `markdown/it-business-management/project-workspace/exploring-project-workspace.md`, `markdown/it-business-management/portfolio-planning/exploring-portfolio-planning.md`)*.
- **Integration** — only if stories sync to/from Jira/Azure DevOps (Store app first).
- **Performance & Scale** — only at very large portfolio/history volumes.

## Anti-patterns to block
- No custom "demand intake" table — `idea`/`dmn_demand` with a demand experience/scoring.
- No custom scoring code — baseline assessment metrics.
- No custom story/sprint table — `rm_story` + boards (scrum/SAFe).
- No custom `dmn_demand.state` values without §1.1 review.

## Open questions
OQ-CN-1. Delivery model: scrum, or scaled (SAFe / Enterprise Agile Planning)? (Drives ART/PI structure.)
OQ-CN-2. Resource model: are classic resource plans already in use (soft, hard), or start with resource assignments?
OQ-CN-3. Investment funding / budget tracking in scope, or delivery only?
OQ-CN-4. Do approved demands ever go waterfall (`pm_project`) instead of agile?
```

---

## Example 2 — §1.1 halt: proposed custom intake app

### Input
"Our intake is unique — build a custom scoped app with its own request table and approval engine for capturing project ideas."

```markdown
# SPM Specialist Guidance — project idea intake
## §1.1 verdict — HALT

OPEN QUESTION — CUSTOM OBJECT PROPOSAL (§1.1 blocking)
1. Baseline evaluated: `idea` → `dmn_demand` with a **demand experience** + a tailored **assessment metric
   set** for scoring + the baseline approval mechanism captures bespoke intake without any custom table.
   (citation: markdown/it-business-management/portfolio-planning/demand-experiences-ppw.md)
   Why a custom app falls short of being necessary: it rebuilds demand, scoring, approval, and reporting
   that SPM already provides, and forfeits the native demand→project conversion and portfolio roll-up.
2. Custom object proposed: a scoped app + `x_*_project_request` table + approval engine — rejected as
   unnecessary; it's a re-implementation of demand management.
3. Consequences if approved: parallel intake model, no native conversion/roll-up, ongoing maintenance,
   upgrade exposure, App Engine licensing.
4. Alternative (recommended): configure `idea`/`dmn_demand` (demand experience + assessment set) + baseline approval.

Recommendation: REJECT the custom app; configure demand management. If a genuinely novel object survives
this evaluation, the Chief Architect decides in a separate message before any App Engine work.
```

---

## Reading these examples
- **Example 1** is the gateway-depth deliverable.
- **Example 2** halts the reflexive "custom intake app," which is just demand management re-implemented.

---

*End of SPM Specialist EXAMPLES.md v1.1.*
