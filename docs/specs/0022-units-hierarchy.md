# 0022. Business Director Units hierarchy

**Date**: 2026-11-11
**Status**: Accepted

## Summary

The Units page lets a Business Director expand a unit, see its participation figures, and inspect the work behind an employee row. History starts with the selected period and stays within the opened unit when the date range changes. The page uses the same business scope and figures as the Dashboard.

## Context

The Business Director prototype uses an accordion, an employee table, and a task history dialog. Its Dashboard backlog opens the matching unit in that accordion. The Tasks dialog has its own period and status controls and can open a task record.

Feature 21 establishes the director reporting projection and the difference between a closed period figure and the current approval backlog. Feature 22 consumes that projection and adds the exact unit, person, and task reads. Performance records and Reports remain separate destinations.

## Requirements

**User story**

- As a Business Director, I want to open a unit, understand its participation, and inspect employee work for the period I selected.

**Acceptance criteria**

- **AC-1**: `/business-director/units` follows the Business Director prototype with the week control, unit accordion, Submission, Completion and Pending summary, Week and Month control, date range, paged employee rows, and View history. One unit opens at a time.
- **AC-2**: The unit summary reconciles with the Dashboard for the same unit and period. The employee rows distinguish Submitted, Not submitted, On leave, Not expected, and unavailable. The selected period remains clear when a person has rows in multiple weeks.
- **AC-3**: View history opens the selected unit’s task history for the originating period. Date range, status filtering, and paging use verified records from that same unit, including for employees who have moved. An old response cannot populate a newly selected row or period.
- **AC-4**: Opening an exact task shows scoped activity, dates, recorded status, and available review and conversation evidence in a read only detail. A late decision is identified separately from week close. Detail uses the exact task, employee, unit, and week, including carried work.
- **AC-5**: The Dashboard backlog opens the authorized unit at the same period. Closing task detail returns to its originating history list. Closing history restores the unit and row. Resetting the Units breadcrumb closes the drill and keeps the selected period within the director’s business.
- **AC-6**: Every route checks fresh director authority and current or recorded business and unit membership. Missing and unauthorized records produce the same response. Known historical gaps display an unavailable state and expose no guessed memberships, names, or task counts.
- **AC-7**: Keyboard, announcements, small screens, and error recovery work in both app modes. Real database and browser verification covers period changes, transfers, deep links, scoped history, late decisions, and focus restoration.

## Options considered

1. Show only the current unit roster and link to all history for the selected person. This is simple to navigate, but mixes units after a transfer and makes older unit reports hard to reconcile.
2. Keep the accordion and person history anchored to the opened unit and reuse the Dashboard projection. This preserves the context of each row and enables exact reads. The UI has to distinguish different workweeks for one person and show unavailable evidence.
3. Create standalone unit, manager, and person pages. This gives each layer its own address, but changes the approved navigation and adds views before they are needed.

## Decision

Use option 2. Build after the [Dashboard and shared director reporting contract](0021-business-director-dashboard.md). Reuse the existing stack, data, date range dialog, pagination, task detail shell, and authentication boundaries. Add scoped read endpoints and actor bound UI state. The first build requires no migration, background job, or new configuration.

## Rationale

The selected unit explains the figures and the people on screen. Keeping that unit through every drill step preserves the meaning of a transfer and lets the director recover the same view after closing a dialog. A current business assignment governs who may open the screen. Evidence recorded for each workweek governs which employee records the director can see there.

## Feature design

### Prototype and navigation

Open the Business Director role in the [HTML prototype](../workforce-prototype-updated.html), select Units, expand a unit, select View history, and open a task from the All tasks table. Follow those surfaces and the current role navigation. Use the read only detail layout and leave the prototype sample’s Edit task control out of the director view, as the role has no task mutation capability.

- The page initially shows collapsed units. The selected unit opens from its accordion control or from a Dashboard backlog handoff. Use the existing breadcrumb’s Units entry to reset the drill. Reset clears expanded unit, roster page, and dialog state, keeps the normalized period, and focuses the Units heading. Opening a unit from Dashboard focuses its accordion heading once the server validates the unit.
- The top Week control follows Feature 21. The expanded card’s Week option uses the current anchor Monday. Month uses the WAT calendar month containing that anchor’s Monday, from the first to the last calendar day. The date range control supplies custom inclusive dates. Month and custom range include whole workweeks with a Monday through Friday overlap. Preserve the anchor when applying a range and reset to that anchor when clearing it. A direct custom range handoff starts with the last included Monday clamped to the current Monday, or the current Monday if the range contains no workweek. Previous week, Next week, and This week select a single week. Period changes reset roster pagination and close any open employee history or task detail.
- Use the existing table columns. Within a multiweek selection show the row’s week as secondary text under the employee name so a person can appear once in each applicable week. The accordion header’s employee count is distinct active Employee ids with reliable membership in that selection, including full leave and zero task rows. A count is unavailable when membership completeness cannot be established. The header label and summary use the same unit projection as Feature 21.
- View history opens the prototype’s All tasks dialog, scoped to the clicked employee and unit. Its initial normalized period is the unit’s selection. In a multiweek roster the row’s exact week proves the drill target and stays attached as `anchorWeek`. The dialog date range changes only its own result and can span additional workweeks up to the shared limit. Clearing it returns to the originating period. The status selector follows the prototype’s All statuses, Completed, Blocked, Pending, and In progress labels. Completed maps to canonical `APPROVED`. All statuses includes every visible canonical task status. Use the prototype’s Week, Task, Status and Dates columns and stable pagination. Selecting a task opens the matching read only detail. Close or Escape returns to the launching row or a meaningful heading if the row is gone.

### Data model and participation

| Existing source | Keys and relationships | Values used |
| --- | --- | --- |
| `Business`, `Unit`, `EmploymentAssignment`, `User` | Unit belongs to one business. Dated assignment belongs to one User and can reference a unit in its business. | Fresh director authority, live unit membership, current labels and scoped reviewers. |
| `WorkWeek`, `WeeklyTracker`, `WeeklyTask`, `LeaveRecord` | One tracker per workweek and employee. Task ownership must match its tracker. Leave is owned by User. | Period, open participation, visible task counts, live status, and full leave classification. |
| `HistoryWeekSnapshot`, `HistoryPersonSnapshot`, `HistoryTaskSnapshot` | One archive per workweek, at most one person row per archive and User, task tied to the same archive and owner. | Closed scope and labels, expected days, close status, task content and dates. |
| `TaskComment`, `HistoryCommentSnapshot`, `ApprovalRequest`, `ApprovalDecision`, `HistoryReviewSnapshot` | Comments and ordered review attempts belong to the exact task. An approval decision belongs to one attempt. | Readable current or captured conversation, at close review outcome, and exact separately labelled late decision. |

Reuse the shared projection and availability rules from Feature 21 for unit inclusion, historical labels, expected days, and close statuses. The unit summary’s Pending is the period’s Awaiting approval task count. The Dashboard’s live Manager approval backlog can differ after a late decision. Unit rates count expected employee weeks and eligible task instances using the same numerators, denominators, and rounding as the Dashboard.

Return one roster row per proven active Employee and selected week, including people with zero visible tasks. Positive expected days plus any visible task means Submitted. Positive expected days with none means Not submitted. For open weeks, verified full week leave means On leave and other proven zero day rows show Not expected. A closed zero day row without immutable leave classification shows participation as unavailable and completion as Excluded. The roster Tasks column counts visible tasks, including Cancelled. Completion for an expected row follows the shared rate formula, with zero for a reliable empty denominator. With unavailable evidence, use null for unproven fields and withhold dependent links. A valid frozen person snapshot may prove a named row and its unit even when the full week summary is unavailable. Keep independently valid task results accessible where the exact archive and task link can be proven. Missing archives show a scoped availability message and do not supply frozen task details from mutable rows.

History filters select workweeks by the same Monday through Friday overlap rule. Within those weeks, return one visible task row per exact weekly instance, including carries. Use live status on the open week and status at close on closed weeks for filtering and the main status badge. Sort roster rows by week descending, normalized name, then User id. Sort history by week descending, task start, creation instant, then task id. Page at 25 items. Each list’s `total` counts verified matching records before pagination and `complete` indicates whether its selected covered data is complete. When `complete` is false, label the total as verified records and show an incomplete results message, including for zero results. Use bounded pagination over the verified set. A requested page beyond that set returns an empty page with the same verified total and completeness. Distinguish outside coverage and future periods through selection availability.

### API and authorization

All routes below are GET only under `/api/business-director`. Reuse the fresh director transaction guard and WAT clock from Feature 21. Reject unknown and duplicate selectors, malformed identifiers, unsafe pages, and mixed period shapes. Return no store. Pass exact normalized periods to both Dashboard and Units consumers.

| Path | Selectors | Output |
| --- | --- | --- |
| `/units` | `week` or `from,to`, optional `page` | Clock, selection, availability and completeness, and the paged unit catalogue with business label and distinct employee count. |
| `/units/:unitId` | Same period, optional `page` | Clock, same scoped unit summary, availability and completeness, and a page of employee week rows with `personId`, `week`, label, participation, counts, and history availability. |
| `/units/:unitId/people/:personId/history` | Required `anchorWeek` ISO Monday, same period, optional `status,page` | Scoped person label from the authorized anchor row, normalized history selection, availability and completeness, plus page of exact task ids, week, title, employee, dates and displayed status. Default status is `ALL`. Accepted filters are `ALL`, `APPROVED`, `BLOCKED`, `PENDING`, `IN_PROGRESS`. |
| `/units/:unitId/people/:personId/tasks/:taskId` | Required `week` ISO Monday and optional `commentPage` | Exact task with clock, current or frozen context, content, at close status where applicable, latest allowed review evidence, late decision summary where proven, and scoped comment page. |

Allow `unitId` and period in the Units page URL for handoff. A direct handoff to a valid unit on another catalogue page opens the unit by the exact detail endpoint and places it in view. Preserve each stable catalogue page’s order and count a pinned unit once. Use a regular link to the existing Units route with normalized selectors. Avoid adding sidebar items or routes to the visible shell. Reset the breadcrumb through a same business Units navigation without its `unitId`.

- An active director may read only their assigned business. For current rows, require an active Employee with one effective matching business and unit assignment, and a task owned by that person’s exact tracker. For closed rows, require valid captured context with role `EMPLOYEE`, matching business and unit ids, and an exact archive, task, week and owner relationship. Cross business transfers cannot disclose current work to the old business. Transfers between units cannot expose the new unit’s work in the old unit’s dialog. Retain captured labels for historical context even after rename, transfer, or archive.
- The history list reauthorizes `anchorWeek` for the exact person and unit on every request before applying the dialog range. A valid anchor with no matching work in the new range produces a genuine empty result. The task route verifies the supplied `week` independently and never resolves a task by id or series alone. A remembered row, a URL, a broader `canReadPerson` result, or relief assignment cannot grant director access. Reads do not mutate work, add comments, trigger notifications, or publish history.
- Use scoped current comments and exact review evidence for an open week. For a closed record, return comments from that task’s archive created before freeze with the captured text, author label and time. Select the latest captured review attempt submitted before freeze. Include only decisions recorded before freeze in the close review. A proven late decision on that attempt leaves the close review pending and appears separately with outcome and decision time from its immutable decision. Require matching owner, task and attempt. Keep late reviewer identity and reason outside that overlay. Frozen text and badge stay tied to the week close projection. An uncertain decision link cannot change the badge or grant access.
- Return 400 for malformed selectors, 401 for missing or expired sessions, 403 for invalid director authority, and a common 404 for missing, hidden, or outside scope identifiers. Return a scoped unavailable state with 200 for known incomplete lists. Return a sanitized 503 for a service failure or when the requested exact detail has independently proven scope but lacks required task evidence. Never reveal missing evidence for an unproven person or task.

### Client and failure behavior

Use the shared page and dialog primitives, accordion buttons with expanded state and control relationships, semantic tables, scoped loading and error announcements, and predictable focus restoration. Date range controls remain accessible inside the history flow. At narrow widths use the existing horizontally scrollable table wrapper, with the surrounding page able to reflow. Follow the prototype labels and existing English copy conventions.

Use actor and business bound memory state for the unit, page, history anchor, selection, filters, detail and focus opener. Refetch at `nextChangeAt`, on foreground revalidation, and on Retry. Abort in flight work and ignore delayed bodies when actor, business, unit, person, period or detail changes. Retain same selection data on a transient failure only with a stale label. Withhold private rows while authority is being revalidated. On success restore the relevant focus. On denial close the drill, drop its private data, and return focus to the nearest available heading. Loading and failure never render as an empty success.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| Open Units | Unit identity, name, business, employee count | Authorized business, active Unit rows or validated selected historical unit context, and distinct scoped roster members |
| Expand a unit | Selected weeks, rates, pending count, employee rows and participation | Shared reporting projection, week or date selectors, expected days, task presence and effective leave proof |
| Open history | Employee label, unit, anchor, starting period | Exact clicked person and week from the scoped roster, validated again on the server, plus normalized Units selection |
| Filter tasks | Task ids, week labels, date spans and status badges | Validated history period, exact tracker or archive and owner links, canonical or close statuses, task dates and stable order |
| Open task | Activity, scope labels, comment page, review and late outcome | Exact owner and week task source, matching comments and immutable review records, and freeze instant |
| Reset or close | Restored page, period, open accordion and focus | Actor bound initiating navigation and stable row or heading references |

### Critical test scenarios

- Open Units from Dashboard for a unit on another page, then compare its summary. Test Week, Month across a calendar boundary, custom range, large page numbers, breadcrumb reset, and restored focus. **AC-1, AC-2, AC-5**.
- Transfer an employee between units and businesses, archive a unit, and check the recorded history and denied current reads. Try forged unit, anchor, person, week, task, and conflicting selectors across roles. **AC-3, AC-4, AC-6**.
- Verify no task, full and partial open week leave, closed zero days with unknown leave, visible Cancelled work, multiweek rows, an incomplete verified page and a genuinely empty filter result. **AC-2, AC-3, AC-6**.
- Open a carried task by exact id and week. Check read only comments, an as of close status, a separately displayed late decision, and identical Dashboard rates before and after that decision. **AC-2, AC-4**.
- Exercise loading, stale refresh, account change during response decoding, keyboard and Escape behavior, narrow widths, and a screen reader in the running app. **AC-1, AC-5 through AC-7**.

## Build plan

1. Open Units, expand a unit, and inspect the history and task detail in the prototype. Build the accordion, period controls, roster and dialog shell from existing components. **AC-1, AC-5, AC-7**.
2. Reuse the director projection and wire the unit catalogue and roster to seeded PostgreSQL, including period availability and the Dashboard handoff. **AC-2, AC-5, AC-6**.
3. Wire authorized person history, date and status filtering, exact task detail, late outcomes and focus recovery. **AC-3, AC-4, AC-6**.
4. Verify the full drill with separate database fixtures and the real app in development and production. **AC-1 through AC-7**.

## Consequences

A transfer keeps its original unit attribution on captured work. Multiweek periods can show several rows for one person. The same reporting projection keeps the Dashboard and Units consistent, and a missing archive remains visible as an availability gap.

## Follow-up

Feature 23 owns Performance records and export. Feature 24 owns Reports.
