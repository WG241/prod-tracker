# Scope: Workforce weekly performance

Internal weekly performance tracker for Workforce Group. People plan and report work by week, managers approve it, leaders see participation and approved completion, and HR runs org structure, leave and relief, tracker lock or unlock, audit, and settings.

Five roles from the HTML prototype: Employee, Line Manager, Business Director, Executive, HR / Admin. First release covers all five role happy paths, in app and email alerts, and the shared journeys between them.

**Build approach:** Facade (UI first, wired to a migrated Neon database with seed mock rows so UI, API, and backend already work on live data; harden from there).
**Role order:** Journey one user group to completion before the next. Recommended default: Employee → Line Manager → Business Director → Executive → HR / Admin. If a run does not name the role, ask before building.
**Workflow:** Alpha (after `/develop`, run `/check verify` on the real app). Project default. `/architect` still applies when a feature needs a decision. Tag a feature `· Beta` or `· GA` only when it needs more rigor than Alpha.
**Build rhythm:** one feature per run; verify before calling done; on a new chat, read last commit and unstaged files plus this scope to resume. Handoff for juniors and AI IDEs: root `README.md` and `AGENTS.md` (prototype UI is the design contract; ask before inventing missing screens).

_These are recommendations to keep your build orderly, not requirements. Skip anything that does not fit: if you already know how to build a feature, use `/develop` and skip `/architect`. You decide when a feature is `done`._

**Source map:** clickable product map in `docs/workforce-prototype-updated.html`. Visual tokens in `docs/design-tokens.md` and `docs/typography-scale.md`.

## At a glance

| # | Feature | Phase | Status |
|---|---------|-------|--------|
| A | App scaffold | Existing | existing |
| B | Design token notes | Existing | existing |
| 1 | Coding standards and tooling | Foundation | done |
| 2 | Stack and architecture | Foundation | done |
| 3 | Data model | Foundation | done |
| 4 | Design system and UI foundation | Foundation | in-progress |
| 5 | Seeded local DB and API skeleton | Foundation | done |
| 6 | Sign in and role access | Foundation | in-progress |
| 7 | Accessibility baseline | Foundation | in-progress |
| 8 | Error monitoring and product analytics | Foundation | in-progress |
| 9 | Employee home and weekly board | Employee | in-progress |
| 10 | Employee task lifecycle | Employee | in-progress |
| 11 | Employee history | Employee | in-progress |
| 12 | Employee leave | Employee | in-progress |
| 13 | Shared profile | Shared | done |
| 14 | In app notifications | Shared | in-progress |
| 15 | Email alerts | Shared | in-progress |
| 16 | Line Manager dashboard | Line Manager | done |
| 17 | Line Manager my tasks | Line Manager | done |
| 18 | Team history | Line Manager | done |
| 19 | Approvals | Line Manager | done |
| 20 | Line Manager leave | Line Manager | done |
| 21 | Business Director dashboard | Business Director | done |
| 22 | Units hierarchy | Business Director | done |
| 23 | Business Director performance records | Business Director | done |
| 24 | Business Director reports | Business Director | done |
| 25 | Executive dashboard | Executive | done |
| 26 | Businesses hierarchy | Executive | done |
| 27 | Executive performance records | Executive | done |
| 28 | Executive reports | Executive | done |
| 29 | HR dashboard | HR / Admin | planned |
| 30 | Organisation admin | HR / Admin | planned |
| 31 | Employees admin | HR / Admin | planned |
| 32 | Tracker controls | HR / Admin | planned |
| 33 | Leave and relief admin | HR / Admin | planned |
| 34 | HR performance records | HR / Admin | planned |
| 35 | HR reports | HR / Admin | planned |
| 36 | Audit log | HR / Admin | planned |
| 37 | Tracker settings | HR / Admin | planned |

## Epics

| Epic | File | Status rollup |
|------|------|---------------|
| Foundations | [foundations.md](./foundations.md) | 1 to 3 and 5 done; 4 and 7 built with verification open; 6 implemented with checks open; 8 foundation built, real workflow gates open |
| Employee | [employee.md](./employee.md) | 9 through 12 built with verification open |
| Shared (all roles) | [shared.md](./shared.md) | 13 done; 14 live unread tray started; 15 architecture confirmed |
| Line Manager | [line-manager.md](./line-manager.md) | 16 to 20 done |
| Business Director | [business-director.md](./business-director.md) | 21 to 24 done; 24 native saved-file inspection deferred by engineer |
| Executive | [executive.md](./executive.md) | 25 to 28 done; 28 native saved-file inspection deferred by engineer |
| HR / Admin | [hr-admin.md](./hr-admin.md) | 29 to 37 planned |

## Deferred

Out of scope for the current build pass, kept so the plan stays honest.

- **Multi company tenancy:** single Workforce Group only for this release.
- **Billing:** none.
- **Push or SMS alerts:** in app and email only for this release.
- **Extra languages:** English only.
- **Local database CLI guards (from spec 0004):** harden the existing seed and `db:verify` hostname checks against connection query host overrides. Feature 5 uses the stricter local connection rule before invoking those tools; broader CLI guard changes are deferred.
- **Password recovery (from spec 0005):** complete reset and email delivery flow is deferred; Feature 6 keeps Forgot password visibly disabled.
- **Hosted auth proxy configuration (from spec 0005):** select and verify the hosting specific trusted proxy boundary before trusting forwarded client IP headers. Until then limits use the direct socket IP.
- **Broader accessibility test matrix (from spec 0006):** Firefox, WebKit/real Safari, mobile screen readers and other assistive technology combinations remain outside the initial Chromium automation plus Windows NVDA/Chrome or Edge baseline; extend coverage through an explicit later decision.
- **Hosted telemetry and stronger delivery (from spec 0007):** monitoring/analytics providers, operational alerts, source map upload and durable outbox delivery remain future decisions. Feature 8 starts with local files and best effort delivery.
- **Additional shared notification/email work (from specs 0014 and 0015):** a read-message archive, automatic weekly reminder scheduling and signed delivery/bounce/complaint webhooks need later decisions. Existing later role features own their event producers and authorized destinations.
- **Resend integration tooling research (from spec 0015):** optional Agent Skills/MCP discovery was deferred by the engineer; nothing is installed or connected. Provider account/domain/key setup remains a prerequisite for future controlled external verification.

## Legend

**The decision box.** Every feature carries exactly one, the sub task whose label ends with `(spec)`. Skills locate it by that `(spec)` suffix. Every other box is an execution box and `/architect` never ticks one.

**Feature lifecycle:** `planned` → `in-progress` → `done`, plus `existing` (pre workflow) and `dropped` (de scoped, kept for history).

- **Next step** = the first unticked box (always a command or a tracked milestone).
- **needs a decision** = run `/architect` first; otherwise straight to `/develop` (or `/audit` for standards and tooling).
- **Atomic build tasks live in the spec's `## Build plan`, not here.**
- **Approach tag** beside a heading overrides the project default; no tag inherits Facade.
- **Workflow tier tag** (for example `· Beta`) sets rigor above or below Alpha for that feature only.
- **Pointer line** (`spec <n> · code in <path>`): filled by `/architect` and `/develop` when those exist.
