# 0023. Business Director Performance records

**Date**: 2026-11-11
**Status**: Accepted

## Summary

Performance records lets a Business Director review frozen employee work for their assigned business. Each row represents one employee in one workweek. The CSV contains every matching summary row in table order when the selected records are complete.

## Context

The Business Director prototype provides week and date controls, employee search, status filtering, a summary table, an Export CSV action, and a Frozen record drawer. This view reviews closed records and preserves the sign off and manager recorded for that week. Features 21 and 22 establish the authority, frozen evidence, task outcome, and late decision rules.

The prototype uses its sample task exporter for both Records and Reports. This feature needs an export that follows the Records table. Feature 24 owns task level report downloads.

## Requirements

- **AC-1**: A Business Director can open the prototype’s Performance records view, select closed weeks or a date range, search employees, filter status, and browse stable pages. The initial selection is the latest frozen week, with a clear availability message if its archive is missing.
- **AC-2**: A complete archive includes every recorded active Employee in the assigned business, including employees with zero tasks. Each row uses the original week, unit, manager, visible tasks, and week close outcomes. A transfer or late decision leaves those figures intact.
- **AC-3**: Opening a row shows the exact frozen employee record, including task activity, dates, recorded outcomes and proven sign off. A late decision appears separately. The drawer restores the originating selection and focus on close.
- **AC-4**: Export CSV contains all employee week summary rows that match the current table filters and order, across pages. A complete zero match result exports headers only. Incomplete selections and stale export requests receive clear feedback and no partial file.
- **AC-5**: List, drawer, and export recheck the current director and recorded business scope independently. Another role or business cannot read or download the data. Spreadsheet and filename input is handled safely.
- **AC-6**: The running app verifies filters, empty and unavailable states, export parity, recorded attribution, late outcomes, actor changes, and accessible keyboard and screen reader operation in both app modes.

## Options considered

1. Export task detail from the existing prototype action. This provides activity and dates in one file, but expands a table summary into a different set of records and makes filtered results harder to reconcile.
2. Reuse the frozen projection and export the matching employee week summaries. This gives the table and CSV one contract. Individual activity stays in the drawer and in the separately authorized Reports feature.

## Decision

Use option 2. Build on the [Dashboard reporting contract](0021-business-director-dashboard.md) and the [Units detail contract](0022-units-hierarchy.md). Reuse the existing stack, published history and shared UI controls. The first build requires no schema migration or export storage.

## Rationale

Employee week rows preserve the original attribution and show who had no work recorded. A shared query and stable order make the download verifiable against the table. A complete selection gives the CSV a clear meaning when it leaves the application.

## Feature design

### Prototype and period

Use the Business Director role in the [HTML prototype](../workforce-prototype-updated.html). Follow Performance records, Filters, and the Frozen record drawer. Use the existing sidebar entry, week controls, filter popover, drawer, and paged table. In a range, show the row’s week as secondary text in the Employee cell and include it explicitly in the CSV.

- Resolve the latest frozen week as the most recent workweek on or before the current WAT Monday whose cutoff has elapsed. Use `WorkWeek.freezesAt` when present and the existing Africa/Lagos workweek calendar otherwise. Resolve it before checking archive availability. The initial page and This week control show that frozen selection with the existing explanatory banner when the current week is open. Keep its effective Monday in the normalized result so subsequent requests and exports use the same week. An explicit past week stays selected even when its archive is missing. An explicit future or open week has an unavailable for records state. Previous and Next operate on the effective week and Next stops at the latest frozen week.
- Use `week` ISO Monday or paired inclusive `from,to` with the shared 366 day limit and Monday through Friday overlap. Ranges may include both frozen and other periods. Show verified rows and label the selection incomplete if any selected week is open, future, outside coverage, or unavailable. A range with no intersecting workweek is a distinct empty period and cannot export. Preserve the original selection on Retry.
- Filter by captured employee display name using trimmed case insensitive text up to 120 characters, then apply one status filter. Default is `ALL`. Completed maps to `APPROVED`, Blocked to `BLOCKED`, and On hold to `ON_HOLD`. A row matches a status if any exact task has it at close. The row’s counts and its drawer continue to show all visible work for that employee week. The prototype’s On leave option is unavailable while the archive has no immutable leave classification. Use the existing field description to explain the reason and return `422 FILTER_UNAVAILABLE` for a direct attempt to use that selector. Clear filters resets search and status, preserves the week anchor, clears a custom range back to the anchor, and resets the page.

### Data model and row rules

| Existing source | Relationship | Values |
| --- | --- | --- |
| `AuthSession`, `AuthUser`, `User`, `EmploymentAssignment`, `Business` | Session and ready identity belong to the actor. One effective Business Director assignment supplies one business. | Fresh director authority and scope. |
| `WorkWeek`, `HistoryWeekSnapshot`, `AuditEvent` | One archive per workweek and one matching publication audit. | Closed week identity, freeze, completeness and immutable publication proof under Feature 21. |
| `HistoryPersonSnapshot`, `HistoryTaskSnapshot` | One person row per archive and employee. Every task must match the same archive and owner. | Original names, membership, expected days, task identity, status and recorded activity. |
| `HistoryReviewSnapshot`, `ApprovalRequest`, `ApprovalDecision` | Review belongs to the exact archived task and attempt. A request has at most one immutable decision. | At close sign off and separate late outcome, using Features 21 and 22. |

Include each validated active `EMPLOYEE` snapshot for the actor’s business once per week. Use the recorded employee, unit, and manager labels. Current account status and assignment do not filter a closed row. Reuse Feature 21 completeness and status at close, including the exact late decision correction for delayed publication. Keep verified row identities and values accessible when independently proven. Name an unavailable person only when valid recorded business scope supports that name. Never derive a closed label from the present directory.

Tasks counts all visible task instances, including Cancelled. Approved and Blocked count their close statuses over those visible tasks. Completion uses Feature 21’s approved over eligible rule for expected employees. A reliable empty eligible denominator gives zero. A captured zero day row shows Excluded for completion and unavailable for the reason. Use null for unproven values and withhold drill actions that lack exact evidence. Sort by displayed completion descending, null last, week descending, normalized captured name ascending, and stable person id ascending. Page at 25. Return a verified filtered total and `complete` as in Feature 22. When incomplete, label that total and any zero result accordingly.

The drawer resolves exact `personId` and `week` against current director and recorded business authority. Use the existing Frozen record layout, recorded manager and workweek, and an independently paged task list sorted by start date, creation instant, then task id. Show close status, activity, task dates, and at close sign off from the latest exact archived attempt. For a proven late decision show outcome and actual decision time separately, without late reviewer identity or reason. Use captured blocker or hold reason when present, and captured decline reason only from the matching decision. Show no tasks recorded when the exact employee week is proven and empty. Treat uncertain content as unavailable. The selected list row and filters remain intact on drawer close or Escape. Use a stable focus opener and fall back to the table heading when the row has gone.

### API and CSV contract

All routes are GET only under `/api/business-director` and use the same bounded Repeatable Read authority and `asOf` as Feature 21. Apply exact same origin read guards and `Cache-Control: no-store`. Authorize before looking up personal data, computing a count, or returning an attachment.

| Path | Inputs | Output |
| --- | --- | --- |
| `/performance-records` | `week` or `from,to`, `search`, `status`, optional `page` | Clock, effective selection, latest frozen Monday, availability, completeness, verified summary page, and quoted export `viewTag` when eligible. |
| `/performance-records/people/:personId/weeks/:week` | Optional `page` | Exact frozen person and recorded context, clock, availability, and paged task detail and review evidence. |
| `/performance-records/export.csv` | Explicit effective `week` or `from,to`, normalized `search` and `status`, `If-Match` from the successful table response | UTF-8 CSV attachment for all matching rows in the table order. Excludes a page selector. |

- The table and CSV call one normalized selector and summary projection. The server derives `viewTag` from a versioned canonical digest of actor id, business id, effective selection, normalized filters, sort, and the complete selected archive and publication proof ids. Page and wall clock stay out of it. The export reruns authorization and availability, recomputes the digest inside its own read transaction, and compares the exact `If-Match` tag before generating bytes. The tag is a precondition and grants no access. A changed tag returns `412 VIEW_CHANGED`. Refresh the table before retry. Exports cannot rely on a stale client table, copy just the page, or silently change business or period.
- CSV fields in order are `Week starting`, `Employee`, `Unit`, `Manager`, `Tasks`, `Approved`, `Blocked`, `Completion`. Use ISO Monday, the same labels and counts as the table, percent text for numeric completion, and `Excluded` for proven zero expected days. File name uses `performance-records-YYYY-MM-DD.csv` for a week or `performance-records-YYYY-MM-DD-to-YYYY-MM-DD.csv` for a range. No staff ids, credentials, leave details, comments, search text, or raw names in the filename.
- Share the server CSV writer with Feature 24. Use a UTF-8 header, comma delimiters, CRLF records, quoted fields, and doubled embedded quotes. Before quoting user authored text, prefix `Text: ` if it starts with tab, CR, LF, or an ASCII or full width formula initiator (`=`, `+`, `-`, `@`, `＝`, `＋`, `－`, `＠`), including when preceded by whitespace or control characters. This changes only risky text in the downloaded representation. Test that such cells start with literal text and that quotes, newlines and delimiters remain in the same cell. Use `text/csv; charset=utf-8`, `Content-Disposition: attachment`, and `X-Content-Type-Options: nosniff`. Bound each download to 10,000 rows and 10 MiB of encoded content, including the header. Fully validate and serialize within the bound before sending an attachment so failures produce no truncated file.
- Return 400 for malformed or unknown selectors, 401 for a missing or expired session, 403 for the wrong role or invalid business assignment, common 404 for missing and outside scope detail identifiers, 409 `EXPORT_UNAVAILABLE` for an incomplete selection, 422 `EXPORT_TOO_LARGE` when over a bound, 428 for missing `If-Match`, and sanitized 503 for database failures or unavailable exact evidence for a proven detail. An incomplete list can still return 200 with verified data. No export or read rewrites archives or task state.

The page uses actor and business bound requests, retry, stale labels and accessibility patterns from Features 21 and 22. Reset pagination on selector changes. Withhold export when data is stale, incomplete, unverified, or revalidating. Hold the authenticated response in memory only for the requested download, clear it on actor or selector change, and release temporary browser URLs after use. Announce download failure or readiness accessibly.

### Value sourcing

| Action | Value | Source |
| --- | --- | --- |
| Open Records | Effective period and availability | Database `asOf`, WAT week cutoffs, normalized selector, published archive and audit proof |
| Filter and list | Employee, unit, manager, counts, completion and order | Validated captured person and tasks, close status rules, normalized filter and stable sort |
| Read a frozen record | Task content, dates, sign off and late decision | Exact person and week archive, task and review snapshots, matching immutable late decision |
| Download | All matching rows, file name, freshness, attachment availability | Same filtered projection, explicit effective dates, scoped view digest, completeness and bounds |
| Close or refresh | Focus, loading, denial and stale feedback | Originating list row, verified actor and selection, shared request state |

### Critical test scenarios

- Select the current open week by default and a missing latest freeze. Verify the explanatory state, older week selection, mixed range and no silent jump. **AC-1, AC-2**.
- Verify a transfer, a late approval before archive publication, a late approval after publication, a zero task employee, a zero day record, and exact drawer authorization. **AC-2, AC-3, AC-5**.
- Compare multi page CSV data with the table after search and status filters. Check zero matches, archive gaps, stale `If-Match`, actor transfer, limits and unsafe cell values. **AC-4, AC-5**.
- Verify filters, Retry, rapid navigation, no stale exports, keyboard operation, focus restoration and narrow screen behavior on the running app. **AC-1, AC-3, AC-6**.

## Build plan

1. Match the director’s Records table, week controls, Filters, and Frozen record drawer in the prototype. **AC-1, AC-3, AC-6**.
2. Wire the frozen business projection, exact detail, status filtering, availability, and stable paging to seeded PostgreSQL. **AC-1, AC-2, AC-3, AC-5**.
3. Implement and verify the shared CSV writer, complete filtered export, and view precondition. **AC-4, AC-5**.
4. Verify the scoped flows, archival evidence, export parity, and accessibility with a separate database and the running app. **AC-1 through AC-6**.

## Consequences

The CSV represents the same summary as the table and retains one row per employee and week. Older weeks with missing archive evidence remain visible as availability gaps. Reports can reuse the CSV writer without sharing the Records output shape.

## Follow-up

Feature 24 owns monthly report previews, task level exports, and browser printing.
