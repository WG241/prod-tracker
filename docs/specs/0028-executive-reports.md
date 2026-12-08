# 0028. Executive Reports

**Date**: 2026-11-11
**Status**: Accepted

## Summary

Executives can preview a scheduled Workforce Group monthly report with group metrics and a business comparison. Complete reports support an aggregate CSV and browser Save as PDF. A partial preview identifies missing workweeks and displays verified weekly group figures.

## Context

The Executive [HTML prototype](../workforce-prototype-updated.html) provides a Monthly reports catalogue, Preview and PDF controls, a top CSV action, and a report preview dialog. Its shared sample preview lists individual tasks and people. The approved adaptation retains the catalogue and preview layout and uses released group and business figures in the body. The [Executive sign in contract](0005-sign-in-role-access/index.md) and [Dashboard release policy](0025-executive-dashboard.md) apply to previews and both outputs.

## Requirements

- **AC-1**: The existing Executive Reports page lists scheduled Workforce Group months with readiness, pagination, and preview and output controls. Monthly reports and the Feature 27 weekly records section have independent selections.
- **AC-2**: A complete preview shows group and business headcount, submission rate, and completion rate for the exact assigned workweeks. Each week belongs to the month containing its WAT Friday. Calculations use recorded attribution, weighted rates and the shared Executive release policy.
- **AC-3**: An eligible month with missing or unverified evidence opens a partial preview with its workweek availability and verified weekly group figures. Its monthly figures are unavailable and its output actions are disabled. A complete month with no employee work can still show proven zeros and produce output.
- **AC-4**: CSV matches the complete preview's group summary and all business rows in the same order, including withholding states. The top CSV action identifies the latest complete month across all catalogue pages. Stale, partial, and oversized requests produce no attachment.
- **AC-5**: PDF opens the existing preview and prepares the complete print layout through the browser. It includes all released business rows, even across preview pages. PPT is visibly unavailable.
- **AC-6**: Every request rechecks Executive group authority. Preview, CSV and print expose only the released aggregate fields. Real database and browser verification covers schedule, privacy, navigation, output parity, stale responses, denial, and accessible use.

## Options considered

1. Derive the catalogue from the existing reporting schedule and build previews and outputs on demand. This reuses the evidence and privacy policy in the app. Generation depends on the database read at request time.
2. Publish monthly files with a worker and store them for download. This provides fixed publication times and requires file lifecycle, access revalidation and regeneration when evidence changes.

## Decision

Use option 1. Reuse the [Business Director report calendar and output lifecycle](0024-business-director-reports.md), [Executive frozen reporting projection](0027-executive-performance-records.md) and Feature 25 release policy. Keep Workforce Group as the only report scope. Reuse the Feature 24 print layout and browser printing. This feature requires no schema migration, scheduled worker, stored document, or new provider.

## Rationale

Each report can be reproduced from existing archived workweeks. The same weekly release decision can govern the Dashboard, the records table, and the monthly output even when the catalogue or preview uses pagination.

## Feature design

### Catalogue and schedule

Place the prototype's Monthly reports card above Performance records. Keep its report tiles and Preview, PDF, and PPT controls. Label the top action Aggregate data · CSV and show its selected month alongside it. Use the prototype's banner to explain CSV, browser printing, and unavailable PPT. Keep report generator controls with the HR role.

- Accept a strict `YYYY-MM` month with a representable following month. Apply Feature 24's WAT calendar and catalogue eligibility. Assign a workweek to the month containing its Friday, Monday plus four calendar days. Use the stored `WorkWeek.freezesAt` when present and the canonical cutoff otherwise. A month enters the catalogue after both 00:00 WAT on `TrackerSettings.monthEndDay` in the following month and its last assigned freeze have elapsed at database `asOf`.
- Start coverage at the earliest Friday month supported by verified tracking or a valid published archive. Handle a missing or invalid settings row as a temporary service failure. If coverage is unproven, show an unavailable catalogue. A month before coverage, still before eligibility, or in the future is absent and returns the same 404 on direct requests. The first tracked month can be partial. Label availability using the configured schedule and archive readiness. Use the preview read time as `generatedAt`.
- Page catalogue entries at 25 in month descending order. Determine each visible month's completeness using bounded set reads of shared proof. Find the latest complete eligible month across the full catalogue in the same server read, independent of page. Use a shared completeness evaluator for the catalogue, preview, and output. The top CSV control targets that exact month. Disable it if there is no complete month or if that month's CSV exceeds its bound. Keep its month visible when showing a size limit.

### Data model and projection

| Existing source | Values |
| --- | --- |
| `AuthSession`, `AuthUser`, `User`, `EmploymentAssignment` | Current Executive group authority, actor binding and session expiry. |
| `TrackerSettings`, `WorkWeek`, `HistoryWeekSnapshot`, `AuditEvent` | Report day, first proven tracking month, applicable freeze, month eligibility and weekly publication proof. |
| `HistoryPersonSnapshot`, `HistoryTaskSnapshot`, `HistoryReviewSnapshot`, `ApprovalDecision` | Recorded business and unit pairs, verified membership, expected work, and task status at week close. Use matching review evidence for delayed archives under Feature 21. |

A complete month has group complete evidence for every assigned week, using Feature 27's week completeness. Withholding changes a figure's release state independently of completeness. Derive report figures from the full set of closed weeks in the month:

- Group and business headcount use distinct captured active Employee identities, including zero task and zero expected day employees with verified membership. Count a transferring employee once for the group and once for each business where recorded. Use each week's recorded business and unit pair. A business has a row when scope proof establishes it in at least one assigned week. Use its latest verified captured label from that month. A business's proven absence in a complete week contributes zero to that month's business aggregation.
- For each scope and rate, sum the internal weekly numerators and denominators and round only the resulting rate, using Feature 25 precision. Apply Feature 25's weekly release decisions at unit, business and group levels before constructing the month. If a scope has a withheld week for a figure, its corresponding monthly figure is withheld. Apply the same group withholding for affected business weeks, including businesses absent from the current preview page. A released group count uses distinct identities and cannot be derived by summing business rows. Serialize only the three released figure objects and safe labels. Keep the numerator, denominator, contributor identities, task statuses and individual evidence internal.
- A month is partial if any assigned week lacks verified closed group evidence. The partial view keeps month level figures unavailable and replaces the monthly business table with a dated list of the verified weekly group headcounts and rates, using each week's normal release states. Show the assigned Mondays and per week availability, including why any week is unavailable at the same granularity as Feature 25. When no week is verified, show the availability list and the incomplete message.
- A complete month can have no business rows or no reportable tasks. Use reliable zero where the shared projection proves it. Show the group summary followed by 25 business rows per preview page, ordered by normalized captured label then stable business id. The print view and CSV use the full order.

Use the approved report preview dialog, its heading, date line, explanation, metric cards, comparison table and output footer. Display Workforce Group, the selected month, and the fresh generation timestamp. Use the three comparison figures in the report body and the partial availability content above. Treat `Withheld`, `Unavailable`, and a released zero as different display states.

### API and output

All routes use GET under `/api/executive`. Apply same origin read guards, no store, fresh Executive authority and the bounded transaction from Feature 27. Resolve Workforce Group from the verified Executive assignment. Accept only the documented keys. All client scope selectors, including business, unit and person, are invalid. Use safe positive page integers.

| Path | Inputs | Result |
| --- | --- | --- |
| `/reports` | Optional `page` | Clock, coverage, monthly entries with readiness and capabilities, latest complete month and its matching CSV tag when available. |
| `/reports/:month` | Optional `page` | Clock, report month and dates, generated time, assigned weeks and availability, released group summary and business page or verified weekly group rows, output capabilities, and a `viewTag` when a complete report has an available output. |
| `/reports/:month/export.csv` | Exact `If-Match` from catalogue or complete preview | Aggregate UTF-8 CSV with the complete report's group and business rows. |
| `/reports/:month/print` | Exact `If-Match` from the complete preview | Released group summary and all business rows with the report metadata for browser printing. |

- Derive each output capability from completeness and that format's bounds. Cap projection and encoding work when testing bounds. Create the same quoted versioned tag for an eligible output from the catalogue and preview. Include the actor, group scope, month, effective schedule day, assigned week identities, archive and publication proof, release version, and canonical released summary and business rows with states. Exclude page, wall clock and generation timestamps. For each output, verify authority and the exact month's eligibility, rebuild the complete released projection and compare the tag in a fresh read transaction. The output request cannot switch the selected month.
- CSV uses Feature 23's serializer, formula protection, encoding and headers. Columns in order are `Month`, `Scope`, `Name`, `Employees`, `Submission rate`, and `Completion rate`. Use the selected `YYYY-MM`, a fixed `Group` or `Business` scope, Workforce Group or the captured business label, and the same numbers or state labels as the complete preview. Write the group row first, followed by all business rows. A complete month with no business rows has its group row. Attach `executive-report-YYYY-MM.csv`. Bound it to 10,000 data rows and 10 MiB including the header. Validate and serialize fully before sending the attachment.
- The PDF tile opens the same preview and focuses Print / save PDF when available. Activating Print / save PDF requests the complete released report, bounded to 1,000 business rows and 10 MiB encoded. Render the authorized response in memory using the preview's title, scope, month, print response timestamp, figures and all business rows, with repeating table headings. Hide shell controls and pagination in print. Start `window.print()` only after the print view mounts for the still current actor and month. Clear the in memory print view on print completion, dialog close or actor change. Use the existing browser print dialog for Save as PDF. Keep PPT disabled with visible explanatory copy.
- Use 400 for invalid selectors, 401 for invalid session or identity with existing cleanup, 403 for a valid identity without Executive group authority, and the common 404 for months outside the catalogue. Partial previews return 200. Outputs return 409 `REPORT_INCOMPLETE` for partial months, 412 `VIEW_CHANGED` for a mismatched tag, 422 `EXPORT_TOO_LARGE` when over a bound, 428 for a missing tag, and sanitized 503 for temporary failures. Show the reason beside the relevant control, and require refresh for a changed view.

### Client and recovery behavior

Refresh at the earliest relevant session expiry, WAT midnight, next report schedule or selected week freeze after `asOf`, on foreground revalidation, or on Retry. Delay output while revalidating. Retain data on a transient failure only for the same verified actor and month, with stale feedback. Abort requests and discard late bodies, generated attachments, and print data on actor change or when the selected month changes or closes. Clear any retained data on denial. Use the shared dialog focus and status announcements. Restore focus to the launch control or catalogue heading if the tile has gone. Keep the Feature 27 filters and page intact during report interactions.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| List months | Scope, eligibility, readiness, order and latest complete choice | Executive assignment, WAT calendar, validated schedule, group archive proof |
| Preview | Month, time, weekly availability, labels and figures | Requested month, database `asOf`, assigned Friday weeks and the shared closed projection |
| Download CSV | Exact month, order, cell values, readiness and file name | Fresh matching complete projection, format rules, digest and output bounds |
| Save as PDF | Print view and readiness | Fresh complete print projection, print styles and user activation |
| Retry or close | Scoped recovery and restored focus | Current actor and month, response state and originating tile or catalogue heading |

### Critical test scenarios

- Verify catalogue eligibility at the WAT report day and final freeze, Friday crossing into a new month, earliest partial month, and latest complete month when the newest month is partial. **AC-1 through AC-4**.
- Compare complete reports with exact Dashboard week ranges and closed Records rows. Include transfer, rename, verified zero, late decision, sparse contributor units off page, and group suppression inherited from a withheld week. Test partial with some and with no verified weeks. **AC-2, AC-3, AC-6**.
- Compare complete CSV and print output with all preview pages and prove that personal names, task evidence and raw rate inputs never enter Executive outputs. Test unsafe business labels, stale tags, partial output requests, both bounds, role denial, and session expiry. **AC-4 through AC-6**.
- Use the running app in development and production to verify keyboard and narrow viewport interaction, dialog focus restoration, browser Save as PDF, and stale response disposal. **AC-1, AC-5, AC-6**.

## Build plan

1. Compose the approved monthly catalogue and report dialog in the Executive Reports page. **AC-1, AC-3, AC-5, AC-6**.
2. Wire schedule, readiness, frozen month projection and release to seeded PostgreSQL. **AC-1 through AC-4, AC-6**.
3. Wire the aggregate CSV and browser print flow with exact month revalidation. Verify output parity, privacy, and accessibility against a separate test database and the running app. **AC-1 through AC-6**.

## Consequences

The catalogue can mark a month eligible before all of its weekly captures are ready. Complete previews and outputs depend on fresh archive reads. Browser printing provides the PDF path, and both formats carry the same suppressed figures as the preview.
