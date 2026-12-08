# 0024. Business Director Reports

**Date**: 2026-11-11
**Status**: Accepted

## Summary

Business Directors can preview a monthly report for their assigned business and download its task data as CSV. A complete report can also be saved as a PDF through the browser. The app builds reports from frozen work when requested and labels previews that have gaps in weekly history.

## Context

The Business Director prototype shows Monthly reports with a Preview, PDF, and PPT control on each row, a Raw data CSV action, and a report preview dialog. The report generator form and its wider scope options belong to the HR view. The director’s first report flow covers the business and calendar month selected from the list.

Feature 21 establishes fixed week close figures. Feature 22 defines exact frozen task and review evidence. Feature 23 establishes the shared CSV writer, safe attachment behavior, and scoped view preconditions.

## Requirements

- **AC-1**: `/business-director/reports` follows the director prototype’s monthly catalogue and report preview. Each monthly entry reflects the configured reporting day, the scoped business, and real archive availability. The UI states which controls can produce output.
- **AC-2**: Each workweek belongs to the calendar month containing its WAT Friday. Only the current director’s assigned business contributes. The preview reconciles with Feature 21’s closed week metrics and preserves those figures after a late approval or transfer.
- **AC-3**: A scheduled month with incomplete history opens a clearly labelled partial preview containing verified work and explicit missing weeks. Its CSV and PDF actions are unavailable. A complete empty month has valid zero figures and a valid empty CSV.
- **AC-4**: CSV downloads use the exact authorized month and match the complete preview’s task rows across pages. The top Raw data action identifies and downloads the latest complete month. A stale view or direct request for an incomplete month produces no partial attachment.
- **AC-5**: The PDF action opens the report preview, where Print / save PDF prints the complete report through the browser. Print output includes the complete set of authorized task rows, even when the preview uses pagination. PPT is visibly unavailable in this slice.
- **AC-6**: Each catalogue, preview, CSV, and print request independently verifies the current director and business. Availability, limits, failure and revalidation states do not disclose other businesses or incorrectly claim a file was generated.
- **AC-7**: Real database and browser verification exercises month boundaries, missing evidence, figures and output parity, changed scope, focus, and accessible operation in development and production.

## Options considered

1. Derive the catalogue from the report schedule and generate each view on demand from published weekly records. It keeps outputs consistent with the same evidence and needs no file storage. A slow query or missing week must be handled during preview and export.
2. Run a scheduled publisher and store monthly files. This can make later downloads faster and gives a fixed publication event, but requires a worker, file access control, retry state and retention decisions for personal data.

## Decision

Use option 1 on the existing application stack. Reuse [Feature 21 reporting](0021-business-director-dashboard.md), [Feature 22 frozen detail](0022-units-hierarchy.md), and the [Feature 23 CSV and view precondition contract](0023-business-director-performance-records.md). Use the browser print dialog for Save as PDF. The first build requires no report table, migration, scheduled generation job, storage, or external document provider.

## Rationale

Published weeks already hold the evidence needed to reproduce a monthly report. Deriving the catalogue keeps readiness visible as captures arrive without keeping duplicate personal records. CSV supports the data workflow and browser printing keeps the PDF path inside the approved preview.

## Feature design

### Catalogue and schedule

Use the Business Director role in the [HTML prototype](../workforce-prototype-updated.html). Match Reports, the Monthly reports card, Raw data · CSV, report tiles, pagination, and the report preview dialog. Use the existing informational banner to describe CSV, browser print and unavailable PPT. The PDF tile button opens the same preview with focus on Print / save PDF when available. Use the existing role navigation and preview components.

- A report month is strict `YYYY-MM` in years 0001 through 9999, with a representable following calendar month. Normalize month start and end using Africa/Lagos calendar dates. A monthly report includes each workweek whose Friday, Monday plus four calendar days, falls in that month. A week crossing the boundary appears once. Use its actual `WorkWeek.freezesAt` when present and the canonical calendar cutoff otherwise.
- The scheduled instant is 00:00 WAT on `TrackerSettings.monthEndDay` in the following calendar month. A month enters the catalogue when both that instant and the last applicable workweek freeze have elapsed, measured by database `asOf`. Publication may still be incomplete then. Treat a missing or invalid settings row as service unavailable. A valid report month before eligibility has no accessible preview or output.
- Catalogue coverage begins with the earliest Friday month established by the valid tracking boundary or a verified published archive under Feature 21. A first tracked month that starts partway through the month may be partial. A month before coverage, a future month, and an unpublished scheduled candidate have distinct handling: the first two are absent, while a scheduled month in coverage with missing archive evidence has a Partial entry. If neither coverage source exists, show unavailable catalogue state and no guessed month rows. Sort by month descending and page at 25. Use the shared month projection for catalogue readiness and preview. Compute selected page dates before loading their archive metadata and derive the latest complete month across the catalogue from scoped evidence. Use bounded set queries, without a separate HTTP request for each month.
- A month is `COMPLETE` when all its assigned workweeks are closed and complete under Feature 21’s publication audit, context and task proof. A month with missing, out of coverage or contradictory weeks is `PARTIAL`, including when it has zero verified task rows. `COMPLETE` may represent an empty business result. Label the catalogue row by scheduled availability or partial status. The preview’s `generatedAt` is the fresh `asOf` of that render. It is not a persisted file timestamp.

### Data model and report projection

| Existing source | Relationship | Values |
| --- | --- | --- |
| `AuthSession`, `AuthUser`, `User`, `EmploymentAssignment`, `Business` | A current authenticated director assignment identifies one active business. | Business authority and heading. |
| `TrackerSettings`, `WorkWeek`, `HistoryWeekSnapshot`, `AuditEvent` | Workweek has at most one published archive and its exact publication audit. | `monthEndDay`, WAT cutoff, coverage, assigned Fridays, and completeness. |
| `HistoryPersonSnapshot`, `HistoryTaskSnapshot`, `HistoryReviewSnapshot`, `ApprovalDecision` | Captured employee and task share the same archive and owner. A review decision belongs to the exact attempt. | Expected days, recorded attribution, task detail, close status and captured reason. The exact late decision is used only to establish the close status. |

For complete months, use the shared week close projection for expected employee weeks, submissions, eligible tasks, approved tasks, pending tasks, and both rates. Sum the weekly numerators and denominators before rounding. Apply the same captured business attribution, exclusions and late decision rule as Feature 21. The preview’s Total tasks and Approved completed cards use that projection. The work list and CSV include each visible non Cancelled task for expected employees from the selected verified weeks, including pending and awaiting approval. This is the same population as the Total tasks card. A task carried into another assigned week appears once for each recorded instance. A closed zero day employee week is excluded from rates. Label its reason as unavailable when the archive cannot distinguish leave from other exclusions.

For partial months, show the missing weeks and label figures and row totals as based on verified weeks. Compute those figures from complete verified weeks only. If there are no verified weeks, display unavailable figures and an incomplete results message. Use a 25 item page ordered by week descending, normalized recorded employee name, task start, creation instant, then task id. Complete, partial and reliable empty have distinct responses. The preview lists title, recorded employee, at close status and safe captured blocker or hold reason where present. A decline reason must come from the matching close decision. Keep late reviewer identity, late reasons, comments, and leave details out of report output.

### API and output

All routes are GET only under `/api/business-director`. Use the existing director authority transaction, no store and exact same origin read guards. The actor’s current business supplies scope. Reject caller supplied business, unit, person or organisation selectors. Validate strict month and page inputs before use.

| Path | Inputs | Output |
| --- | --- | --- |
| `/reports` | Optional `page` | Clock, business label, paged monthly catalogue, coverage state, per month readiness and output capabilities, plus the exact latest complete month and its tag when available. |
| `/reports/:month` | Optional `page` | Clock, month and WAT dates, generated time, included workweeks and availability, complete or partial metrics, paged task rows, output capabilities and `viewTag` for a complete month. |
| `/reports/:month/export.csv` | `If-Match` from the preview or catalogue | Complete UTF-8 CSV attachment for all matching preview task rows. |
| `/reports/:month/print` | `If-Match` from the complete preview | Complete report data and all print rows for the browser print layout. No paging or format parameter. |

- A complete `viewTag` uses the Feature 23 versioned digest pattern, with actor and business, report month, applicable schedule setting, ordered workweek and archive proof ids, and projection version. The catalogue and preview generate the same tag for the same evidence. A fresh CSV or print request verifies authority, rebuilds the same complete projection and compares the tag before returning data. A changed tag requires the caller to refresh. `asOf`, generated time and page stay out of the digest. Use the catalogue response’s exact latest complete month in the top Raw data button and show the month beside it. If no month is complete, disable the action. When the chosen month exceeds an output bound, show that limit and keep the requested period visible.
- CSV uses the Feature 23 serializer and caps of 10,000 rows and 10 MiB. Columns in order are `Week starting`, `Employee`, `Unit`, `Manager`, `Task`, `Activity`, `Start`, `End`, `Status at close`, `Approved at close`, `Blocker or decline reason`, `Carried from a previous week`. Source dates and activity from the exact task archive, unit and manager labels from its person snapshot, and carry from the captured flag. Use ISO dates and Yes or No for the two boolean columns. For the reason column use captured blocker or hold reason, or the exact captured decline reason. Use the same frozen status and task order as the preview. Attach `business-performance-YYYY-MM.csv`. A complete month with no rows returns the header line. Do not add credentials, employee ids, emails, comments, or private leave or late decision text to the CSV.
- The print control requests the complete data on user activation, up to 1,000 task rows and 10 MiB encoded. Render an in memory print view from that response. Print styles hide shell controls and pagination and retain the business title, month, generated timestamp, explanation, metrics and all task rows. Use the same displayed task fields and statuses as the preview, with stable order and repeating column headings across pages. Invoke `window.print()` after the authorized print view mounts, then clear the print payload when the dialog ends, the view is closed, or the actor changes. Provide feedback when the print dialog opens. The browser controls saving the file. Mark PPT as unavailable using the prototype’s information banner and disabled control, with no simulated success.
- Return 400 for invalid parameters, 401 for missing or expired session, 403 for invalid role or business authority, and a common 404 for months outside the catalogue. A scheduled partial preview returns 200. Download and print return 409 `REPORT_INCOMPLETE` for a partial month, 412 `VIEW_CHANGED` for a changed tag, 422 `EXPORT_TOO_LARGE` for an output over its bound, 428 for a missing `If-Match`, and a sanitized 503 on database failure. Validate completeness and size before returning a file or invoking print. Responses never contain data for a different business or create a stored report.

### Client and recovery behavior

Return the earliest future relevant boundary as `nextChangeAt`, including session expiry, WAT date change, and the next monthly schedule or closing boundary. Refresh on that boundary, foreground revalidation, or Retry. For archive publication before the next known boundary, allow explicit refresh through the shared state. Keep preview and catalogue state tied to the verified actor, business and month. Abort requests and discard decoded late responses on scope change. Withhold outputs during revalidation or when the retained view is stale. Show partial and empty states, output errors and scoped live announcements. Restore focus to the launching report tile or catalogue heading when the preview closes. Keep the complete print view accessible in DOM and use no browser storage for its private data.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| List reports | Scope, month, order, schedule, readiness and latest complete month | Fresh director, validated tracking or archive coverage, WAT calendar, settings and shared per month projection |
| Preview | Period, generation time, gaps, totals, task rows and page counts | Assigned Friday weeks, fresh database `asOf`, validated frozen business snapshots and exact status at close |
| Download | Exact month, ordered task rows, file name, completeness and tag | Selected month from catalogue or preview, same projection, CSV writer, versioned scope digest and limits |
| Save as PDF | Complete print content, dates and allowed output state | Freshly authorized print response, preview template and browser print lifecycle |
| Refresh or close | Availability feedback, restored control focus and invalidated private data | Verified actor and month state, response error, clock and launching control |

### Critical test scenarios

- Test WAT month boundaries with Friday in the next month, February, report day changes, and a final freeze after the configured day. Verify catalogue paging and exact latest complete month when the newest month is partial. **AC-1, AC-2, AC-3, AC-4**.
- Compare month figures with the corresponding Feature 21 weeks. Verify a transfer, delayed publication, late outcome and zero expected days. Test partial month with some verified rows, partial with none and complete empty output. **AC-2, AC-3, AC-7**.
- Compare CSV with all preview pages, test an unsafe text field, validate size limits and stale tags, and deny forged business selectors or a stale director assignment. **AC-4, AC-6**.
- Verify that a complete multi page preview produces all rows in the print view. Test Escape, cancellation, no print after scope changes, keyboard and narrow screens. Confirm the browser Save as PDF path manually in development and production. **AC-1, AC-5 through AC-7**.

## Build plan

1. Inspect the director’s Reports list and preview in the prototype. Compose the approved catalogue, dialog, output controls and availability states. **AC-1, AC-3, AC-5, AC-7**.
2. Wire the monthly schedule and scoped frozen projection to the seeded database, including readiness, partial months and latest complete selection. **AC-1, AC-2, AC-3, AC-6**.
3. Connect the complete CSV and browser print flows using the shared writer and fresh view precondition. **AC-4, AC-5, AC-6**.
4. Verify month boundaries, availability, output parity, authority, and accessibility using separate database fixtures and the running app. **AC-1 through AC-7**.

## Consequences

The catalogue reflects the reporting schedule and evidence available in the application at request time. Partial reports remain identifiable and can become complete when the missing weeks are captured. Browser Save as PDF depends on the browser’s print support.

## Follow-up

Features 28 and 35 own Executive and HR reporting scope. Native PowerPoint or a scheduled file publisher would require a separate product decision.
