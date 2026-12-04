<!-- coderabbit-ai-generated:v1 -->

# PR #1232 merge validation summary

[PR #1232](https://github.com/404TradeOS-LLC/TradeOS/pull/1232) merged as `4c6e9e59ddcae5737d45aa76ac9e4393f9615b9f`.

## Changes and affected domains

Proposal send and resend now return 409 before mutation when the project's linked customer or their nonblank email is missing. The staff proposal page disables those actions without a recipient, links to project editing, and shows and confirms the recipient before sending. It also rejects a proposal paired with a different project. This affects the proposal API and lifecycle, project/customer linkage, staff UI, and delivery history. Send records an issued proposal and delivery event; it does not itself transmit email. The guard applies at send or resend time, so a customer can be unlinked afterward. No schema, RLS, or permission changes were included.

## Validation evidence

The PR author reports that the three new service regression cases failed without the guard and passed with it; the proposal service suite passed 43/43 on `594f0491`. The author reports docs check and test (44 passed), app lint and build, web tests (1,211 passed), web lint and build, and `pr:test` (581 passed). On the later head `ba0a3a6e`, after the project/proposal guard was added, the [author reports](https://github.com/404TradeOS-LLC/TradeOS/pull/1232#discussion_r4762783981) web tests 1,222/1,222, lint, and build passing. The frontend tests check source text rather than rendered behavior.

The app suite was run in chunks on `1313943b`: 397 suites, 4,178 tests passed and one failed. The author reports the same bootstrap auth failure (expected 201, got 401) on clean `origin/main` at `98effd05`. Single-run attempts were killed by memory pressure or runtime restarts. [CodeRabbit](https://github.com/404TradeOS-LLC/TradeOS/pull/1232#issuecomment-7328619065) reported no new actionable comments on `ba0a3a6e`; its earlier findings led to the project match guard and clarification that a customer can be unlinked later. Automatic approval was withheld because the security architecture assessment was unavailable.

## Checks and limitations

The author reported app integration tests blocked locally by unavailable Docker. The supplied evidence does not establish final-head hosted CI results or reruns of the broader app and documentation checks after the later review fixes. No local live-browser render was reported. Staging acceptance after promotion remains due: verify the disabled action and edit link without a customer, recipient confirmation with a customer, and recipient recording in delivery history. Deployment and staging acceptance are not established by the supplied evidence.
