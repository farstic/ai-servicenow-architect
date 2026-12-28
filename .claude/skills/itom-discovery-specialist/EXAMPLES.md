# ITOM/Discovery Specialist v2.0 — Worked Examples

Three examples exercising each §1.1 verdict path. Each shows the whole reply to a realistic ITOM dispatch: the answer first, here without its block of steps, then the full 5-Part Constraint Envelope. With the steps in place, Parts 1, 2 and 4 point up to them instead of repeating them; the Architect's own `Proposal:` line is left out too, and so is a co-fired gateway's Envelope, which a real reply carries. Release family: Australia. No engagement is named, so each reply goes to `clients/_unfiled/`, which never holds an instance change. Read alongside `SKILL.md`.

---

## Example 1 — Verdict A (Fully Baseline)

### Dispatch input

**Source:** Chief Architect.
**User request:** *"We need to discover ~2,000 Linux servers in our data center, populate the CMDB, and keep CIs deduplicated. We have one MID Server in the data center network. Show me how to design this."*
**Module:** ITOM (Discovery)
**Volume:** ~2K Linux servers
**Sensitivity:** Privileged SSH credentials in scope; data center is internal network

### Gateway Response

```markdown
Use baseline Discovery as it ships: one schedule for the data center's IP range, one SSH credential and the Linux Server pattern, on the MID Server you have. Nothing new is built, and the baseline identification rule keeps the CIs deduplicated. One doubt: Discovery needs a Linux service account with the right sudo rules; an administrator confirms it first (OQ-EV-1).

# ITOM/Discovery Specialist Gateway Response — discovery of ~2,000 Linux servers without duplicate CIs (Phase 1 Step 5)

## Part 1 — OOB Process Map

The baseline horizontal Discovery flow for a Linux server:

1. **Schedule fires.** A `discovery_schedule` record configured for the data center IP range invokes Discovery on the cadence of its Run option (for example Daily or Weekly); each run scans the schedule's IP ranges.
2. **MID Server claims work.** The single data center MID Server picks up the scheduled work via ECC queue.
3. **Network scan phase.** The MID Server runs the Shazzam probe and port probes to find open ports on the IPs in scope.
4. **Classification phase.** For each device that answered (port 22 open: UNIX or Linux), the MID Server runs one classification probe, which reads the operating system → Linux server.
5. **Pattern execution.** Once classified as Linux, the **Linux Server discovery pattern** (an `sa_pattern` record *(citation: `markdown/it-operations-management/discovery-and-service-mapping-patterns/c_MappingPatternsCustomization.md`)*) executes on the MID Server. The pattern uses the configured SSH credentials (`discovery_credentials` record, type=SSH) to log in and gather configuration: hostname, OS version, hardware (CPU, memory, disk), network interfaces, mounted filesystems. Installed packages come from the `Linux - Installed Software` probe, active by default beside the pattern *(citation: `markdown/it-operations-management/itom-visibility/r_DataCollDiscoLinuxComputers.md`)*.
6. **ECC queue output.** Pattern results return as input records on `ecc_queue`.
7. **Sensor processing.** The Horizontal Discovery Sensor parses the pattern output.
8. **IRE identification.** IRE looks up the CI by identification rule for `cmdb_ci_linux_server`. Order: serial number (`cmdb_serial_number` lookup, then attribute), then `name`, then adapter MAC/IP.
9. **IRE reconciliation.** If existing CI found, reconciliation rules determine which fields update (with no rule, sources overwrite each other's values).
10. **CI insert/update.** `cmdb_ci_linux_server` record inserted or updated.

(citation: markdown/it-operations-management/discovery/disco-process-flow-patterns.md, markdown/servicenow-platform/configuration-management-database-cmdb/c_CMDBIdentifyandReconcile.md)

## Part 2 — Data Model Alignment

**Primary baseline CI class:** `cmdb_ci_linux_server`

**Class hierarchy:**
`cmdb_ci_linux_server` extends `cmdb_ci_server` extends `cmdb_ci_computer` extends `cmdb_ci_hardware` extends `cmdb_ci`

**Critical baseline fields:**

| Field | Type | Purpose |
|---|---|---|
| `cmdb_ci_linux_server.serial_number` | String | First identifier, with the `cmdb_serial_number` lookup |
| `cmdb_ci_linux_server.name` | String | Hostname; identifies alone when no serial number |
| `cmdb_ci_linux_server.ip_address` | String | IP address; identifies only through the network adapter |
| `cmdb_ci_linux_server.os_version` | String | Linux distribution + version |
| `cmdb_ci_linux_server.discovery_source` | String | Set to "ServiceNow" on Discovery write |
| `cmdb_ci_linux_server.install_status` | Choice | Installed, Retired, Absent and others; what IP-based Discovery sets on insert is not documented in the bundled corpus — verify on the instance |
| `cmdb_ci_linux_server.operational_status` | Choice | Operational, Non-Operational, Retired and others |

**Related baseline tables:**

- `ecc_queue` — communication queue between MID Server and instance
- `discovery_schedule` — schedule records
- `sa_pattern` — Linux Server pattern (baseline)
- `discovery_credentials` — SSH credentials, type=SSH, in an encrypted field
- `cmdb_identifier` — the identification rule (baseline) *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/r_IWIdentAndReconcil.md`)*
- `cmdb_rel_ci` — relationships from Linux server to network gear, applications, etc.

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-tables-details.md, markdown/servicenow-platform/configuration-management-database-cmdb/ci-class-manager-landing-page.md)

## Part 3 — §1.1 Baseline-First Verdict

**Verdict: A — Fully covered by baseline.**

The Linux server discovery requirement is fully satisfied by baseline ITOM constructs:

1. **One `discovery_schedule` record** for the data center IP range, with one Run option (Daily for a nightly run, or Weekly); a second cadence needs a second schedule.
2. **Existing baseline MID Server** (no new MID Server needed for 2K servers with one schedule — well within single-MID throughput).
3. **Baseline Linux Server discovery pattern** (`sa_pattern` record) — already shipped, no extension needed.
4. **Baseline SSH credential type** in `discovery_credentials` — engagement configures one credential record with the SSH key/password for the discovery service account.
5. **Baseline `cmdb_ci_linux_server` identification rule** — derived from the `cmdb_ci_server` rule: serial number, then name, then adapter MAC/IP. No new IRE rule needed.
6. **Baseline reconciliation rules** — configured in CI Class Manager when a second source writes to these CIs; without them sources overwrite each other. No custom logic needed.

No custom CI class. No custom pattern. No custom dedup logic. No custom Business Rules. Pure baseline Discovery configuration.

(citation: markdown/it-operations-management/discovery/disco-process-flow-patterns.md, markdown/platform-security/connections-and-credentials/r_SSHCredentialsForm.md)

## Part 4 — Routing Recommendation

**PROCEED — baseline configuration only.**

No Technical Designer dispatch needed. The configuration path:

1. **Verify MID Server health** — confirm the data center MID Server is online (`ecc_agent` record status), its version compatible with the instance, the **Discovery** or **ALL** application and the servers' IP range set on it.
2. **Configure SSH credential** — create `discovery_credentials` record (type=SSH).
3. **Configure Discovery schedule** — `discovery_schedule` record with:
   - IP range or netmask for the data center
   - Cadence: one Run option for each schedule (Daily, Weekly, …)
   - MID Server selector pointing at the data center MID
4. **Run initial test scan** — limited IP range, validate CI insert and IRE behaviour.
5. **Run full scan** — observe completion time, CI count, CMDB Health dashboard for orphans or duplicates.
6. **Tune** — adjust schedule cadence based on real-world throughput.

Optional Developer involvement: none for baseline Linux Discovery.

Consult flags:
- **Security & GRC** — informational consult on SSH credential governance (rotation, vault, service-account least-privilege).
- **Performance & Scale** — not fired; 2K CIs is well within single-MID throughput.

## Part 5 — Anti-Patterns to Block

- **Do not create a `u_linux_server` or `x_acme_linux_server` CI class.** `cmdb_ci_linux_server` covers it; custom class is a §1.1 violation, and with the same identification rules in both classes IRE by default moves its CIs to the class that Discovery sends *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/c_CIReclassification.md`)*.
- **Do not write a custom Discovery probe for Linux.** Baseline covers hostname, OS and hardware (Linux Server pattern) and packages (the `Linux - Installed Software` probe). An extension section on a baseline pattern is configuration (Verdict A); custom probes that bypass pattern infrastructure are not.
- **Do not write a custom Business Rule that deduplicates CIs by hostname.** IRE handles dedup via identification rules. Custom dedup BRs corrupt IRE state.
- **Do not bypass the ECC queue for "fast" MID Server result handling.** Jobs and results go through `ecc_queue`.
- **Do not put SSH credentials in plain text on the MID Server filesystem.** Use `discovery_credentials` records (encrypted field; sent encrypted with the MID Server's public key).
- **Do not hand-build in `cmdb_rel_ci` the relationships that Discovery already loads.** Add one that it does not cover through the CI relationship editor or Unified Map; a dynamic service instance (formerly application service) with that CI then updates itself, a manually created one does not. *(citations: `markdown/servicenow-platform/configuration-management-database-cmdb/c_CIRelationships.md`, `markdown/servicenow-platform/configuration-management-database-cmdb/application-services.md`)*
- **Do not set `cmdb_ci_linux_server.discovery_source` to a custom value** ("Discovery_Custom", etc.). Use the baseline `ServiceNow` source so reconciliation rules apply consistently.

## Open Questions

**For an administrator:**
OQ-EV-1. **Service account governance** — does the engagement have a Linux service account with the appropriate sudo rules for Discovery? If not, Security & GRC consult fires.
OQ-EV-2. **Schedule timing** — is there a maintenance-window constraint on Linux servers? Discovery is low-impact but engagement may want to align with established windows.
OQ-EV-3. **CMDB Health baseline** — are the CMDB Health Dashboard jobs enabled (disabled by default *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/c_CMDBHealthSetupandConfig.md`)*)? Recommend enabling them before the initial scan: orphan / stale / duplicate CIs show after each job run.

Mode: design-only. Release: Australia. Reply saved in `clients/_unfiled/` until you name an engagement.
```

---

## Example 2 — Verdict B (Baseline Extension)

### Dispatch input

**Source:** Chief Architect.
**User request:** *"On our Linux server CIs, we need to record a 'compliance baseline tier' (Tier 1 Strict, Tier 2 Standard, Tier 3 Relaxed). This is set during onboarding and used by our Security team in reports. It does not come from Discovery — it's set manually by the Linux Engineering team via the CI form."*
**Module:** ITOM (CMDB)
**Volume:** ~2K Linux servers (continues from Example 1)
**Sensitivity:** Internal compliance tagging; informs security reporting

### Gateway Response

```markdown
Add one new choice field to the Linux server CI, `u_compliance_baseline_tier`, with your three tiers; no baseline field holds them. A reconciliation rule lets only the manual source write it, so that Discovery does not overwrite it. One doubt: if all your servers need a tier, the field goes on their parent class instead (OQ-EV-1).

**Your decisions:**
OQ-EV-1. **Class placement** — is the field for Linux only, or all servers? If all servers, place on `cmdb_ci_server` (parent class). Confirm before the Technical Designer is dispatched. Proposed default: Linux only.
OQ-EV-2. **Default tier on Discovery insert** — should new Linux CIs default to one tier on first Discovery, or remain blank until manually set? If default tier, set the **Default value** in the field's dictionary entry (no discovery source writes this field). Proposed default: blank.
OQ-EV-3. **Compliance reporting consumer** — who consumes the compliance tier reports? Security team, audit team, both? Affects ACL visibility on the field (might need read access for the roles of the Security and audit teams that read the reports). Proposed default: the Security team.

# ITOM/Discovery Specialist Gateway Response — compliance baseline tier on Linux server CIs (Phase 1 Step 5)

## Part 1 — OOB Process Map

`cmdb_ci_linux_server` records are populated by baseline Discovery (per Example 1 envelope). Once a CI exists, the CI form supports both Discovery-written fields and manually-edited fields. Field-write origin is tracked by:

- `cmdb_ci.discovery_source` (which source last wrote the record)
- `sys_audit` (each change with its user, where the class table is audited)
- IRE reconciliation rules (which sources can update which fields)

For manually-set fields that Discovery should not overwrite, a static reconciliation rule authorizes only the manual source (`Manual via IRE` for the CMDB Workspace CI Form) for that attribute; other sources are then refused.

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/c_CMDBIdentifyandReconcile.md)

## Part 2 — Data Model Alignment

**Primary baseline CI class:** `cmdb_ci_linux_server`

**Existing baseline fields evaluated:**

| Field | Coverage |
|---|---|
| Existing fields on `cmdb_ci_linux_server` | None capture "compliance tier" — closest is `comments` (free text) or the generic `category`, the name of the category applicable to the CI *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-table-property-descriptions.md`)* (its type: verify on the instance). |
| Tag-based pattern (`label`, `tag` tables in the platform) | Available — could tag CIs with "Tier1Strict" / "Tier2Standard" / "Tier3Relaxed" labels. Lightweight, but tag-based reporting is more fragile than field-based reporting. |
| Hardware-related fields | Not relevant (hardware data is Discovery-driven; compliance is policy-driven). |

The compliance-tier attribute is a *new dimension* on the CI. Baseline does not carry it.

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/ci-class-manager-landing-page.md)

## Part 3 — §1.1 Baseline-First Verdict

**Verdict: B — Requires baseline extension.**

The smallest viable extension:

**Add a single Choice field on `cmdb_ci_linux_server`:**

- **Field name:** `cmdb_ci_linux_server.u_compliance_baseline_tier` (the global form; OQ-EV-4 covers a scoped app)
- **Type:** Choice. Values: `tier_1_strict` / `tier_2_standard` / `tier_3_relaxed`
- **Mandatory:** No (existing CIs may not have it set initially; populate over time)
- **Default:** None — explicit assignment required by Linux Engineering
- **IRE reconciliation rule:** Configure `cmdb_ci_linux_server.u_compliance_baseline_tier` such that **only the manual source may write to it**.

**Why this is Verdict B, not Verdict A:**

The attribute is genuinely new on `cmdb_ci_linux_server`. Tag-based labels (alternative considered) would work but expose engagement to tag-vs-field reporting fragility — Security team's reports depend on consistent classification, and tags are easier to remove accidentally.

**Why this is Verdict B, not Verdict C:**

One field on a baseline CI class is at the top of §1.1's preference hierarchy. No new table, no new scoped app, no custom CI class, no state-machine impact.

**Important: Should this field be on `cmdb_ci_linux_server` or on a parent class?**

Consider: Should the field live on `cmdb_ci_linux_server` (Linux-only) or on `cmdb_ci_server` (all servers) or on `cmdb_ci` (all CIs)?

If the engagement plans to compliance-tier *all* servers (Windows, Solaris, AIX), the field belongs on `cmdb_ci_server` (parent class) so it inherits to all server variants. If only Linux, keep it on `cmdb_ci_linux_server`. See OQ-EV-1.

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/c_CMDBIdentifyandReconcile.md — reconciliation rules for manual fields)

## Part 4 — Routing Recommendation

**PROCEED — dispatch to Technical Designer with constraints.**

Technical Designer's deliverable:

1. **Class placement** — `cmdb_ci_linux_server` or `cmdb_ci_server`, as answered in OQ-EV-1. Document rationale.
2. **Field definition** — `u_compliance_baseline_tier` (Choice, 3 values, mandatory=No).
3. **Form layout update** — surface field on CI form, in a dedicated "Compliance" section.
4. **List view update** — add column to default `cmdb_ci_linux_server` list view (or `cmdb_ci_server` if placed on parent).
5. **IRE reconciliation rule** — a static rule on this attribute that authorizes only the manual source.
6. **Audit** — confirm that auditing is on for the class table itself (a child class does not inherit it) and that the field has no `no_audit` attribute; changes go to `sys_audit` *(citation: `markdown/platform-security/exploring-auditing.md`)*.
7. **Reporting note** — direction to Reporting & Analytics for compliance-tier-based reports (not Technical Designer's deliverable).

Co-fire: **CMDB & CSDM Specialist** (class choice, CSDM phase), its Envelope beside this one; ITOM owns the Discovery and population side.

Consult flags:
- **Reporting & Analytics Specialist** — downstream, non-blocking.

## Part 5 — Anti-Patterns to Block

- **Do not let Discovery write to `u_compliance_baseline_tier`.** Without the static rule, any source that sends the attribute can overwrite the manual value; a null does not overwrite it by default.
- **Do not store compliance tier as a tag.** Reports need consistent, queryable field-level data. Tags are easier to lose.
- **Do not create a `u_linux_compliance_tier` table** with a 1:1 reference to `cmdb_ci_linux_server`. One field on the baseline CI class is enough.
- **Do not extend `cmdb_ci_linux_server.category` with compliance tier values.** `category` names the category applicable to the CI *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-table-property-descriptions.md`)*; mixing the tier into it breaks the reports that read it.
- **Do not put the field on `cmdb_ci` (the root CI class) unless engagement intends to compliance-tier all CI types.** Field placement should match scope of use; over-broad placement bloats the schema for irrelevant CI types.

## Open Questions

**For an administrator:**
OQ-EV-4. **Engagement field-naming convention** — `u_compliance_baseline_tier` (global) vs the scoped-app form `x_<vendor>_<app>_compliance_baseline_tier` *(citation: `markdown/application-development/r_ExampleNamespaceIdentifiers.md`)*. Confirm the engagement's rule before the design starts.

Mode: design-only. Release: Australia. Reply saved in `clients/_unfiled/` until you name an engagement.
```

---

## Example 3 — Verdict C (§1.1 Halt)

### Dispatch input

**Source:** Chief Architect.
**User request:** *"We've adopted a new in-house platform — 'AceGrid' — that runs as a clustered data-plane service. AceGrid clusters have specific attributes: cluster name, leader node, follower nodes, shard count, replication factor, cluster health metric. We need this as a first-class CI in the CMDB with custom Discovery and CMDB Health rules. Build the CI class and the Discovery pattern."*
**Module:** ITOM (CMDB + Discovery)
**Volume:** ~50 AceGrid clusters expected
**Sensitivity:** Internal infrastructure; AceGrid is internal-only technology

### Gateway Response

```markdown
**OPEN QUESTION:** do you approve a new CI class for AceGrid clusters, `u_cmdb_ci_acegrid_cluster`, under the baseline application cluster (OQ-EV-1)? Neither the class nor its Discovery pattern is designed before your own yes, in a separate message.

Today baseline holds a cluster's identity, its links to the nodes and, on Cloud DataBase Cluster [`cmdb_ci_cloud_db_cluster`], its status [`cluster_status`] and a node count [`node_count`], for GCP Memorystore the replica nodes per shard *(citation: `markdown/it-operations-management/discovery-and-service-mapping-patterns/gcp-memorystore-patterns.md`)*; a field of a baseline cluster class for shard count or a health metric is not documented in the bundled corpus — verify on the instance.

# ITOM/Discovery Specialist Gateway Response — AceGrid clusters as a new CI class with its own Discovery pattern (Phase 1 Step 5)

## Part 1 — OOB Process Map

The baseline CMDB ships a deep class hierarchy under `cmdb_ci`, including extensive coverage of:

- Database clusters (Cloud Database Cluster [`cmdb_ci_cloud_db_cluster`] for cloud-managed databases, and vendor cluster classes) *(citation: `markdown/it-operations-management/discovery-and-service-mapping-patterns/aws-db-cluster-discovery.md`)*
- Application clusters (`cmdb_ci_application_cluster` and variants) *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-tables-details.md`)*
- Cache clusters (cloud-managed caches are stored as Cloud Database Clusters, `cmdb_ci_cloud_db_cluster`) *(citation: `markdown/it-operations-management/discovery-and-service-mapping-patterns/amazon-aws-elasticache-discovery.md`)*
- Search/indexing clusters
- Container orchestration (`cmdb_ci_kubernetes_*` family)
- Cloud-native clusters

The baseline Discovery framework supports:

- Pattern-based discovery via Discovery Patterns (`sa_pattern`)
- IRE identification rules per CI class
- CMDB Health rules per CI class

The user's request introduces a new in-house technology (AceGrid) not covered by any baseline CI class, nor by the CMDB CI Class Models Store app *(citation: `markdown/servicenow-platform/cmdb-ci-class-models/cmdb-ci-class-models.md`)*. The relevant question is whether AceGrid can be modelled by an existing baseline class (with field extensions) or requires a new CI class.

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/ci-class-manager-landing-page.md)

## Part 2 — Data Model Alignment

**Existing baseline classes evaluated for AceGrid:**

| Baseline class | Fit |
|---|---|
| `cmdb_ci_application_cluster` | Partial — covers a logical cluster of application-tier servers; AceGrid's shard/replication semantics are not baseline fields |
| `cmdb_ci_cloud_db_cluster` | Mismatch — cloud-managed database clusters (the class extends Cluster [`cmdb_ci_cluster`]) *(citation: `markdown/it-operations-management/discovery-and-service-mapping-patterns/gcp-memorystore-patterns.md`)*; AceGrid is an in-house service, not a cloud-managed database |
| `cmdb_ci_kubernetes_cluster` | Mismatch — AceGrid runs on/in Kubernetes but is not Kubernetes itself |
| `cmdb_ci_appl` (generic application) | Too generic — loses the cluster semantic (no relationships to nodes, no shard tracking) |

**Genuine semantic gap:** AceGrid is a clustered data-plane service with:
- Cluster identity (covered by `cmdb_ci_application_cluster`)
- Leader and follower roles (the relationships below; no baseline role field is documented)
- Shard count + replication factor (in no baseline cluster class the docs show)
- AceGrid-specific health metric (NOT in any baseline class)

**Relationships AceGrid needs:**
- AceGrid Cluster → leader node CI (Hosted on / Runs on)
- AceGrid Cluster → follower node CIs (Hosted on / Runs on)
- AceGrid Cluster → upstream business service (Used by)
- AceGrid Cluster → underlying infrastructure (Depends on)

The relationship semantics are baseline (`cmdb_rel_ci` covers them). The CI class question is the contested part.

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/ci-class-manager-landing-page.md)

## Part 3 — §1.1 Baseline-First Verdict

**Verdict: C — Requires custom object. §1.1 HALT.**

```
🚨 OPEN QUESTION — CUSTOM OBJECT PROPOSAL (§1.1 Blocking)

Before any specialist may be dispatched, §1.1 requires honest evaluation. This proposal halts dispatch until the user's decision is received.

1. Baseline options evaluated [citations REQUIRED]:

   a. Use `cmdb_ci_application_cluster` directly with field extensions for shard count, replication factor, AceGrid health metric
      - Covers: cluster identity (a member's role field is not documented in the bundled corpus — verify on the instance)
      - Falls short: requires three field extensions on `cmdb_ci_application_cluster` that apply only to AceGrid (and not to other application clusters). Schema bloat on the parent class for AceGrid-specific attributes.
      - Citation: markdown/servicenow-platform/configuration-management-database-cmdb/ci-class-manager-landing-page.md

   b. Use `cmdb_ci_application_cluster` with a child reference to a new "AceGrid metadata" table
      - Covers: cluster identity baseline; AceGrid-specific data in a separate sidecar table
      - Falls short: indirection through a sidecar table makes queries and reports more complex than necessary; sidecar is itself a custom table (similar §1.1 cost to a child CI class but with worse semantics)
      - Citation: markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-tables-details.md

   c. Use baseline `cmdb_ci_appl` (generic application) with multiple tag-based or list-based attributes
      - Covers: storage of arbitrary attributes
      - Falls short: loses the cluster semantic (no first-class relationships to nodes as cluster members), bad for IRE and Discovery (no clear identifier), bad for reporting
      - Citation: markdown/servicenow-platform/configuration-management-database-cmdb/cmdb-tables-details.md

   d. Don't create a CI; track AceGrid via tags on the host servers
      - Covers: lightweight "this Linux server runs AceGrid" tracking
      - Falls short: loses cluster identity entirely; no cluster-level reporting; no Service Mapping integration
      - Citation: n/a (anti-pattern)

2. Custom object proposed (smallest viable scope):

   - Object: the "first-class CI" the request names — `u_cmdb_ci_acegrid_cluster` (proposed — not baseline; a custom CI class takes `u_`, as in the platform's own example `u_cmdb_ci_laptop` *(citation: `markdown/it-operations-management/discovery-and-service-mapping-patterns/t_CreateCITypeForSM.md`)*).
   - Kind and place in the §1.1 hierarchy: a new CI class extending the baseline application-cluster class weighed in Part 2, in the global scope — the "acceptable" rung. Fields on that baseline class (option a) were weighed first and rejected for bloating it; a top-level class or a new scoped app is not justified.
   - What it would hold, in the request's words: "cluster name, leader node, follower nodes, shard count, replication factor, cluster health metric", populated by "custom Discovery and CMDB Health rules".

3. Consequences of approval:
   - **Data model:** one new CI class in the global scope, with its own identification rule and CMDB Health rules; a Discovery pattern populates it.
   - **Deployment:** ships in CMDB update set; no separate scoped app cadence.
   - **Support cost:** medium — new CI class to administer, new Discovery pattern to maintain (especially during AceGrid version upgrades that change admin API), new IRE rule to govern.
   - **Platform-upgrade risk:** sensitive, as every CMDB extension; less than a top-level class, since it extends a baseline class.
   - **Service Mapping:** new pattern needed if AceGrid clusters are part of business-service top-down maps. Maps show application clusters as a stack of CIs *(citation: `markdown/it-operations-management/service-mapping/c_UndestandMaps.md`)*; whether a child class of `cmdb_ci_application_cluster` is shown the same way is not documented in the bundled corpus — verify on the instance. An Application cluster [`cmdb_ci_application_cluster`] CI cannot be added to a service instance by hand in the base system, where the Manual CI Exclusions/Inclusions [`svc_manual_ci_exclusions_inclusions`] table excludes that class; in the CMDB hierarchy a class derives the included/excluded setting from its closest ancestor unless it has its own explicit setting, and a CI can be connected by hand only to actual CIs in the CMDB, not to a visualization on the map such as a cluster *(citations: `markdown/it-operations-management/service-mapping/manually-add-ci-to-business-service.md`, `markdown/servicenow-platform/configuration-management-database-cmdb/components-installed-app-services.md`)*. AceGrid-specific patterns can extend.

4. Alternatives if rejected:
   - **Alternative A: Pure baseline (option (a) above).** Use `cmdb_ci_application_cluster` directly with three field extensions on the parent class. Acceptable but causes schema bloat on the parent class for non-AceGrid clusters too. Adopted by some engagements that want to minimise CMDB schema additions.
   - **Alternative B: Defer until ServiceNow ships AceGrid CI class.** Not viable unless AceGrid is announced on ServiceNow's roadmap (unlikely for in-house technology).
   - **Alternative C: Tag-based tracking on host servers.** Lightweight; loses cluster semantic; not recommended for the 50-cluster operational scale described in dispatch.

Decision required from the user before any specialist is dispatched.

Recommendation if approved: re-dispatch the ITOM/Discovery Specialist with the approval in the envelope; then the Performance & Scale consult (Discovery throughput on 50 clusters with an API-based pattern), the Licensing & Entitlement consult and the DevOps consult (pattern-version management); then the Technical Designer.

Recommendation if rejected: adopt Alternative A. Document schema-bloat trade-off.
```

(citation: markdown/servicenow-platform/configuration-management-database-cmdb/ci-class-manager-landing-page.md, markdown/it-operations-management/discovery-and-service-mapping-patterns/c_MappingPatternsCustomization.md)

## Part 4 — Routing Recommendation

**HALT — §1.1 custom-object proposal in Part 3 requires the user's decision.**

No specialist is dispatched until proposal is approved, rejected, or replaced.

If approved: in the order of Part 3. Pattern development is non-trivial; allow design time.

If rejected: adopt Alternative A (extend `cmdb_ci_application_cluster` directly).

Co-fire: **CMDB & CSDM Specialist** (the class, its identification rule, CMDB Health), its Envelope beside this one.

## Part 5 — Anti-Patterns to Block

(Surfaced now in case the proposal is approved.)

- **Do not create the CI class in a custom scoped app.** Custom scoped apps for single CI classes are §1.1 over-escalation.
- **Do not create a custom probe that bypasses pattern infrastructure.** Use `sa_pattern` records, even for AceGrid-specific discovery. Custom probes are §1.1 violations and break upgrade-path.
- **Do not write a custom CMDB Business Rule that dedups AceGrid clusters by leader node.** Use IRE. AceGrid identification rule must be defined as part of the design.
- **Do not duplicate the AceGrid health metric in a separate "alert" table.** If the AceGrid health metric drops below a threshold, the appropriate baseline path is Event Management — emit an event from AceGrid into `em_event`; an event rule (`em_match_rule`) with CI field matching, since AceGrid is not a host, raises the alert and binds it to the CI *(citations: `markdown/it-operations-management/event-management/create-event-rules.md`, `markdown/it-operations-management/event-management/ci-binding-process-flow.md`)*.
- **Do not create custom relationships between AceGrid clusters and their nodes.** Use `cmdb_rel_ci` with appropriate baseline relationship types (Members::Member of for cluster and node, Hosted on::Hosts, Depends on::Used by).
- **Do not skip the IRE identification rule definition.** A child class derives its parent's rule, which may not fit *(citation: `markdown/servicenow-platform/configuration-management-database-cmdb/c_IdentificationRules.md`)*; with no rule at all the results are rejected.
- **Do not assume cluster names are globally unique without verification.** If the engagement has multiple AceGrid deployments (e.g., prod, staging, dev), `cluster_name` alone may not be unique. Composite identifier (e.g., `cluster_name` + `environment`) may be needed.
- **Do not bypass the ECC queue for the AceGrid admin API call.** The job and its result go through the queue *(citation: `markdown/servicenow-platform/mid-server/ecc-queue-mid-server.md`)*; the call itself goes from the MID Server to the API.

## Open Questions

**Your decisions:**
OQ-EV-1 (blocking). **The new CI class.** Do you approve it, or do fields on the baseline application cluster take its place (Alternative A in Part 3)?
OQ-EV-2. **Health metric threshold for Event Management** — what threshold triggers an alert? Defines the event rule (`em_match_rule`) configuration downstream. Proposed default: no alert until a threshold is named.
OQ-EV-3. **Service Map integration** — should AceGrid clusters appear in top-down business service maps? Affects whether new Service Mapping patterns are also needed. Proposed default: not in the first release.
OQ-EV-4. **DevOps pattern lifecycle** — will AceGrid pattern be deployed via update set or via CI/CD? Affects DevOps consult scope. Proposed default: an update set.

**For an administrator:**
OQ-EV-5. **AceGrid admin API stability** — is the API versioned? Pattern development assumes a stable contract. Provide AceGrid API documentation to Technical Designer.
OQ-EV-6. **Cluster name global uniqueness** — confirm or extend identifier to composite.
OQ-EV-7. **AceGrid version diversity** — are all 50 clusters on the same AceGrid version? Version differences in admin API affect pattern stability.

Mode: design-only. Release: Australia. Reply saved in `clients/_unfiled/` until you name an engagement.
```

---

## Reading these examples

- **Example 1 (Verdict A)** — pattern for the most common Discovery scenario. Baseline Linux Server pattern, baseline IRE rule, baseline MID Server. PROCEED — baseline configuration only. No Technical Designer dispatch.
- **Example 2 (Verdict B)** — pattern for a single field extension on a baseline CI class, with IRE reconciliation governance to protect manual-set values from Discovery overwrite. PROCEED — Technical Designer dispatch with envelope as constraints.
- **Example 3 (Verdict C)** — pattern for §1.1 halt on a new CI class. Four baseline alternatives evaluated, full §1.1 hierarchy considered, smallest-scope custom class proposed (child of baseline `cmdb_ci_application_cluster` in the global scope, NOT new scoped app). HALT — the user's decision required.

The §6.2 post-build review fires after Technical Designer returns a spec for Verdict B and Verdict C (approved). The Domain Expert re-validates against the envelope before Developer is dispatched.

---

*End of ITOM/Discovery Specialist EXAMPLES.md v2.0.*
