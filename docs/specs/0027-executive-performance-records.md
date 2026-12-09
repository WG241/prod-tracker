# 0027. Executive Performance Records

**Date**: 2026-11-11
**Status**: Accepted

## Summary

Executives can review frozen business performance one workweek at a time, filter by business and dates, and export the matching aggregate rows. Performance records is a section of the existing Executive Reports page.

## Context

The Executive prototype has Dashboard, Businesses, and Reports in its navigation. Its Performance records handler denies access to individual records. The [sign in contract](0005-sign-in-role-access/index.md) gives Executives access to organisation and business aggregates. The approved addition reuses the [Executive Dashboard](0025-executive-dashboard.md) business comparison table and the existing week and date controls inside Reports. It resolves the original scope's records and export requirement within the Executive access rules.

## Requirements

- **AC-1**: Executive Reports includes a Performance records section with week and date controls, an All businesses filter, a paged comparison table, and Export CSV. It opens on the latest week whose freeze has elapsed. If its archive is missing, the selected week remains visible with an availability message.
- **AC-2**: Each row represents a business recorded in one closed workweek and shows the captured business label, employee headcount, submission rate, and completion rate. Values reconcile with the Executive Dashboard and Businesses for that week. Transfers and later approval decisions preserve the frozen figures.
- **AC-3**: The table and export apply the Executive release policy, including the effect of withheld units on their business. Verified rows remain visible for incomplete selections. A complete selection can contain withheld figures or no matching rows.
- **AC-4**: CSV contains every matching row in table order across all pages for the exact complete selection. It represents withheld figures explicitly and supports a complete zero match export. Stale, incomplete, or oversized requests receive feedback and produce no attachment.
- **AC-5**: Every read and export verifies Executive group authority and returns only the released aggregate fields. The section supports keyboard operation, status announcements, and recovery from stale or failed requests. Verify these behaviors with seeded database records and the running app.

## Options considered

1. Add a comparison section to Reports. It keeps weekly records near monthly reports and uses the existing navigation. The page needs clear headings and independent controls for the two datasets.
2. Put records in Businesses. It puts the filter near the organisation tree and requires another mode alongside the current performance drill.
3. Defer records. This keeps the prototype unchanged and leaves the weekly table and CSV out of this release.

## Decision

Use option 1. Deliver the weekly section at `/executive/reports` in Feature 27 so it is usable before [Feature 28](0028-executive-reports.md). Feature 28 adds the Monthly reports catalogue above it. Reuse the existing Executive read projection and the [Feature 23 CSV writer and view precondition](0023-business-director-performance-records.md). The section requires no migration, stored export, or background job.

## Rationale

A closed business week is the same comparison shown on the Dashboard. Sharing that projection gives the table and CSV the same values and prevents a second release path for small groups.

## Feature design

### Section and selection

Open Executive Reports in the [HTML prototype](../workforce-prototype-updated.html) and reuse the approved Business comparison table from Executive Dashboard. Use a Performance records heading, the existing week selector and date range control, a Business select field, and Export CSV beside the heading. The columns are Week starting, Business, Employees, Submission rate, and Completion rate. Rows are plain aggregate results. Existing Dashboard and Businesses navigation handles drill down. Keep the Executive sidebar as Dashboard, Businesses, and Reports.

- Accept an optional exact `week` ISO Monday or paired inclusive ISO `from,to` up to 366 days. Use the workweek overlap and WAT rules in [Feature 21](0021-business-director-dashboard.md). An omitted period resolves to the latest canonical or stored freeze at or before database `asOf`. Use the same latest frozen week resolver as Feature 23. Previous and Next move the effective week and stop Next at the latest frozen week. An explicit open or future week keeps its selected dates and shows its own availability message.
- Accept an optional `businessId` using the same id validation as Feature 26. Options come from the union of verified recorded businesses in the selected closed weeks, before filtering or paging. Use the most recent verified label for that business within the selection in the control, and use each week's own recorded label in its rows. Sort the choices by normalized label and id. A syntactically valid id absent from these options matches zero rows, including on a direct request. Give it the same generic unavailable selection label without looking up its name in the current directory. Keep an explicit selection until the user clears or replaces it. Reset the page after a filter or period change.
- Keep verified business week rows and per week availability when the selection is incomplete. The period is `COMPLETE` only when it intersects at least one workweek and every selected workweek is closed and complete for group reporting. Check completeness across the selection before applying the business filter. An open week, future week, out of coverage week, or a gap in proof makes the selection `INCOMPLETE`. A weekend only range returns `EMPTY_PERIOD`. Use distinct messages for incomplete, empty period, and a complete selection with zero matches.

### Data and release

| Existing source | Values |
| --- | --- |
| `AuthSession`, `AuthUser`, `User`, `EmploymentAssignment` | Current Executive authority and session boundary, using the Feature 25 transaction. |
| `WorkWeek`, `TrackerSettings`, `HistoryWeekSnapshot`, `AuditEvent` | WAT freeze and coverage, closed week identity, archive and matching publication proof. |
| `HistoryPersonSnapshot`, `HistoryTaskSnapshot`, `HistoryReviewSnapshot`, `ApprovalDecision` | Recorded business and unit pairs, labels, active Employee membership, expected days, visible task presence, and corrected week close status under Features 21 and 25. |

Use the full Feature 25 release pass for each selected complete closed week before filtering by business. That pass checks all recorded units, including any outside other screens' pages. A business row exists when frozen scope proof establishes the business for that week, including a proven business with zero employees. Use the same headcount and weighted rate formulas and precision as the Dashboard's single week business row. Return the three figures as the shared `{ value, state }` objects. Only a released value is numeric. Withheld figures remain distinct from missing archive evidence and stay withheld in CSV. The projection can read immutable decisions to establish close status under Feature 21. It emits neither decision content nor internal contributor inputs.

Order rows by week descending, normalized recorded business label ascending, then stable business id ascending. Page at 25. Return the filtered verified row count for pagination and label it when coverage is incomplete. Reuse one frozen business week projection for the list and export. Keep its scope proof and release result available to the monthly report service, which aggregates the corresponding weekly numerators and denominators internally.

### API, security, and CSV

Use GET under `/api/executive`, with the same origin guards, `Cache-Control: no-store`, and fresh Executive authority from Feature 25 inside a bounded Repeatable Read transaction. Require group scope. Use 401 and the existing session cleanup for invalid identity or session context, and 403 for a valid identity without Executive group authority. Accept only documented keys, strict dates and ids, and safe positive page integers.

| Path | Inputs | Result |
| --- | --- | --- |
| `/performance-records` | Optional period, `businessId`, `page` | `asOf`, `nextChangeAt`, effective period, latest frozen Monday, week availability, selection state, business choices, verified row count, paged released rows, and CSV capability with a `viewTag` when the complete selection is within the export bounds. |
| `/performance-records/export.csv` | Explicit effective period, optional `businessId`, exact `If-Match` | Complete UTF-8 attachment with all matching released rows. |

Use a quoted versioned digest over the Executive actor, effective scope and selectors, fixed ordering, ordered archive and audit proof, and canonical ordered released rows with state. Keep page, current wall clock and response timestamps out of the digest. Evaluate size from bounded rows and encoding. Recheck authority, completeness and the tag inside a fresh export transaction. A tag grants no authority. Return 400 for invalid selectors, 409 `EXPORT_UNAVAILABLE` for an incomplete or empty period, 412 `VIEW_CHANGED` for a mismatch, 422 `EXPORT_TOO_LARGE` when a bound is exceeded, 428 for a missing `If-Match`, and a sanitized 503 for a temporary read failure. An incomplete table returns 200. An explicit complete zero match selection returns a header only attachment.

CSV columns use the table order and names. Week starting is the ISO Monday. Use the captured business label, integer employee headcount, and the same rounded percentage text as the table for each rate. Use the same fixed state labels for null figures, including `Withheld` and `Unavailable`. The list uses the same business ids as Feature 26 for filter values and stable row keys. The CSV omits ids. Both formats omit raw rate inputs, personal information and individual task evidence. Use the Feature 23 formula protection, encoding, attachment headers, and 10,000 row and 10 MiB bounds. Validate and encode before sending bytes. Use `executive-performance-records-YYYY-MM-DD.csv` for a week or `executive-performance-records-YYYY-MM-DD-to-YYYY-MM-DD.csv` for a range. The filename uses the selected dates.

### Recovery and accessibility

Use the earliest relevant session expiry, WAT midnight or selected freeze after `asOf` as `nextChangeAt`. Revalidate on that boundary, during session revalidation, and on Retry. Delayed archive publication becomes visible on refresh. Bind table and CSV requests to the verified actor and effective selection. Abort pending requests and discard late decoded data after a change, including changes during download. During revalidation disable export. A transient failure may retain the same verified selection with a stale label. Clear its data on denial or identity change. Use the shared table, field labels, empty state, focus, and announcement patterns. Monthly catalogue state stays independent once Feature 28 is present.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| Open or change dates | Period, freeze, availability | Database `asOf`, WAT calendar, stored or canonical cutoffs, and archive proof |
| Select a business | Scoped options and match | Distinct recorded businesses from verified selected workweeks |
| Read or page the table | Recorded label, headcount, rates, states and order | Exact business week projection and complete unit release pass |
| Export | Exact dates, rows, attachment name and readiness | Same normalized selection, fresh authority, archive proof, released rows, and shared CSV writer |
| Refresh or retry | Safe feedback and data retention | Response state and current verified actor and selector |

### Critical test scenarios

- Verify the Reports entry, latest frozen week with no archive, weekend only and mixed ranges, filter changes and stable page order. Use a renamed and transferred business membership across weeks. **AC-1, AC-2**.
- Compare Dashboard, Businesses, records and CSV for a withheld unit under a business, one or two contributors, zero employees, verified rows in a partial selection, and a late decision. Confirm raw fields are absent in network payloads and file contents. **AC-2 through AC-4**.
- Check filtered multipage parity, complete zero matches, unsafe labels, both bounds, stale tag and a denied or expired actor. Test keyboard operation, retry and a selection change during the response. **AC-1, AC-4, AC-5**.

## Build plan

1. Compose the Records section in the Executive Reports shell using the approved comparison table and controls. **AC-1, AC-5**.
2. Wire the closed business week read, filters, paging, and release policy against seeded PostgreSQL. **AC-1 through AC-3, AC-5**.
3. Wire CSV, output checks, and request recovery. Verify against a separate test database and the running app in development and production. **AC-1 through AC-5**.

## Consequences

Records and the later catalogue share one navigation entry with separate controls. The export can omit a numeric figure even for a complete week when the privacy threshold applies. Closing or archiving a week changes availability through the existing publication process.
