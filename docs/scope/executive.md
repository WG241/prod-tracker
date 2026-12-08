# Epic: Executive

Fourth user group. Executive views report aggregate performance across Workforce Group.

## Executive

### 25. Executive dashboard · done
Group level dashboard comparing businesses on submission and approved completion.
**Done when:** Executive sees cross business metrics from the DB for the selected week with clear empty states.
**Pointer:** spec [0025](../specs/0025-executive-dashboard.md); `src/features/executive/ExecutiveDashboardPage.tsx`, `server/executive/dashboard.ts`, `server/executive/reporting.ts`, `server/executive/release.ts`, and `tests/executive/`.
- [x] Design it (spec): `/architect executive dashboard`
- [x] Build it: `/develop executive dashboard`
  - [x] Compose the approved cards, charts, period controls, and accessible states. AC-1, AC-5, AC-6.
  - [x] Wire current and frozen reporting, group and scope headcounts, and Executive access. AC-2, AC-3, AC-6.
  - [x] Apply the shared suppression rules and preserve the selected period in Businesses links. AC-4, AC-5.
- [x] Verify it: `/check verify executive dashboard`

### 26. Businesses hierarchy · done
Businesses page with drill into a business and then units, matching the prototype hierarchy exploration.
**Done when:** Executive can drill Organisation → business → unit summaries without seeing HR admin edit controls.
**Pointer:** spec [0026](../specs/0026-businesses-hierarchy.md); `src/features/executive/BusinessesPage.tsx`, `server/executive/businesses.ts`, `server/executive/projection.ts`, and `tests/executive/businesses*.test.ts`.
- [x] Design it (spec): `/architect businesses hierarchy`
- [x] Build it: `/develop businesses hierarchy`
  - [x] Compose the Executive tree, approved aggregate details, and period-preserving navigation. AC-1, AC-2, AC-3.
  - [x] Wire scoped reads, recorded business and unit relationships, and shared suppression. AC-2, AC-4, AC-5.
- [x] Verify it: `/check verify businesses hierarchy`

### 27. Executive performance records · done
Frozen business performance by workweek in the Executive Reports page.
**Done when:** An Executive can filter the aggregate records by date and business and export all matching rows for a complete selection.
**Pointer:** spec [0027](../specs/0027-executive-performance-records.md); `src/features/executive/ExecutiveReportsPage.tsx`, `server/executive/records.ts`, `server/executive/records-projection.ts`, and `tests/executive/records*.test.ts`.
- [x] Design it (spec): `/architect executive performance records`
- [x] Build it: `/develop executive performance records`
  - [x] Compose the Reports section with the comparison table, filters, and accessible states. AC-1, AC-5.
  - [x] Wire the frozen business week read, paging, and Executive release rules. AC-1, AC-2, AC-3, AC-5.
  - [x] Wire complete filtered CSV and stale request recovery. AC-3, AC-4, AC-5.
- [x] Verify it: `/check verify executive performance records`

### 28. Executive reports · done
Monthly Workforce Group reports with group metrics and an aggregate business breakdown.
**Done when:** An Executive can preview a scheduled month from frozen database records and download a complete report as aggregate CSV or save it as PDF through the browser.
**Pointer:** spec [0028](../specs/0028-executive-reports.md); `src/features/executive/ExecutiveReportCatalogue.tsx`, `src/features/executive/ExecutiveReportPreview.tsx`, `server/executive/reports.ts`, `server/executive/report-projection.ts`, and `tests/executive/reports*.test.ts`.
- [x] Design it (spec): `/architect executive reports`
- [x] Build it: `/develop executive reports`
  - [x] Compose the monthly catalogue, report dialog, and availability controls. AC-1, AC-3, AC-5, AC-6.
  - [x] Wire the WAT schedule, frozen month projection, and shared privacy rules. AC-1, AC-2, AC-3, AC-6.
  - [x] Wire the exact month CSV and browser print flows. AC-4, AC-5, AC-6.
- [x] Verify it: `/check verify executive reports`
  - Accepted by the engineer on 8 December 2026 with native PDF saved-file inspection deferred. Automated output checks passed; the engineer confirmed the print flow works. A native saved file was not inspected.
