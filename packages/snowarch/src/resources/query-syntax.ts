// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ServiceNow Encoded Query Syntax Reference — static MCP resource.
 * Prevents LLM hallucination on query syntax by providing authoritative reference.
 */

export const QUERY_SYNTAX_REFERENCE = `# ServiceNow Encoded Query Syntax Reference

## Comparison Operators
| Operator | Syntax | Example |
|----------|--------|---------|
| Equals | \`field=value\` | \`active=true\` |
| Not equals | \`field!=value\` | \`state!=6\` |
| Greater than | \`field>value\` | \`priority>3\` |
| Greater or equal | \`field>=value\` | \`priority>=1\` |
| Less than | \`field<value\` | \`reassignment_count<5\` |
| Less or equal | \`field<=value\` | \`impact<=2\` |
| Contains | \`fieldLIKEvalue\` | \`short_descriptionLIKEnetwork\` |
| Does not contain | \`fieldNOT LIKEvalue\` | \`short_descriptionNOT LIKEtest\` |
| Starts with | \`fieldSTARTSWITHvalue\` | \`numberSTARTSWITHINC\` |
| Ends with | \`fieldENDSWITHvalue\` | \`nameENDSWITH-prod\` |
| Is empty | \`fieldISEMPTY\` | \`assigned_toISEMPTY\` |
| Is not empty | \`fieldISNOTEMPTY\` | \`resolved_atISNOTEMPTY\` |
| In list | \`fieldINvalue1,value2\` | \`stateIN1,2,3\` |
| Not in list | \`fieldNOT INvalue1,value2\` | \`priorityNOT IN4,5\` |
| Between | \`fieldBETWEENval1@val2\` | \`priorityBETWEEN1@3\` |
| Instance of | \`fieldINSTANCEOFvalue\` | \`sys_class_nameINSTANCEOFcmdb_ci_server\` |

## Logical Operators
| Operator | Syntax | Example |
|----------|--------|---------|
| AND | \`^\` | \`active=true^priority=1\` |
| OR | \`^OR\` | \`priority=1^ORpriority=2\` |
| New query | \`^NQ\` | \`active=true^NQstate=6\` (union of two queries) |

\`^OR\` extends the condition directly before it, \`^\` joins such groups, and \`^NQ\` starts a new filter. So
\`active=true^priority=1^ORpriority=2\` means active, and priority 1 or 2. Do not repeat the rest of the filter behind
\`^OR\`: \`active=true^priority=1^ORactive=true^priority=2\` means active, and (priority 1 or active), and priority 2, and
leaves out every record with priority 1.

## Ordering
| Operation | Syntax | Example |
|-----------|--------|---------|
| Ascending | \`^ORDERBYfield\` | \`^ORDERBYnumber\` |
| Descending | \`^ORDERBYDESCfield\` | \`^ORDERBYDESCsys_created_on\` |

Descending is **one** term — \`ORDERBYDESC<field>\`, not \`ORDERBY<field>^ORDERBYDESC\`. The
second form is accepted by the platform and sorts **ascending**, so a "newest first" query
returns the oldest records with no error.

The \`orderBy\` parameter on the query tools uses the same grammar: \`-field\` becomes
\`ORDERBYDESCfield\`, \`field\` becomes \`ORDERBYfield\`, and a comma-separated list is joined
one term per field (\`-priority,sys_created_on\` → \`ORDERBYDESCpriority^ORDERBYsys_created_on\`).

## Date Functions (JavaScript)
Use these in query values for dynamic date ranges:
| Function | Description | Example |
|----------|-------------|---------|
| \`javascript:gs.daysAgo(N)\` | N days ago | \`sys_created_on>=javascript:gs.daysAgo(7)\` |
| \`javascript:gs.beginningOfToday()\` | Start of today | \`sys_created_on>=javascript:gs.beginningOfToday()\` |
| \`javascript:gs.endOfToday()\` | End of today | \`sys_created_on<=javascript:gs.endOfToday()\` |
| \`javascript:gs.beginningOfThisMonth()\` | Start of month | \`sys_created_on>=javascript:gs.beginningOfThisMonth()\` |
| \`javascript:gs.beginningOfThisYear()\` | Start of year | \`sys_created_on>=javascript:gs.beginningOfThisYear()\` |
| \`javascript:gs.beginningOfLastMonth()\` | Start of last month | date range queries |
| \`javascript:gs.endOfLastMonth()\` | End of last month | date range queries |
| \`javascript:gs.hoursAgo(N)\` | N hours ago | \`sys_updated_on>=javascript:gs.hoursAgo(4)\` |
| \`javascript:gs.minutesAgo(N)\` | N minutes ago | real-time monitoring |
| \`javascript:gs.minutesAgoStart(N)\`, \`minutesAgoEnd(N)\` | Start, end of the minute N minutes ago | \`sys_created_onONLast 15 minutes@javascript:gs.minutesAgoStart(15)@javascript:gs.minutesAgoEnd(0)\` |
| \`javascript:gs.daysAgoStart(N)\`, \`daysAgoEnd(N)\` | Start, end of the day N days ago | \`sla_dueONToday@javascript:gs.daysAgoStart(0)@javascript:gs.daysAgoEnd(0)\` |
| \`javascript:gs.now()\` | Current timestamp | \`sys_created_on<=javascript:gs.now()\` |
| \`javascript:gs.getUserID()\` | Current user sys_id | \`assigned_to=javascript:gs.getUserID()\` |

The \`hoursAgo\`, \`monthsAgo\` and \`quartersAgo\` functions have the same \`Start\` and \`End\` forms, and \`daysAgoLocal(N)\` exists too.
Any other \`javascript:\` expression is refused: compute the value and send it literally, as \`sys_created_on>2026-10-17 06:00:00\`.

## Reference Fields (Dot-Walking)
Access fields on referenced records using dot notation:
\`\`\`
caller_id.name=John Smith
assigned_to.email=john@example.com
assignment_group.manager.name=Jane
cmdb_ci.sys_class_name=cmdb_ci_linux_server
\`\`\`

## A Name That the Table Does Not Have
An instance leaves out the part of a query that it cannot read, a wrong field name for one, and answers with the rest: the list is then
longer than what was asked for, with no error. Where the property \`glide.invalid_query.returns_no_rows\` is set, it answers with no rows.
So this server asks the instance about each name in a filter or a sort that came with the call: one that the table does not have is refused,
with the names near it, and \`filter_not_checked\` in the answer names a part that could not be checked, such as a text search. It asks whether
the column can be filtered by at all; a rule that forbids only comparisons and sorting (a query_range ACL) is not seen. Take the names from
\`snow_disco_table_discover\`, not from the labels of a form.

## Common Query Patterns
\`\`\`
# Active P1/P2 incidents
active=true^priority<=2^ORDERBYDESCsys_created_on

# My open incidents
active=true^assigned_to=javascript:gs.getUserID()

# Incidents created in last 7 days
sys_created_on>=javascript:gs.daysAgo(7)^active=true

# Scheduled changes that start in the next 7 days
state=-2^start_date>=javascript:gs.beginningOfToday()^start_date<=javascript:gs.daysAgo(-7)

# Unassigned high-priority incidents
active=true^priority<=2^assigned_toISEMPTY

# CIs by class hierarchy
sys_class_nameINSTANCEOFcmdb_ci_server^operational_status=1

# SLA breaches in progress
has_breached=true^stage=in_progress

# Knowledge articles containing keyword
workflow_state=published^short_descriptionLIKEvpn^ORtextLIKEvpn

# Tasks assigned to a specific group
active=true^assignment_group.name=Service Desk
\`\`\`

## Anti-Patterns (DO NOT USE)
- **Never use** \`sys_id=*\` — sys_id is always a 32-char hex string
- **Never use** \`LIKE\` on sys_id fields — use exact match (\`=\`)
- **Never fabricate sys_ids** — always query to find real ones first
- **Never use** \`javascript:eval()\` or arbitrary JS — only \`gs.*\` functions listed above
- **Don't mix** \`^OR\` and \`^\` without looking at Logical Operators above — \`^OR\` binds to one condition, not to all before it
- **Don't use** display values in queries — use internal values (e.g., state=1 not state=New)
- **Don't dot-walk** more than 3 levels deep — performance degrades significantly

## State Values Reference
| Table | Field | Values |
|-------|-------|--------|
| incident | state | 1=New, 2=In Progress, 3=On Hold, 6=Resolved, 7=Closed, 8=Canceled |
| incident | priority | 1=Critical, 2=High, 3=Moderate, 4=Low, 5=Planning |
| change_request | state | -5=New, -4=Assess, -3=Authorize, -2=Scheduled, -1=Implement, 0=Review, 3=Closed, 4=Canceled |
| problem | state | 101=New, 102=Assess, 103=Root Cause Analysis, 104=Fix in Progress, 106=Resolved, 107=Closed |
| sn_customerservice_case | state | 1=New, 10=Open, 18=Awaiting Info, 6=Resolved, 3=Closed |
| rm_story | state | -6=Draft, 1=Ready, 2=Work in progress, -7=Ready for testing, -8=Testing, 3=Complete |

Each class has states of its own, and an instance can change them: 3 is Closed for a change and On Hold for an incident. For any
other class read them from \`sys_choice\` (\`name=<table>^element=state^language=en\`), not from this page.
`;
