/**
 * S102: parse the payment-terms rows the schedule fields render (deposit
 * first, percent/fixed/balance basis, due trigger). Returns undefined when
 * the form carried no schedule fields at all (older bundles), null when the
 * contractor cleared every row, or the terms package. The server derives
 * cent amounts and refuses a schedule that does not sum to the final price.
 * Shared by proposal authoring and org-default settings (D5).
 */
export function readPaymentTerms(formData: FormData) {
  const countRaw = String(formData.get("paymentRowCount") ?? "").trim();
  if (!countRaw) return { value: undefined };
  const count = Math.min(Math.max(Number(countRaw) || 0, 0), 12);
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const label = String(formData.get(`paymentLabel${index}`) ?? "").trim();
    const kind = String(formData.get(`paymentKind${index}`) ?? "milestone");
    const basis = String(formData.get(`paymentBasis${index}`) ?? "percent");
    const percentRaw = String(formData.get(`paymentPercent${index}`) ?? "").trim();
    const fixedRaw = String(formData.get(`paymentFixed${index}`) ?? "").trim();
    const dueTrigger = String(formData.get(`paymentTrigger${index}`) ?? "manual");
    const dueDate = String(formData.get(`paymentDueDate${index}`) ?? "").trim();
    const notes = String(formData.get(`paymentNotes${index}`) ?? "").trim();
    if (!label && !percentRaw && !fixedRaw && !notes) continue;
    if (!label) return { error: `Payment row ${index + 1} needs a label.` };
    const row: Record<string, unknown> = { kind, label, basis, dueTrigger };
    if (basis === "percent") {
      const percent = Number(percentRaw);
      if (!percentRaw || Number.isNaN(percent) || percent <= 0 || percent > 100) {
        return { error: `Payment row ${index + 1} needs a percent between 0 and 100.` };
      }
      row.percentBp = Math.round(percent * 100);
    } else if (basis === "fixed") {
      const fixed = Number(fixedRaw);
      if (!fixedRaw || Number.isNaN(fixed) || fixed <= 0) {
        return { error: `Payment row ${index + 1} needs a fixed amount above $0.` };
      }
      row.fixedCents = Math.round(fixed * 100);
    }
    if (dueTrigger === "fixed_date") {
      if (!dueDate) return { error: `Payment row ${index + 1} needs a due date.` };
      row.dueDate = dueDate;
    }
    if (notes) row.notes = notes;
    rows.push(row);
  }
  if (rows.length === 0) return { value: null };
  const paymentTermsNote = String(formData.get("paymentTermsNote") ?? "").trim();
  return { value: { rows, paymentTermsNote: paymentTermsNote || null } };
}
