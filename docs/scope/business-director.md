# Epic: Business Director

Third user group. Reads unit performance inside one business; does not replace manager approvals.

## Business Director

### 21. Business Director dashboard · done
Business level dashboard for participation and approved completion across units in the director's business.
**Done when:** Business Director sees metrics for Workforce Resourcing (or their assigned business) from DB aggregates for the selected week.
**Pointer:** spec [0021](../specs/0021-business-director-dashboard.md); `src/features/business-director/`, `server/business-director/`, and `tests/business-director/`.
- [x] Design it (spec): `/architect business director dashboard`
- [x] Build it: `/develop business director dashboard`
  - [x] Compose the approved Dashboard cards, charts, controls, and accessible states. AC-1, AC-7.
  - [x] Implement business authority, current and frozen reporting, and unit and trend figures. AC-2, AC-3, AC-4.
  - [x] Wire the live approval backlog, blockers, and Units handoff. AC-5, AC-6.
- [x] Verify it: `/check verify business director dashboard`
  - Verified on 8 December 2026: 13 database tests, development and production browser checks, read only Neon proof, actual NVDA and native 200%/400% zoom in both modes, and the live Units handoff.

### 22. Units hierarchy · done
Units page with drill into teams and the work behind the numbers for the director's business.
**Done when:** director can open units, drill to underlying tasks or people summaries, and reset breadcrumb without leaving their business scope.
**Pointer:** spec [0022](../specs/0022-units-hierarchy.md); `src/features/business-director/UnitsPage.tsx`, `server/business-director/units.ts`, `server/business-director/unit-task.ts`, and `tests/business-director/units*.test.ts`.
- [x] Design it (spec): `/architect units hierarchy`
- [x] Build it: `/develop units hierarchy`
  - [x] Compose the accordion, period controls, roster and history dialog. AC-1, AC-5, AC-7.
  - [x] Wire the shared reporting projection, unit roster, Dashboard handoff, and availability states. AC-2, AC-5, AC-6.
  - [x] Wire exact unit history, filters, task detail, late decisions, and focus recovery. AC-3, AC-4, AC-6, AC-7.
- [x] Verify it: `/check verify units hierarchy`

### 23. Business Director performance records · done
Performance records listing and export for the business scope.
**Done when:** director can filter and export records limited to their business; export matches on screen filters.
**Pointer:** spec [0023](../specs/0023-business-director-performance-records.md); `src/features/business-director/PerformanceRecordsPage.tsx`, `server/business-director/records.ts`, `server/business-director/record-detail.ts`, `server/exports/csv.ts`, and `tests/business-director/records*.test.ts`.
- [x] Design it (spec): `/architect business director performance records`
- [x] Build it: `/develop business director performance records`
  - [x] Compose the approved records table, date and status controls, and frozen detail drawer. AC-1, AC-3, AC-6.
  - [x] Wire scoped employee week summaries, exact frozen task evidence, and availability. AC-1, AC-2, AC-3, AC-5.
  - [x] Wire complete filtered CSV, view preconditions, and spreadsheet safety. AC-4, AC-5.
- [x] Verify it: `/check verify business director performance records`

### 24. Business Director reports · done
Report preview and download (formats from the prototype) for organisation slice types allowed to this role.
**Done when:** director can generate a preview from DB data for an allowed scope and period and download at least one format successfully.
**Pointer:** spec [0024](../specs/0024-business-director-reports.md); `src/features/business-director/ReportsPage.tsx`, `server/business-director/reports.ts`, `server/business-director/report-catalogue.ts`, and `tests/business-director/reports*.test.ts`.
- [x] Design it (spec): `/architect business director reports`
- [x] Build it: `/develop business director reports`
  - [x] Compose the monthly catalogue, preview, and accessible output controls. AC-1, AC-3, AC-5, AC-7.
  - [x] Wire the WAT schedule, monthly frozen reporting and completeness. AC-1, AC-2, AC-3, AC-6.
  - [x] Wire exact month CSV and browser print, with fresh scope and output bounds. AC-4, AC-5, AC-6.
- [x] Verify it: `/check verify business director reports`
  - Accepted by the engineer on 8 December 2026 with native PDF saved-file inspection deferred. Automated output checks passed; the engineer confirmed the print flow works. A native saved file was not inspected.
