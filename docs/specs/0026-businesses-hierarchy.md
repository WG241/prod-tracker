# 0026. Executive Businesses hierarchy

**Date**: 2026-11-11
**Status**: Accepted

## Summary

The Businesses page lets an Executive move from Workforce Group to a business and then to a unit summary. The period follows the drill, including when it starts from the Dashboard. Each level uses the same aggregate figures and small group rules as the Dashboard.

## Context

The Executive prototype contains a read only business tree with director names, business headcounts, and unit headcounts. Its sample tree rows do not open detail. The approved adaptation links those rows to the existing HR business and unit detail layouts and uses their aggregate sections. The Executive role’s established aggregate authority governs these views.

Feature 25 defines group reporting, week close attribution, availability, and which figures may be released. Feature 26 adds navigation and narrow business and unit summary reads using that contract.

## Requirements

- **AC-1**: `/executive/businesses` follows the Executive prototype’s organisation tree. A director’s display name, business and unit labels, and proven headcounts come from authorised data. Executive users can open a business and its units through keyboard accessible links.
- **AC-2**: Business and unit detail reuse the approved aggregate sections of the existing detail layouts. Results reconcile with the Dashboard for the same period and show the same withheld or unavailable state. The views expose no employee records, task records or HR controls.
- **AC-3**: Dashboard handoff preserves the selected week or range. Opening Businesses from the sidebar defaults to this week. Breadcrumbs, back navigation and links retain the effective period and restore meaningful focus.
- **AC-4**: Every endpoint checks fresh Executive authority and the exact business and unit relationship. The app can show archived scopes with verified selected history, and missing or mismatched ids share the same safe error behavior.
- **AC-5**: Pagination, direct links, archived labels, missing evidence, no units, reliable zero and withheld figures remain distinct. No chart or status breakdown reveals hidden values.
- **AC-6**: Verify period handoff, rates and withholding, historical navigation, keyboard focus, and denied detail access using a separate database and the running app in development and production.

## Options considered

1. Keep the Executive tree static. This preserves the sample interaction, but gives the Executive no way to inspect an aggregate unit or understand where a business comparison comes from.
2. Link the tree to the existing business and unit detail layouts and compose their approved aggregate sections from scoped Executive responses. This fulfils the drill while keeping the prototype’s navigation. It requires dedicated response shapes so staff and task details cannot arrive through a shared component.
3. Add new Executive drill pages with a different navigation model. This could provide more room for analysis, but would introduce an unapproved design and duplicate existing components.

## Decision

Use option 2. Implement after the [Executive Dashboard and release contract](0025-executive-dashboard.md). Compose the approved layouts using existing components and dedicated read only Executive responses. Reuse the underlying reporting projection and its data model. This feature requires no schema migration, job, or new configuration.

## Rationale

The organisation tree provides the path. The detail views explain the same figures with more scope context. Keeping the selected period and the same release rules at each level makes comparisons repeatable while preserving the Executive role boundary.

## Feature design

### Approved surfaces

Use the Executive role’s Businesses page in the [HTML prototype](../workforce-prototype-updated.html). For the approved detail adaptation, inspect the HR / Admin Organisation business detail and Unit performance screens. Use their aggregate layout and existing controls as follows:

| Level | Surface and output |
| --- | --- |
| Organisation | Executive tree title and Workforce Group card. Each business row shows the business, its director label where proven, and employee headcount. Indented unit rows show unit label and headcount. Existing names become links. |
| Business | Organisation breadcrumb, business header and period, aggregate cards for people, submission, completion and full week leave, Unit performance comparison, Weekly trend, and unit tiles. |
| Unit | Organisation and business breadcrumbs, unit header and period, existing Performance period controls, and aggregate cards for completion, submission, people, tasks, approved, and blocked or declined. Keep Unit trend and Status breakdown. |

Use the prototype’s aggregate chart and table patterns. Exclude staff lists, individual manager or employee profiles, task history, reasons and review details, and edit, add, or action menus. The director label in the tree is a display label for the business leadership assignment, with no profile link. Omit the sample Unit hero manager label because the data model has no single unit leader field. Employee headcounts follow Feature 25 and the unit header uses the same count as its card.

### Navigation and period

- Use `/executive/businesses` for all three levels. A plain sidebar link opens Organisation with this week. A Dashboard comparison link supplies its normalized period and `businessId`, and supplies `unitId` for a unit link. Preserve selectors through drill and breadcrumb navigation. A unit selector requires its parent business. Keep these selectors as query parameters so the existing Executive page and role routes remain the navigation entry point.
- Organisation breadcrumb clears both scope ids and keeps the period. Business breadcrumb clears the unit and keeps the period. Browser back restores the previous scope and list page when known. A Dashboard handoff to a valid business or unit opens it directly even when its row is on another page. After authorization focus the destination heading. Back or reset returns focus to the initiating row if still present, otherwise the nearest heading. A denied or stale deep link offers the Organisation path with the same period and withholds the requested detail.
- Show the effective week or range in the existing card or header context on all levels. Keep the reused unit period control. This week selects the current WAT Monday. Last 4 weeks selects that week and the three preceding workweeks. This month selects the current WAT calendar month, and Last 3 months selects it and the two preceding calendar months. Custom range uses paired dates within Feature 25’s rules. Presets use the shared Monday through Friday overlap and availability. Changing a period refreshes that level, resets its pages, and carries the result through breadcrumbs. The same explicit period applies to directory and detail reads.

### Data model, labels and metrics

| Existing source | Relationship | Values |
| --- | --- | --- |
| `Business`, `Unit`, `EmploymentAssignment`, `User` | A Unit belongs to one Business. An active director assignment can name one business. | Current names, exact parent, current business director and valid catalogue items. |
| `WorkWeek`, `HistoryWeekSnapshot`, `HistoryPersonSnapshot`, `AuditEvent` | Published archive and audit identify the closed week. Valid recorded Employee, Line Manager and Business Director contexts identify their scopes. | Historical names, proven memberships, latest recorded director label and availability. |
| `WeeklyTracker`, `WeeklyTask`, `LeaveRecord`, `HistoryTaskSnapshot`, review and decision evidence | Tasks bind to exact owner and week. Closed outcomes use the Feature 21 proof and Feature 25 release. | Employee headcounts, rates, and releasable status totals. |

Use Feature 25’s catalogue and label rules for both open and closed selections. For the tree’s director label, use the one current active `BUSINESS_DIRECTOR` assignment in an open selected week. Otherwise use a unique active captured `BUSINESS_DIRECTOR` display label from the most recent selected verified week in which the business appears. If complete evidence proves no assignment, show Unassigned. If labels or assignments are missing or conflicting, show Unavailable. Never substitute today’s director for a historical label. A directory node can be valid with zero recorded employees.

Business cards and unit tiles use Feature 25’s distinct employee headcount and weighted submission and completion. The business On leave card uses the full week leave release family. When a closed zero day row lacks immutable leave classification, the leave figure is unavailable and independently proven figures may display. A positive one or two person leave cohort is withheld. Never show leave reasons or dates.

Unit task cards and status breakdown use the same visible expected employee task population and release family defined in Feature 25. Task count excludes Cancelled. Approved, In progress, Awaiting approval, and Blocked or declined are derived from the task’s current or at close canonical status. Blocked or declined is the combined count of those two statuses. The Unit trend uses the same six point anchor as the Dashboard for the unit. The breakdown bar scale is the largest released displayed bucket, with zero width for a proven zero. Use no numeric text, width or tooltip for a withheld or unavailable bucket. Secondary copy may show released counts from the same family only. Keep raw rate denominators, counts of contributors and carry subgroups out of the response and copy. If the selected projection has no unit or task data, use the existing card empty and availability states.

### API and authority

All endpoints are GET only under `/api/executive`. Use the exact period, transaction, Executive identity, same origin guard, no store, and release policy from Feature 25. Exact scope parameters can narrow the group read only. Apply the complete hierarchy release rule before paging so a smaller direct view cannot expose a value withheld on the Dashboard.

| Path | Selectors | Result |
| --- | --- | --- |
| `/businesses` | `week` or `from,to`, optional `page` | Clock, normalized period and availability, paged business nodes with director display labels, headcount, unit count, and the first unit page per business. |
| `/businesses/:businessId` | Same period, optional `page` | Exact business header, released business metrics and leave, trend, and a page of unit summaries used by both the comparison and tiles. |
| `/businesses/:businessId/units/:unitId` | Same period | Exact unit and parent labels, released aggregate cards, status breakdown, trend, and availability. |

Each list uses 25 items, stable order from Feature 25 and exact directory totals when proven. On Organisation, return at most 25 children per visible business and use the business link to browse more. Compute counts and release over the full scope, including off page children. Use bounded set queries instead of one request per row. Verify the requested `(businessId, unitId)` pair per included week. For the open week use `Unit.businessId` and current catalogue evidence. For a closed week use the validated recorded pair, even if the unit has a different current parent. In a mixed period include only weeks attributed to the requested pair and classify evidence availability for those weeks. The two placements can appear as distinct rows and links. A proven historical archived node can open for that period. A scope with no trustworthy matching evidence receives the common missing response. If scope is independently proven while selected reporting evidence is incomplete, return the labels and safe availability state without guessing counts.

Apply Feature 25’s authentication order. Missing, expired or revoked sessions and inactive, missing or inconsistent staff context return 401 with the existing cleanup rules. A valid authenticated identity without Executive role or scope returns 403. Return 400 for malformed selectors or ids, common 404 for absent, mismatched or outside scope ids, and sanitized 503 for a transient service failure. No endpoint returns staff ids, person lists, task ids or detail, write capabilities, or raw values behind withholding. Protected Profile remains the actor’s own route. The shared release function supplies the same output for an identical actor, period and scope whether requested through Dashboard or Businesses.

### Client and recovery behavior

Use shared semantic tables, real links and buttons, responsive wrappers and visible focus. Provide the same released values to accessible data tables as to the charts. Announce refreshed scope, period and unavailable states. Keep request state bound to actor, role, scope and period, abort outdated requests and ignore old decoded responses. Refetch at `nextChangeAt`, foreground revalidation, or Retry. On service failure label same scope retained data stale. On denial or actor change clear private data and close the old detail. Missing and withheld data never appear as zero.

### Value sourcing

| Action | Values | Source |
| --- | --- | --- |
| List the tree | Business, director, unit and headcount | Authorized current catalogue or verified historical context and distinct Employee membership |
| Open business | Header, date, rates, people and leave | Exact Business scope, normalized period and Feature 25 released projection |
| Open unit | Parent, unit title, metrics, trend and breakdown | Exact Unit and Business relation, validated reporting data, closed status and shared release |
| Change dates | Period, presets and pages | Database WAT clock, chosen date inputs, shared period parser and page state |
| Return or reset | Breadcrumb, effective period, page and focus | Normalized selectors, stable opening link and actor bound navigation history |

### Critical test scenarios

- Enter from a historical Dashboard business or unit row, navigate through both breadcrumbs, and compare direct loads, browser back, pages, and the period after a unit preset change. **AC-1, AC-3, AC-5**.
- Test archived scopes with valid evidence, a unit’s former and current parents in the same selection, empty current catalogue entries, an unassigned business director, an unavailable historical director label, a missing archive and a mismatched unit parent. **AC-1, AC-4, AC-5**.
- Compare Dashboard and hierarchy data for a withheld child, visible headcount, hidden parent, sparse status buckets and chart alternative output. Confirm off page children count in the release decision. **AC-2, AC-5**.
- Verify that unsupported roles, forged individual selectors and adjacent app detail routes expose no employee or task records. Exercise session expiry, stale requests, retry, keyboard focus and narrow layouts in both app modes. **AC-2, AC-4, AC-6**.

## Build plan

1. Inspect Executive Businesses and the approved aggregate sections of the HR detail prototypes. Compose the tree, detail layouts and breadcrumb links. **AC-1, AC-2, AC-3, AC-6**.
2. Wire exact business and unit endpoints using the group projection, shared release policy and seeded records. **AC-2, AC-4, AC-5**.
3. Verify Dashboard handoff, period controls, bounded pages, role denial, stale recovery and accessibility on the running app. **AC-1 through AC-6**.

## Consequences

Executive drill depth ends at unit summaries. Existing aggregate layout and navigation components can be reused without giving the Executive access to HR tools or underlying staff records. Historical units and names depend on evidence for the selected period.

## Follow-up

Use the same Executive release policy in later group reports once the scope and output are decided.
