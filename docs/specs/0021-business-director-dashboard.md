# 0021. Business Director Dashboard

**Date**: 2026-11-11
**Status**: Accepted

## Summary

The Business Director Dashboard shows participation, approved completion, and work that needs attention across the director’s business. Closed weeks retain their figures from week close. The approval backlog shows work from the selected period that still needs a decision today.

## Context

The Business Director prototype shows seven metrics, Unit comparison, Weekly trend, Manager approval backlog, and Stale & repeated blockers. Its sample percentages and named rows illustrate the layout. The live implementation gets those values from the existing workforce, weekly task, and review records.

Director authority follows a current business assignment. Current work and closed work have different evidence for deciding where it belongs. Feature 22 consumes the same period, unit scope, and metric definitions when it opens the team behind a Dashboard row.

## Requirements

**User story**

- As a Business Director, I want to compare participation and approved completion across my units and see where managers need to act.

**Acceptance criteria**

- **AC-1**: `/business-director/dashboard` matches the Business Director prototype’s week controls, seven metric cards, comparison, trend, backlog, blocker panel, and overdue banner. Both charts have equivalent data tables. The heading uses the director’s assigned business name.
- **AC-2**: The server derives one business from a fresh director session. Current reporting uses effective Employee assignments. Closed reporting uses validated recorded business and unit membership. Transfers, inactive accounts, forged unit identifiers, and other roles cannot widen scope.
- **AC-3**: Current and closed selections use the same participation and completion formulas with the applicable evidence. The Dashboard and Units agree on the same period. Partial leave, automatic carry, cancelled tasks, and employees with no tasks follow the documented rules. A late decision leaves week close figures intact. A captured zero day count alone does not prove full week leave.
- **AC-4**: Unit comparison and the six week trend use real scoped records. Reliable empty data displays zero. Future, unavailable, and outside coverage periods have distinct states. Missing required evidence cannot turn an incomplete aggregate into a zero or a partial rate.
- **AC-5**: The backlog groups exact requests still pending today from the selected workweeks by their permanent reviewer and scoped unit. It shows count, oldest wait, and the configured overdue signal. Its handoff to Feature 22 preserves unit and period. The director has no review action.
- **AC-6**: The blocker panel shows scoped blocked tasks past their planned end or blocked in consecutive workweeks along the same carry chain. It counts each qualifying chain once and uses the applicable week’s evidence for the description.
- **AC-7**: Keyboard, retry, loading, stale data, and actor change behavior work in development and production. The real database verification proves business isolation, frozen figures, live backlog, and the reporting relationship used by Feature 22.

## Options considered

1. Aggregate current tasks and assignments for all periods. This is a small query, but a transfer or late approval would change a previously displayed week.
2. Derive a shared director projection from current assignments, captured week evidence, and exact current approval requests. This preserves attribution and gives the Dashboard and Units the same figures. It requires explicit availability and separate time rules for historical figures and pending work.
3. Store director reporting totals and refresh them in a separate job. This can make reads cheaper, but adds synchronization, repair, and deployment work before the current query cost is known.

## Decision

Use option 2 on the existing React, Express, PrismaPg, and PostgreSQL stack. Add the first business reporting projection in Feature 21 and reuse it in Feature 22. Compute from the existing records within a bounded read transaction. The first build requires no reporting table, migration, background job, or new configuration.

## Rationale

The same closed workweek must keep the same business totals even when a reviewer acts later. A separate live backlog answers which requests still need attention. Matching the exact workweek and recorded unit lets both views agree without maintaining duplicate totals or changing what Employee and Line Manager screens already display.

## Feature design

### Prototype and boundaries

Use the Business Director role in the [HTML prototype](../workforce-prototype-updated.html). Follow the Dashboard order, Week and date range controls, charts with View chart data, Manager approval backlog rows, and the existing blocker and overdue banners. Use existing shell navigation and tokens. Banner dismissals are view state for the current actor and selection. Feature 22 implements the receiving Units drill. Feature 21 may stage the handoff contract and keep the action unavailable until that destination can consume it. Performance records, Reports, and manager actions belong to their existing features.

### Data model and authority

| Existing source | Keys and relationships | Values used |
| --- | --- | --- |
| `User`, `EmploymentAssignment`, `Business`, `Unit` | User to dated assignments is one to many. Business to units is one to many. Assignment `(unitId,businessId)` references the unit in its business. | Current account, role, business, unit, reviewer and display labels. Business and unit archive dates govern current directory inclusion. |
| `TrackerSettings`, `WorkWeek`, `LeaveRecord`, `WeeklyTracker`, `WeeklyTask` | Workweek has one tracker per employee. Task `(trackerId,ownerId)` references the matching tracker. Leave belongs to a User. | WAT calendar, freeze, overdue threshold, current expected days, task presence and status. |
| `HistoryWeekSnapshot`, `HistoryPersonSnapshot`, `HistoryTaskSnapshot`, `HistoryReviewSnapshot` | At most one published archive per workweek and one person snapshot per archive and User. Task snapshot belongs to that archive and its exact owner. Review snapshot belongs to that task. | Recorded attribution, expected days, titles, dates, statuses and exact review evidence. |
| `ApprovalRequest`, `ApprovalDecision`, `TaskSeries` | Task has ordered requests and each request has at most one decision. Carry parent links remain in the same series and owner. | Latest exact pending request, permanent routing, elapsed age, and verified carry lineage. |

Resolve the persisted session and the actor’s single effective `BUSINESS_DIRECTOR` assignment using a fresh database timestamp (`asOf`) inside the same Repeatable Read transaction as the projection. Require an active account, ready canonical identity, unexpired session, and active assigned business. Derive business authority exclusively there. Apply it before joins, grouping, ordering, pagination, or totals. The broader person and task policies are insufficient for these endpoints because their role and unit predicates differ. Use the existing helpers for clocks, session rules, date validation, and snapshot validation without broadening a manager’s scope.

### Period and reporting projection shared with Feature 22

- Accept no selector for the current Africa/Lagos Monday, a single `week` ISO Monday, or paired inclusive `from,to` dates of at most 366 days. `includedWeeks` is the sequence of whole selected workweeks whose Monday through Friday intersects the range, regardless of availability. A weekend only range can include zero weeks. Future weeks are `NOT_OPEN`. Use `TrackerSettings.trackingStartsOn` with the validated `HISTORY_TRACKING_STARTED` audit and the protection validator to identify the historical coverage boundary. A week before proven coverage without a purported archive is `OUTSIDE_COVERAGE`. Missing required evidence in coverage, an unproven coverage boundary, or a contradictory archive is `UNAVAILABLE`. A valid published archive can establish coverage on its own. Use stored workweek cutoffs when present, and the canonical calendar helper for a missing current workweek. GET creates no weeks, trackers, captures, decisions, or audit rows.
- For an open current week, use active `EMPLOYEE` accounts with one effective assignment in this business and a valid unit in it. Take current display context from that assignment and calculate expected days with the existing calendar and effective leave rules. When a current week has no tracker, an otherwise expected employee still belongs to the denominator. An archived current business or unit is unavailable for current reporting.
- For a closed aggregate, require `HistoryWeekSnapshot.weekId`, `startsOn`, and `freezesAt` to match `WorkWeek`, and `capturedAt` to match `WorkWeek.rosterCapturedAt` at or after freeze. Require exactly one append only `HISTORY_SNAPSHOT_PUBLISHED` audit for that archive id. Its week and capture timestamp must match and its recorded person and task counts must match the archive row counts. The publisher records these counts after validating the complete roster, including people with no tasks, and commits the archive and audit together. This proof can certify an empty business in a complete week. Validate scoped person context, expected day count, and every relevant task’s exact archive and owner link. Contradictory scoped evidence withholds affected aggregates. Whole archive counts and diagnostics stay on the server. Historical `businessId`, `unitId`, role, active status, and labels come from validated person context. Dated source assignments may help establish that evidence is missing. They do not supply historical labels or grant access to uncertain records. A legacy tracker snapshot alone can establish recorded person context for an unavailable message. It cannot certify closed task totals or a task detail in these director views. A valid historical unit with evidence remains selectable after archival.
- For both features, select the latest captured review attempt submitted strictly before freeze by attempt number. Use its exact request id and require the same task, owner, and attempt number when matching an immutable decision. For a delayed archive that captured an Approved or Declined result from that exact attempt’s decision at or after freeze, use Awaiting approval as the status at close. A decision recorded after publication leaves the archived close status unchanged. Expose either proven late decision separately in Feature 22. The normal writers close task creation, content edits, deletion, comment writes, and new submission attempts at freeze. The closed source guards protect captured content and permit only the exact late outcome change. Detect contradictory evidence, including a task created after the close boundary, a linked source task deleted after freeze, a later submission attempt, or an unexplained post freeze task edit. In particular, a source task `updatedAt` at or after freeze needs the matching exact late decision at that instant and unchanged captured fields. Treat the affected close projection as unavailable if its timeline cannot be proven. Use archived comment text with a creation instant before freeze. Current task status never supplies a missing or invalid close status.
- Count one participation opportunity per expected employee per selected week. Expected means an active Employee with at least one expected working day. Submitted means an expected employee has at least one visible task in their exact tracker or archive, including automatically carried tasks and visible Cancelled tasks. Calculate submission as total submitted opportunities divided by total expected opportunities. In the open week, full week leave means effective leave covers all five WAT workdays and expected days equal zero. Other proven zero day open rows are Not expected. Partial leave with positive expected days remains eligible. In a closed week the captured expected day count proves eligibility, but zero days do not distinguish leave from other causes. Show that classification as unavailable and keep the verified exclusion from rates. The current archive has no immutable leave classification. Use current leave intervals only for open week classification and keep leave dates and reasons out of director responses.
- Count task cards over visible tasks for expected employees. `totalTasks` excludes Cancelled. `approved`, `inProgress`, and `awaitingApproval` count their applicable statuses in that population. Completion is Approved divided by eligible tasks, with Awaiting approval and Cancelled excluded from eligibility. Exclude deleted work and preserve each real weekly task instance in a carry series. Round only the displayed ratios to the nearest integer. Return zero for a proven empty denominator. `peopleOnLeave` counts distinct scoped Employee ids with a verified full leave week in the selection when the included reporting weeks can establish the count. If a closed zero day row or another relevant evidence gap leaves that classification unknown, return null for the leave card and retain independently proven figures.
- Compute range rates from sums of numerators and denominators. Unit totals use the recorded or current unit for each employee and week. Return `includedWeeks` and availability by week. A scoped unavailable required week withholds the affected selection aggregate. Future and outside coverage weeks are excluded from totals and clearly identified. A selection containing only those states has no rate. A valid zero week range returns an empty period state. For the unit list, use current unarchived units when the selection contains the open week, plus units present in valid frozen Employee evidence. In a closed selection use recorded unit labels from the latest included evidence for each unit. Sort by normalized name then unit id. Return null values where evidence is incomplete. A unit chart row and its table row share one result object.
- Trend contains up to six Monday points ending on the last selected Monday in `includedWeeks`, clamped to the current Monday. It has a date anchor even when none of the selected weeks can contribute a rate. An all future selection shows the trend through the current week with a separate Not open state for the selected figures. An all unavailable or outside coverage historical selection keeps its historical anchor. Use the same formulas for each point and leave a gap where that point has unavailable or outside coverage evidence. An empty week range produces no trend points.

### Approval backlog and blockers

- The Awaiting approval metric is a period figure. The live backlog accepts only each task’s latest exact `PENDING` request with no decision, canonical `AWAITING_APPROVAL`, intact submission evidence, and a matching visible task, owner, tracker, and selected workweek. The employee and permanent assigned reviewer must still have consistent current reporting assignments in the director’s business. For a closed week require its recorded employee unit and exact captured task as well. Group by permanent reviewer id and the employee unit used for that workweek. Relief does not move the group or add another row. Keep routing that cannot be proven out of counts and present a scoped availability indicator where known in business. Use complete 24 hour periods from `submittedAt` to `asOf`, and the current `TrackerSettings.overdueApprovalDays`. Sort by oldest pending instant then reviewer and unit ids. Derive the overdue banner from the full matching result, independent of pagination. The Units handoff passes `unitId` and normalized period without a manager filter or review permission.
- A task qualifies as stale when its status for the displayed week is `BLOCKED` and its inclusive `endsOn` is earlier than the WAT date of that week’s reference instant (`asOf` for current, `freezesAt` minus one millisecond for closed). A task qualifies as repeated when its exact `carriedFromId` links it to a task blocked in the immediately preceding workweek with the same `seriesId` and owner, and both instances have verified scope in this business. The preceding week can fall before the selection. Use the close projection for a closed predecessor. Missing or out of scope predecessor evidence never proves repetition. Where stale and repeated both apply, display one row with both facts. Across a range, keep the newest qualifying selected instance per series, then sort by week descending, due date ascending and task id. Titles, labels, and any blocker explanation come from the same authorized live or captured record. Render bounded plain text. Missing reason text falls back to a fixed Blocked message. An unavailable selected week remains visibly unavailable even if other weeks yield valid rows.

### API and client behavior

| Endpoint | Selectors | Result |
| --- | --- | --- |
| `GET /api/business-director/dashboard` | `week` or `from,to`, plus optional `unitPage`, `backlogPage`, `blockerPage` | `asOf`, `nextChangeAt`, `currentWeekStart`, scoped business label, normalized selection, included weeks and availability, seven metrics, paged unit comparison, trend, paged backlog with overdue summary, paged blockers. |

Validate exact allowed keys, ISO dates, and safe positive page integers. Each page has 25 items and deterministic ties. Handle oversized pages through the existing bounded page helpers. Use no store, existing same origin read guards, 400 for malformed selectors, 401 for missing or expired sessions, 403 for invalid director authority, and sanitized 503 for service failure. Section level known availability can be returned with 200. Run bounded set queries and avoid per unit or per employee network round trips. Profile data, credentials, other businesses, and write capabilities stay out of responses.

`nextChangeAt` is the earliest relevant known boundary after `asOf`, including session expiry, WAT midnight, a selected freeze, or a pending request’s next age threshold. Refetch on the boundary, foreground revalidation, or Retry. A failed refresh can retain data only for the same verified actor, business, and selection with a stale label. A change to any of these aborts the previous request and discards its result, even if it completes during decoding. Preserve table alternatives, keyboard operation, visible focus, and accessible announcements.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| Enter Dashboard | Business label, available period, clock | Effective director assignment, active Business row, `WorkWeek`, database `asOf` and WAT calendar |
| Read cards and compare units | Expected, submitted, eligible, counts, rates, names and evidence availability | Scoped assignments or published snapshots with matching audit, visible tasks, current leave for open week classification, recorded unit labels, and the rules above |
| Read trend | Week labels, rates and gaps | Normalized Monday sequence and per week projection availability |
| Review backlog | Reviewer, unit, request count, age and overdue | Exact pending request, current routing, selected period membership, `submittedAt`, `asOf`, current threshold |
| Read blocker | Title, reason, stale or repeated, week | Scoped live or captured task, reference date, `carriedFromId` and validated preceding task |
| Open Units | Target unit, period, focus intent | Backlog result’s scoped `unitId`, normalized selection and authorized client navigation state |

### Critical test scenarios

- Real directors for different businesses see only their own live employees and units. Another role or a transferred director receives the appropriate denial. Closed employee history stays in the recorded business after an employee transfers. **AC-2**.
- Compare business and unit counts for no task, full leave, partial leave, cancelled, pending, carried and manager owned work. Check weighted rates across weeks, a zero denominator, and a carry predecessor from a different business. **AC-3, AC-4, AC-6**.
- Verify delayed publication after a late approval, a late decline, a corrupt review link, and a complete archive followed by a late decision. Confirm frozen metrics stay fixed and current pending work disappears from the backlog. **AC-3, AC-5**.
- Verify year boundaries, all future and outside coverage selections, a missing publication audit, a complete week with no in business rows, historical zero days with unknown leave, deterministic paging, and overdue age before and after the configured threshold. **AC-3, AC-4, AC-5**.
- Exercise both charts and their table alternatives, dismissal, reload, stale response and focus in the running app at narrow width and with keyboard and screen reader verification. Verify the Units handoff against Feature 22 when available. **AC-1, AC-5, AC-7**.

## Build plan

1. Open the Business Director Dashboard in the prototype and compose the existing shell, week controls, cards, tables and chart states. **AC-1, AC-7**.
2. Implement the transaction scoped director authority and reusable live and frozen projection. Wire the Dashboard cards and charts to seeded PostgreSQL data. **AC-2, AC-3, AC-4**.
3. Wire exact pending backlog, the blocker panel, and the documented Units handoff. **AC-5, AC-6**.
4. Verify live and closed data, security, failure handling and accessibility with separate database fixtures and the running app. **AC-1 through AC-7**.

## Consequences

The Dashboard remains useful for current work while preserving closed figures. Older weeks without reliable task evidence show their availability state. Feature 22 can reuse the same source rules without keeping another reporting store.

## Follow-up

Feature 22 implements the receiving Units drill. Performance records and Reports remain Features 23 and 24.
