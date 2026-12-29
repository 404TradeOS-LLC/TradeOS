# Copperline Credit Note — spec decided Dec 27, 2026; dark renderer built, model gated

**Status (Dec 27, 2026): Billy approved all 7 recommendations** —
invoice-linked; positive "Credit" with ledger-supplied balances;
tax mirrors the original invoice; fixed reasons + note;
credit-on-account only (refunds separate); CN numbering with
void-and-reissue; dedicated model LATER. The dark, synthetic-only
renderer `renderCreditNotePdf` is built in
`app/modules/documents/pdf-copperline-money.ts` (branch
`copperline-creditnote-dec27`, stacked on `copperline-money-dec26`).
**No model, migration, route, send path, or ledger effect exists** —
each remains separately gated. The Dec 26 gate history below is kept
for the record.
Billy's Dec 26 22:32 EST approval covered git + npm in
`~/workspace/tradeos-copperline-money-dec26` for Lane 1 Copperline money
documents, local-only/unpushed. It did **not** approve Credit Note
accounting. Payment Receipt + Account Statement were built as pure
dark renderers in that lane; Credit Note was staged as this spec only,
because even a "pure renderer" would have to invent accounting
semantics (below). No sends, no ledger writes, no model, no route.

## Why a renderer alone still invents accounting decisions

A credit note is not a receipt with a minus sign. Rendering one
requires deciding, at minimum:

1. **What a credit applies to** — a specific invoice, a project
   balance, or a customer account balance; partial vs full application.
2. **Sign and balance effect** — whether the document states a balance
   before/after, and whose ledger computes it.
3. **Tax treatment** — whether credited amounts reverse tax, and how
   that prints.
4. **Reason taxonomy** — overpayment, scope reduction, damage/goodwill,
   billing error; each may carry different customer wording.
5. **Refund vs credit-on-account** — money back vs future-work credit
   are different instruments with different gates.
6. **Numbering/voiding** — credit-note numbering series, void/reissue
   rules, and audit trail (who issued, when, against what).
7. **Data model** — no credit/adjustment model exists today
   (`credit note`: 0 files, audit Dec 26). Schema + RLS + migration
   rehearsal would be its own gated lane.

Any of these chosen by an agent would be an invented accounting
decision touching customer money presentation — a hard gate.

## Spec ready to build once Billy words it

Once Billy decides items 1–6 above (Forge recommendation can be
drafted on request), the build mirrors the Receipt/Statement lane:

- Pure renderer `renderCreditNotePdf` in
  `app/modules/documents/pdf-copperline-money.ts`, dark/local first,
  no route/send until separately approved.
- Print-friendly white, copper `#C98460` rules, no black fills/band.
- Logo bytes/storage-reference only (#870), company-name fallback,
  never a fetched URL.
- Cent-exact money via integer-cents parsing; no invented
  amounts/dates; D2 label verbatim where applicable.
- Remove-entirely filtering for any scope items.
- Synthetic fixtures + tests + PDF captures before any wiring.
- Figma frames 397:142–144 stay `[TARGET — design direction, not
  as-built]`, annotated NOT built / gate owed; not canonized,
  shipped, enabled, or published.

## Gate

**Decided Dec 27, 2026:** Billy approved all 7 recommendations
(packet `~/workspace/prep-dec27/copperline-decisions-packet.md` §4).
Dark renderer lane done in this branch. **Still gated:** dedicated
model + migration rehearsal (item 7, its own lane, Billy's production
click), route/send wiring, and accountant confirmation of the tax
treatment before first real use. Merge order: after the print-header
fix and the Receipt/Statement lane (#1645).
