# Restore merge train — Dec 27, 2026 draft queue sequencing

Status: sequencing packet only. Every PR below is draft + `status:do-not-merge`
while Vercel serving is paused (to Jan 23, 2027). Nothing here merges,
deploys, or enables anything. Order is derived from live base branches and
file overlap on 2026-12-27 (audit finding 22); re-verify exact heads, CI, and
threads at restore before each merge. Land a stack **or** its constituents,
never both.

Guardrail for the whole train: `web/src/components/shared/app-nav-contract.test.ts`
asserts nav/audited-surface hrefs resolve to real page routes, one href never
carries two labels, proxy matcher entries resolve, Costbook evidence deep
links survive, and the supplier-evidence stale badge is present once #1678
lands. Run it after every rebase in groups 1–3 below; a red run means the
rebase dropped a nav entry, a label rename, or the stale badge.

## Collision groups (why order matters)

- **app-nav ×3** — #1672 renames Dispatch→Schedule, #1686 merges
  CRM/Customers nav, #1682 adds the Invoices entry. All edit
  `web/src/components/shared/app-nav.tsx`; merge sequentially, rebasing each
  onto the previous, never in parallel.
- **Settings ×4** — #1674 (seven sections) → #1675 (stacked; ABC from
  Settings) → #1687 and #1690 both touch `settings-console.tsx` /
  `settings-control-center-contract.test.ts` and must rebase onto merged
  #1675. #1690 is stacked on #1620, #1687 on #1631.
- **Project workspace ×3** — #1671 (9 tabs) → #1683 (stacked on #1671);
  #1691 edits `projects/[id]/page.tsx` and rebases after #1671.
- **Proxy ×2 (+nav)** — #1681 removes `/portal/:path*`, #1682 adds
  `/invoices/:path*` in `web/src/proxy.ts`. Disjoint lines, still sequential.
- **#1668 → #1673 404** — #1668 links Settings to
  `/dashboard/knowledge-coverage`; #1673 deletes that page. Land #1673
  first, then rebase #1668 **dropping/retargeting the knowledge-coverage
  link** (the `/costbook/codes/permits` link survives). Landing #1668 first
  ships a 404 the moment #1673 merges. The nav contract test fails CI on
  exactly this combination (negative-proofed Dec 27).
- **#1675 behind #1674** — #1675's base is #1674's branch; #1677 and #1689
  are both stacked on #1675 (siblings). Merge #1674 → #1675, then rebase
  whichever of #1677/#1689 goes second onto the first.
- **#1689 stale-badge risk** — #1689 stacks on #1675, not on #1684, and
  rewrites `costbook/supplier-evidence/page.tsx`. #1678 → #1684 (stacked)
  must land **before** #1689, and #1689 must rebase onto the result so the
  D1/D2 stale badge survives; the nav contract test enforces badge presence
  once #1678 is in.

## Sequence

Independent/backend first (no shared web surfaces), then collision groups:

1. #1679 (delete unmounted legacy routers), #1685 (CORS pin), #1692
   (Athena chat rate limit, dark), #1691 after #1671 (see group 5).
2. Stacks on older bases, in base order: #1680 (on #1652), #1688 (on #1676),
   #1693 (on #1669, itself on #1645), #1687 (on #1631, but rebase Settings
   files after #1675), #1690 (on #1620, same Settings caveat).
3. Nav trio, sequential with rebase + nav contract between each:
   #1672 → #1686 → #1682 (adds route + proxy entry last). #1681 (proxy
   `/portal` removal) adjacent to #1682, either side.
4. Today/orphans: #1673 → #1668 rebased without the knowledge-coverage link.
5. Workspace: #1671 → #1683 → #1691 rebased.
6. Settings/Costbook spine: #1674 → #1675 → #1678 → #1684 → #1689 rebased
   onto #1684 (verify stale badge + evidence deep links) → #1677 rebased.
   Then #1687/#1690 Settings rebases if not already landed in step 2.
7. Leads/messaging/portal trains last, per the standing restore order;
   migrations batched for Billy's production click, same-day.

## Evidence redirects

No redirect fix is needed in this lane: #1689 keeps
`/costbook/research-review`, `/costbook/supplier-evidence`,
`/costbook/price-history`, and `/costbook/references` reachable by deep
link, and there is no `redirects()` config in `web/next.config.ts`. The nav
contract test pins those four pages so a future deletion must add a real
redirect mechanism deliberately instead of silently 404ing.
