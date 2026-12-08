# Business Director reporting

Root and server context apply. The governing contracts are Dashboard [spec 0021](../../docs/specs/0021-business-director-dashboard.md), Units [spec 0022](../../docs/specs/0022-units-hierarchy.md), and Records [spec 0023](../../docs/specs/0023-business-director-performance-records.md). The prototype remains the visual source of truth.

`scope.ts` resolves fresh session, canonical identity, current director assignment and active business inside the same Repeatable Read transaction as the projection. Never accept business authority from request selectors or use the broader person policy for these endpoints.

`reporting.ts` and `frozen.ts` provide the shared reporting projection for Dashboard and Units. Keep employees without trackers in current participation denominators. Closed figures require the exact archive, roster timestamp, unique publication audit and matching archive counts. Pair employee and workweek scope before fetching tasks. Recorded context supplies historical labels. Dated assignments detect missing or contradictory evidence without granting historical labels.

`frozenTask` validates archived attempts against exact source requests and decisions. A proven decision after freeze leaves the close status Awaiting approval. Unexplained source edits, deletion, later attempts or incomplete publication evidence withhold the aggregate. Historical zero expected days exclude participation but cannot establish a full week of leave.

`attention.ts` keeps the selected period's live pending requests separate from close metrics. Group by permanent reviewer and recorded or current employee unit, without moving the group for relief cover. Repeated blockers require the exact same owner and series in the preceding verified workweek. Deduplicate qualifying carry chains across a range.

GET must create no weeks, trackers, captures, decisions or audit events. Queries reject unknown or duplicate selectors, use bounded periods, deterministic pages of 25 and a server clock for refresh boundaries. No manager decision or comment capability belongs on this surface.

The browser uses `src/features/business-director/DirectorDashboardPage.tsx`, `UnitsPage.tsx`, and their contracts. `AuthApp` retains selection and drill state for the verified actor and business, and unmounts private reads during session revalidation. Both charts share their displayed values with table alternatives. The Dashboard Units link contains only the unit and normalized period. An independently authorized unit outside the catalogue page is shown once above that page.

`units.ts` requires an exact authorized employee and unit at `anchorWeek` before reading any history range. `unit-task.ts` requires the exact task, owner, unit and week. Published weeks may retain independently valid people and tasks when another record is damaged, while dependent aggregates stay unavailable. Comments use database counts and pages; frozen comments precede the week close. A late decision exposes only its outcome and time, separately from the frozen record.

Units Month follows the anchor Monday's calendar month. History ranges keep their originating period and exact row week. Closing task or date dialogs rebinds focus by action identity because the shared announcement scope recreates modal content. Period changes close drills and reset roster pages; stale responses never grant scope.

Run `npm run test:director:dashboard` and `npm run test:director:browser` against an explicit separate `TEST_DATABASE_URL`. Browser checks launch development and production servers, so build first. They support the existing `MANAGER_BROWSER_EXECUTABLE` override. Automated accessibility checks do not replace manual NVDA and browser zoom evidence.

Units coverage uses `npm run test:director:units` and `npm run test:director:units:browser` with the same database and browser rules. Run database and browser suites sequentially because historical fixture setup locks shared tables.

`records-query.ts` resolves the latest WAT freeze before archive availability, using stored cutoffs or the calendar fallback. `records-projection.ts` supplies the table and complete CSV from the same frozen Employee week rows and close status rules. Records passes `frozenOnly` to reporting so an open selection does not load mutable current rosters or tasks. Search uses captured Employee names. Status matches any close task while summary counts retain all work. Historical zero days show Excluded, and On leave filtering returns 422 because immutable leave classification is unavailable.

`record-detail.ts` authorizes an exact person and frozen week independently, pages captured tasks, and separates late outcomes from captured sign off. `records.ts` exports all matching summary rows in table order. Its quoted view digest includes actor, business, effective selection, normalized filters, sort and archive/publication ids, excluding page and clock. A changed view returns 412, incomplete or empty periods 409, missing If-Match 428. The tag grants no authority.

`server/exports/csv.ts` is the shared CSV writer. It quotes every cell, doubles quotes, uses UTF8 with a BOM and CRLF, and prefixes risky spreadsheet text with `Text: `. It counts encoded bytes and data rows before any attachment headers are sent, with limits of 10,000 rows and 10 MiB. Filenames contain validated dates only.

The Records page retains filters and exact drawer targets in the actor bound AuthApp workspace. `useRecordsExport` aborts pending responses and revokes temporary URLs when the actor, selector or fresh table changes. A 412 requires an explicit table refresh. Run `npm run test:director:records` and `npm run test:director:records:browser` for its CSV, database and both app mode browser checks.

Reports follows [spec 0024](../../docs/specs/0024-business-director-reports.md). `report-calendar.ts` assigns each workweek to the month of its WAT Friday. `report-catalogue.ts` requires validated tracking or published archive coverage, the configured reporting instant in the following month, and the last applicable week freeze. It selects catalogue pages before loading their archive payloads and finds the latest complete month using bounded archive date sets and scoped proof checks.

`report-projection.ts` includes only whole FROZEN weeks in partial report figures and tasks. Exclude cancelled tasks and zero expected day Employee weeks from the task list. Use weighted shared metrics, captured labels and carry flags, and exact captured reasons. Late decisions never become monthly close approvals or expose late reasons. Reports uses a month and schedule digest independent of page and generated time.

`reports.ts` rechecks the director, business, month, completeness and If-Match before CSV or print. CSV uses the shared 10,000 row and 10 MiB limits; print allows 1,000 tasks and 10 MiB encoded. Complete empty reports are valid. Partial output returns REPORT_INCOMPLETE, with no attachment. The browser loads a fresh complete print payload into memory, hides the shell, and clears it after print, close or actor change. PowerPoint stays disabled. Explicit refresh can detect newly published archives before the next clock boundary.

Run `npm run test:director:reports` and `npm run test:director:reports:browser` sequentially with the existing test database and Chrome rules. Automated print lifecycle checks do not prove that the native browser Save as PDF dialog saved a file; verify that separately in development and production.

_Drafted by /sync from the introducing change, worth a quick human pass._
