# UI Guide

Design system and UI conventions for the `web/` Next.js front end. This doc covers what
exists today; update it whenever a new reusable component or pattern is added.

## Foundations

- **Styling**: Tailwind CSS v4 (`web/src/app/globals.css`) + `shadcn/ui` (Base UI under the
  hood, not Radix — e.g. `Button` has no `asChild`; use `buttonVariants()` on a `<Link>`
  instead of composing).
- **Design tokens**: all colors are CSS variables driven by `oklch()`, themed via `.dark` on
  `<html>`. Never hardcode a color — use the token classes (`bg-card`, `text-muted-foreground`,
  `border-border`, `bg-destructive/10 text-destructive`, etc.) so light/dark both work.
- **Current shell theme**: Blueprint light and Carbon dark use neutral/charcoal
  surfaces and copper as the sole brand accent. Semantic blue is for information,
  amber for warnings, green for success, and red for destructive states. The
  light focus ring uses the darker copper-family `#5c3814` for visible contrast.
- **Radius scale**: `--radius` (0.5rem) drives `--radius-sm` through `--radius-4xl` in
  `@theme inline`. Cards use `rounded-xl`; small chips/badges use `rounded-4xl` (pill).
- **`cn()`** (`web/src/lib/utils.ts`, `clsx` + `tailwind-merge`) is the standard way to merge
  conditional class names — use it in every component that accepts a `className` prop.

## Component library

### `components/entry/` — approved login presentation

Entry Canonical UI Map (scope: `/login` only):

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
| --- | --- | --- | --- | --- |
| Form | Shared Input/Label/Button; LoginEntry composition | Existing loginAction and auth routes | Route-local copper presentation, no auth-policy variants | entry-state tests, login boundary tests, cinematic-entry browser specimens |
| Scrollbar | Browser document scrolling | Route-local entry.module.css responsive layout | Stable narrow-screen overflow; no nested form scroll | Browser specimens at 390/768/1024/1440px |

`LoginEntry` is the client presentation for the server `/login` route. It uses
shared `Input`, `Label`, `Button` and the unchanged `loginAction`; pending blocks
duplicate submission, invalid fields focus the first error, and a returned server
error is announced while retaining entered values. Recovery/signup remain real
Next links. Success routing remains in the server action.

`CinematicIntro` owns a single-focusable-control modal, Skip/Escape, bounded
first/return timing, reduced-motion bypass and cleanup. Renderer code is loaded
only while the intro is active, with the official vector fallback visible until
WebGL succeeds. Storage is optional and stores only visit/greeting preferences.
`entry.module.css` is the sole owner of the route's approved dark/copper material
tokens and self-hosted entry fonts; it must not alter global app themes.
See `.stitch/DESIGN.md` for the founder-approved brand exception. Behavioral
component tests use synthetic transport and do not certify real authentication.


### `components/ui/` — shadcn primitives
`button`, `card` (`Card`/`CardHeader`/`CardTitle`/`CardDescription`/`CardAction`/
`CardContent`/`CardFooter`), `badge`, `input`, `label`, `textarea`, `checkbox`, `select` /
`select-field`, `empty-state`, and `feedback-state`.

- **`EmptyState`** (`components/ui/empty-state.tsx`) is only for genuine absence: a real
  collection loaded successfully and contains no records yet. It remains the standard
  "nothing here yet" block with title, description, optional icon, and optional forward action.
  Do **not** use it for filtered-no-match, permission, not-found, network/load failure, partial
  data, mutation failure, or unknown/trust states.
- **`FilteredEmptyState`** (`components/ui/feedback-state.tsx`) is for a healthy collection
  where the active search/filter set produced no rows. Copy should say "No matches" and the
  forward action should clear/refine filters rather than onboarding the user as if the catalog
  were genuinely empty.
- **`FeedbackState`** (`components/ui/feedback-state.tsx`) covers non-empty recovery and
  boundary panels: error, partial/degraded, restricted, not-found, mutation-failure, and
  unknown/verify. Error and mutation-failure states announce urgently; calm boundary states
  use polite status semantics. Copy should answer what happened, whether work/data is safe,
  and what the contractor should do next.
- `TRADEOS_STATE_TAXONOMY` encodes the canonical eight product state types:
  `loading | empty | filtered-empty | partial | restricted | not-found | mutation-failure | unknown`.
  Loading remains layout-specific so route skeletons preserve final geometry instead of
  collapsing into a generic spinner.

### `components/shared/` — cross-page composition helpers

- **`ListRowLink`** (`list-row-link.tsx`) — the standard row for any "list of links to a
  detail page" (customers, projects, estimates, recent documents, …). Renders a
  `title` + optional `subtitle`, an optional `trailing` slot (status badge, price, …), with
  the shared border/hover/focus treatment. Title and subtitle `truncate` and the row uses
  `min-w-0` so long names never push trailing content off the edge of the card on narrow
  viewports — the previous hand-rolled versions of this row (in four different files) did not
  guard against that. Prefer this over writing a new `<Link className="flex items-center
  justify-between rounded-lg border …">` by hand.
- **`LineItemRow`** (`line-item-row.tsx`) — a priced row (`description` + optional `meta` +
  `amount` + optional trailing `action`). Same truncation guarantee as `ListRowLink`, so a long
  line-item description can't shove the price off-screen. Currently used on the invoice detail
  page; the Estimate Builder's line-item list has its own richer inline row (metric tiles,
  assembly/cost-item picker, sticky pricing rail) that doesn't fit this simpler shape — don't
  force `LineItemRow` in there.
- **`StatusBadge`** (`status-badge.tsx`) — wraps `Badge` with `capitalize` and turns
  `snake_case` statuses into readable text (`in_progress` → `In progress`). Use this instead of
  a raw `Badge` whenever you're rendering a backend status enum.
- **`AttentionItem`** (`components/dashboard/attention-item.tsx`) — responsive Needs You row
  with explicit severity text, source/assignee metadata, and an action callback. Map persisted
  Today priority `urgent` → Urgent, `high` → Needs action, and `medium` → Review; do not infer
  alerts from unavailable source data or replace its source-workspace action with a new mutation.
- **`AppNav`** (`app-nav.tsx`) — shared navigation with desktop sections, the
  mobile Control Dock (Today, Schedule, Create, Work, More — slot 2 renamed from Dispatch Dec 27, #1672; route stays `/dispatch`), and the command-palette
  trigger. This is the only nav owner — don't add a second one.
- **`DashboardPanel`** (`components/dashboard/dashboard-panel.tsx`) — the standard shell for
  owner-dashboard sections that need the same card/header/body rhythm. Prefer it over
  hand-assembling a new `CardHeader`/`CardContent` pair for dashboard surfaces.
- `MetricCard` / `SummaryMetricCard` — two intentionally distinct metric-tile styles (compact
  numeric stat vs. a labeled text summary). Don't merge them without checking both call sites;
  they read differently in context (`ProjectMetricsCard` vs. the proposal preview summary).
- `InfoPanel`, `SummaryList`, `Timeline` — smaller layout helpers for label/value groupings and
  status timelines.

### `components/projects/`, `components/proposals/`, `components/intake/`
Feature-specific composition built from the primitives above (e.g. `ProjectHeader`,
`ProjectSidebar`, `ProjectStatusTimeline`, the AI intake panels). These stay page-specific
because they encode business copy/logic, not because the visual pattern is unique — if you
find yourself duplicating markup across two of these, promote it to `components/shared/`
instead of copy-pasting a third time.

## Patterns

- **State selection**: use `EmptyState` only for genuine absence; `FilteredEmptyState` for no-match search/filter results; `FeedbackState` for recovery, restricted, not-found, partial, mutation-failure, or unknown/trust boundaries. Never turn a failed/forbidden request into “no data.”
- **List-of-links rows**: always `ListRowLink`.
- **Priced rows**: always `LineItemRow`.
- **Status text**: always `StatusBadge`, not a raw `Badge` with the enum value passed straight
  through.
- **Page headers**: `<div className="flex flex-wrap items-center justify-between gap-3">` for
  a title + primary action, so the action wraps under the title instead of forcing horizontal
  scroll on narrow screens (see `customers/page.tsx`, `projects/page.tsx`).
- **Owner dashboard sections**: keep the scan order consistent: decision queue first, then
  today's schedule / briefing, then KPI scan, then task board and activity, with quieter
  operational summaries below. Avoid burying the actionable work beneath a wall of metrics.
- **Data access**: Prefer Server Components for read-only page data and use
  `web/src/lib/api.ts` for server requests. Interactive client surfaces use
  `web/src/lib/clientApi.ts` through `/api/proxy/[...path]` and existing
  same-origin document routes for binary assets. The Estimate Builder is one
  existing interactive example; other interactive surfaces also exist.

## Responsiveness & accessibility

- Every interactive row/link should be reachable via `focus-visible` (see `ListRowLink`'s
  `focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`) — don't rely on
  `:hover` alone.
- Any row that pairs a variable-length text field with a fixed-width trailing element (price,
  badge) needs `min-w-0` + `truncate` on the text side and `shrink-0` on the trailing side, or
  it will overflow the card at narrow widths. `ListRowLink`/`LineItemRow` already do this —
  reuse them rather than re-deriving it.
- Avoid literal `<table>` layouts for tabular data in this app; the existing pattern is a
  `flex`/`grid` "card row" list, which reflows naturally instead of needing a dedicated
  `overflow-x-auto` scroll container. If a genuinely wide grid is unavoidable, wrap it in
  `overflow-x-auto` rather than letting it push the page width.
- Test new pages at common breakpoints (~390px mobile, ~768px tablet, desktop) before calling a
  UI change done — a build/lint pass does not catch layout overflow.

- `PageHeader` breadcrumb and back links use visible focus rings; `ProjectWorkspaceTabs` names its navigation, marks the active link with `aria-current="page"`, and provides keyboard focus indicators. Reuse these existing owners rather than creating another navigation abstraction.

## Known UI debt (not addressed in this pass)

- `MetricCard` and `SummaryMetricCard` are near-duplicates; worth a deliberate design decision
  (not just deduplication) about whether the app needs two metric-tile styles.
- The Estimate Builder's `PricingPanel` uses raw `<input type="radio">` instead of a shared
  radio/segmented-control component — there's no `RadioGroup` in `components/ui/` yet.
- Shared and route-level loading skeletons exist. New loading states should
  keep an accessible status announcement and match the final layout geometry.

## Job revision propagation — 2026-11-13

Field transition forms retain the loaded Job revision and dispatcher schedule,
reschedule and dispatch actions send the revision from the displayed list row.
Job list summaries now include `updatedAt`. Missing or malformed revisions fail
closed with refresh guidance; stale backend responses remain visible as errors.
This connects the optional Job optimistic-concurrency API to normal UI actions;
no lifecycle, role, tenant or migration semantics are changed.
