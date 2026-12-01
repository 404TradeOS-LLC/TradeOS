<!-- coderabbit-ai-generated:v1 -->

# PR #1217 merge validation summary

[PR #1217](https://github.com/404TradeOS-LLC/TradeOS/pull/1217) merged as `0543b676fe4955075b55585ae0974b3b68c65081`.

## Changes and affected domains

Shared Control Dock height and clearance tokens now set app shell padding and the offsets for sticky actions, field job actions, Athena's composer and job sheet, and bottom sheet content. The Athena page composer also clears the dock at wide widths. This affects shared navigation and the presentation of estimate, change order, proposal, invoice, field job and Athena screens. The merged diff changes no routes, permissions, API contracts or data behavior.

## Validation evidence

The PR author reports that on `feb23cd3`, web tests passed 1,203/1,203, web lint and build passed, and root `npm run docs:check` and `npm run pr:test` passed. The 390×844 Playwright regression passed standalone and in the full component suite; the author reports that it reproduced the overlap before the fix. The geometry contract tests cover the shared tokens and consumers.

The full Playwright component suite reported 72/73 passing: `cinematic-entry.spec.ts` timed out after reload, then passed in isolation. The author attributed the timeout to shared VM load; a clean full-suite rerun is not supplied. After [CodeQL flagged](https://github.com/404TradeOS-LLC/TradeOS/pull/1217#discussion_r4758991325) construction of the harness entry, the merged test added a class-name allowlist. The merge commit reports the focused Playwright spec passing locally after that guard; a final-head CodeQL result is not supplied. [CodeRabbit's later review](https://github.com/404TradeOS-LLC/TradeOS/pull/1217#issuecomment-7321042461) was rate limited, and Copilot review was unavailable due to quota.

## Checks and limitations

The author reported no environment-blocked local checks. `npm run docs:test` was not run separately; the root `pr:test` command does not include the docs checker test file. The supplied evidence does not establish that the broader checks were rerun after the test guard or provide final-head hosted CI results.

Real-phone staging acceptance after promotion remains due for the estimate, change order, proposal and invoice screens, including mid-scroll and bottom-of-page checks. The headless measurement used a zero safe-area inset. Proposal PDF horizontal overflow is tracked separately as beta finding #14. Deployment and staging acceptance are not established by the supplied evidence.
