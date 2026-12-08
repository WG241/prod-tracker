# 0025. Executive Dashboard

**Date**: 2026-11-11
**Status**: Accepted

## Summary

The Executive Dashboard shows Workforce Group headcount, participation, and approved completion across businesses and units. It keeps closed week figures fixed and withholds performance figures for small groups. The same rules apply when an Executive opens a business or unit from the Dashboard.

## Context

The Executive prototype shows three cards, Business comparison, Weekly trend, and Unit comparison. The Executive’s assignment covers Workforce Group. The role can read aggregate performance, with its own account available through Profile. Individual records and tasks are outside the authority established in [the sign in spec](0005-sign-in-role-access/index.md).

Features 21 and 22 define the reporting periods, rates, task status at week close, and evidence requirements. Executive reporting needs the same calculations across the group and a release rule that stays consistent between the Dashboard and the hierarchy.

## Requirements

- **AC-1**: `/executive/dashboard` follows the Executive prototype with period controls, Total employees, Submission rate, Completion rate, business comparison, six week trend, and paged unit comparison. Charts offer equivalent data tables.
- **AC-2**: The authenticated Executive sees Workforce Group aggregates derived from current effective or captured assignments and approved work. The same week’s business and unit figures agree with the shared projection wherever those figures can be shown. Transfers preserve recorded attribution and late decisions preserve closed figures.
- **AC-3**: Distinct employee headcount includes leave and zero task employees with reliable membership. A person counts once at group level and once in each business or unit where recorded in a range. Rates use the shared summed numerators and denominators.
- **AC-4**: Performance figures with fewer than three contributors are withheld. Withholding also applies to affected parent figures and ranges so a visible total cannot reveal a hidden child or week by subtraction. Directory headcounts remain visible when proven. The same rule applies to Feature 26, charts, and their data tables.
- **AC-5**: Reliable empty results, future periods, unavailable history, and withheld figures have distinct states. No partial aggregate is presented as a complete figure. A valid Dashboard handoff keeps the selected period when it opens a business or unit in Feature 26.
- **AC-6**: Each request rechecks Executive authority and releases only the aggregate fields in this spec. Real database and browser verification covers role changes, archive gaps, suppression, navigation, keyboard access, and failure recovery.

## Options considered

1. Sum the Business Director responses for each business. This appears to reuse the existing endpoints, but duplicates people across transfers, averages rounded rates, and leaves privacy decisions to the client.
2. Reuse the underlying reporting rules in one group read, then apply the Executive release rules before projecting any response. This gives the Dashboard and hierarchy consistent figures and requires explicit cohort and availability logic on the server.
3. Store precomputed Executive figures. That could reduce read cost later, but adds a publication and privacy refresh lifecycle before query cost has been measured.

## Decision

Use option 2. Extend the shared read projection described in [Feature 21](0021-business-director-dashboard.md). Keep one scoped, server side Executive release function for Features 25 and 26. Reuse the existing stack and published history. The first build requires no reporting tables, migration, background job, or new configuration.

## Rationale

One read over the applicable evidence preserves employee and task attribution before totals are calculated. Applying one release rule before any metric reaches the client prevents the same hidden value from appearing through a chart, a trend point, or an aggregate at another level.

## Feature design

### Prototype and period

Open Executive Dashboard in the [HTML prototype](../workforce-prototype-updated.html). Keep its three cards, comparison charts, data tables, and Unit comparison table. The existing shell keeps Dashboard, Businesses, and Reports. Use chart and table labels as links to the corresponding Businesses view when Feature 26 can handle the handoff. In Feature 25 alone the same labels render as text. Reports and Performance records remain separate scope decisions. The accepted Executive authority still governs both.

Use the existing WAT Monday, previous and next controls, This week and date range. Accept an omitted period for this week, an exact `week` ISO Monday, or paired inclusive `from,to` of up to 366 days. Follow Feature 21’s workweek overlap, reliable empty, future, and archive availability rules. Keep all selected Mondays in `includedWeeks`. Trend shows up to six Mondays through the latest selected Monday clamped to the current Monday, with the same historical anchor even if those points are unavailable. A weekend only range without selected workweeks has an empty period and no trend points.

### Data model and aggregation

| Existing source | Relationship | Values |
| --- | --- | --- |
| `AuthSession`, `AuthUser`, `User`, `EmploymentAssignment` | Actor has an authenticated session and one effective group role. Employees have dated assignments. | Fresh Executive authority, current membership and display context. |
| `Business`, `Unit` | Each unit belongs to one business. Current assignment `(unitId,businessId)` must match. | Organisation catalogue, names and grouping identities. |
| `WorkWeek`, `WeeklyTracker`, `WeeklyTask`, `LeaveRecord` | One tracker per employee and week. A task belongs to the same tracker owner. Leave belongs to the employee. | Current week cutoffs, expected days, submission, approved and eligible tasks. |
| `HistoryWeekSnapshot`, `HistoryPersonSnapshot`, `HistoryTaskSnapshot`, `HistoryReviewSnapshot`, `ApprovalDecision`, `AuditEvent` | A published archive has one person row per employee and exact tasks and review evidence. Its publication audit proves completeness. | Frozen scope and labels, expected days, status at close, and archive availability from Feature 21. |

Resolve the actor’s unexpired session, canonical ready identity, active account and single effective `EXECUTIVE` assignment at database `asOf` inside the bounded Repeatable Read transaction. The assignment must have group scope. Only Workforce Group data can enter the projection. Caller business and unit selectors can narrow group summaries where allowed by Feature 26. They cannot establish authority or select a tenant.

Use Feature 21 for expected days, submission from visible task presence, approved and eligible outcomes, WAT boundary rules, proof of archive completeness, and exact correction for late decisions in a delayed archive. Use an active Employee’s one effective business and unit in an open week and validated recorded active Employee business and unit for a closed week. Dated assignments can identify a gap in proof. They cannot substitute for a frozen label or status. Late approval does not modify the Executive week close totals.

Total employees counts distinct proven active `EMPLOYEE` identities within the selected weeks, including zero expected days and zero tasks. Exclude other roles from the count. For a range a transfer contributes once to the group count and once to each distinct business or unit where recorded. Do not sum child headcounts into the parent. Submission counts expected employee week opportunities with a visible task divided by all expected employee week opportunities. Completion counts Approved eligible task instances divided by eligible instances. Use Feature 21’s exclusions and round the final ratio only. Transfers follow the applicable scope for each week.

Current comparisons include active catalogue businesses and units even when they have no employees. Closed comparisons include businesses and units proven by recorded context for the selected weeks, including archived entries with valid history. A captured active Business Director proves business presence. A valid captured active Line Manager’s unit assignment can establish a unit label and membership scope even if it had no employees. Group business rows by `businessId` and unit rows by `(businessId, unitId)`. The open week uses the current pair and each closed week uses the validated recorded pair. If a unit appears under two parents in a selected range, return one row per pair with its own figures, handoff and withholding path. For a scope with an open selected week, use the current name when available for that same scope. Otherwise use the most recent verified recorded name for that pair. If context disagrees within a week, mark the affected label and figures unavailable. Sort by normalized business name, unit name where applicable, then ids. Never infer an archived empty unit from a mutable present name.

### Small group rule shared with Feature 26

Determine release for each selected workweek at group, business and unit level before paging, summing ranges, or building charts. Contributor counts are private sets of distinct employee ids in that workweek. Apply the following independently:

| Figure | Contributors that determine release |
| --- | --- |
| Submission rate | Employees with positive expected days. |
| Completion rate | Expected employees with at least one eligible task in the completion denominator. |
| Task counts and status breakdown | Expected employees with reportable tasks, and contributors to each positive status bucket that can be read or derived from totals. Treat the task count fields as one release group. |
| Full week leave count in hierarchy | Employees with independently verified full week leave, using the Feature 21 classification. |

- A positive cohort of one or two withholds the applicable figure. Three or more can be released when all other rules pass. A proven zero cohort is an available zero. For task counts use the visible non Cancelled task population and the prototype buckets Approved, In progress, Awaiting approval, and Blocked or declined. Include the unshown remainder in the threshold check because it can be derived from the total. If any positive bucket has one or two contributors, withhold the total and all breakdown counts together. Do not return raw numerators or denominators for rates, even when the percentages can be shown.
- When a child’s figure is withheld, withhold the matching parent figure for that workweek, up through group level. Check all children, including those outside the response page. Other independent figures can remain visible. When a selected range includes a withheld workweek for that scope and figure, withhold the matching range figure. A trend point uses the same weekly decision for its scope. No request can bypass release through a period, sort, pagination, data table, or direct hierarchy URL.
- Directory headcount is independent of performance release. Return it when its membership proof is complete. A required missing or contradictory week produces `UNAVAILABLE` for affected figures, and future or outside coverage periods use their own states. A known unavailable week prevents a complete range figure. Future and outside coverage weeks follow the shared projection’s exclusion and labelling rules. Retain a proven headcount when only task or leave evidence is incomplete.
- Serialize each figure as `{ value, state }`, with `AVAILABLE`, `WITHHELD`, `UNAVAILABLE`, `NOT_OPEN`, or `OUTSIDE_COVERAGE`. A mixed selection exposes its per week availability and the aggregate state. Use null for withheld or unavailable values. Chart geometry, tooltips, accessible names, table alternatives and secondary copy use only released values. Do not send employee ids, underlying counts used for suppression, exact personal status, task rows, titles, reasons, or review payloads. The release policy limits inference from these app surfaces. Directory headcounts remain visible by design.

### API and interaction

| Route | Selectors | Result |
| --- | --- | --- |
| `GET /api/executive/dashboard` | `week` or `from,to`, optional `businessPage`, `unitPage` | Clock, selection, selected weeks and availability, three group metrics, paged business comparisons, six week trend, paged unit comparisons. |

Use no store, existing same origin read guards, exact documented keys, safe positive page integers, and deterministic 25 item pages. Apply the [sign in session contract](0005-sign-in-role-access/index.md) before checking Executive authority. Missing, expired or revoked sessions and inactive, missing or inconsistent staff context return 401, with session and cookie cleanup through the existing authentication wrapper where required. If the read transaction detects a newly invalid context after that wrapper check, return 401 without releasing data and let the normal session revalidation handle cleanup. Reserve 403 for a valid authenticated identity whose current role or scope does not permit Executive access. Return 400 for malformed inputs and sanitized 503 for transient service failures. Known evidence states can return with 200. Compute the parent release against the whole scope before page selection. Use bounded set queries and reuse the projection between the charts and data tables.

The handoff uses `/executive/businesses` with normalized period, `businessId` and optional `unitId` from the selected row. Reauthorize at the destination. Preserve existing keyboard and focus behavior. Refetch at the earliest known `nextChangeAt` boundary, foreground revalidation, or Retry. Label retained data stale only while it belongs to the same verified actor, role and selection. Abort or ignore old responses after actor, role, or period changes, including bodies decoded after the change.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| Enter Dashboard | Group authority, period and clock | Fresh session and Executive assignment, database `asOf`, WAT calendar and stored cutoffs |
| Read headcount and rates | Distinct count, weighted rates and eligibility | Current or recorded membership, scoped tasks, expected days, and the shared formulas |
| Compare scopes and trend | Labels, points, ordering and availability | Current catalogue or validated recorded context, per week results and release decisions |
| Release a figure | Available, withheld or incomplete state | Verified weekly evidence, distinct contributor sets and ancestor propagation |
| Open Businesses | Exact scope ids and preserved period | Scoped row identity, normalized selection and fresh destination authorization |

### Critical test scenarios

- Verify two businesses, transfers across units and businesses, a unit appearing under two parents in one range, active zero task employees, closed labels and late approvals using real data. Compare underlying unsuppressed calculation with Feature 21. **AC-2, AC-3**.
- Exercise zero, one, two and three contributors, a small child on another page, a hidden weekly result inside a range, a rare task status bucket and differences between unrelated figures. Inspect serialized responses, charts, and tables. **AC-4, AC-5**.
- Verify archive gap, future selection, reliable zero and chart gaps, then use the period handoff with Feature 26. **AC-1, AC-5**.
- Exercise 401 and session cleanup for actor deactivation or inconsistent staff context, 403 for a valid session with a different role, malformed filters, stale response races, keyboard and screen reader behavior on the running app. **AC-1, AC-6**.

## Build plan

1. Match the Executive Dashboard prototype, period controls, charts, tables, and loading and availability states. **AC-1, AC-5, AC-6**.
2. Reuse the current and frozen reporting projection, wire group and scope figures to seeded PostgreSQL, and enforce the shared Executive release rules. **AC-2, AC-3, AC-4, AC-5**.
3. Verify scope handoff, historical and privacy cases, stable paging, and accessible recovery against a separate database and both app modes. **AC-1 through AC-6**.

## Consequences

A verified headcount can be visible alongside withheld performance. Small units can withhold a parent’s performance figure even when the parent’s own contributor count is large. Reports for this role can reuse the release policy after their scope is decided.

## Follow-up

Feature 26 implements the hierarchy handoff. [Feature 27](0027-executive-performance-records.md) uses the shared release policy for frozen business week records in Reports. [Feature 28](0028-executive-reports.md) uses it for monthly aggregate previews and outputs.
