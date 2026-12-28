/**
 * Builds the PATCH body for editing a customer from the edit form.
 *
 * Clearable fields (Dec 27 pages audit §3.3): phone, address, and billing
 * address are sent even when blank — the backend maps "" to null
 * (emptyToNull in the CRM service), so clearing the input actually removes
 * the saved value instead of silently keeping it.
 *
 * Email is the exception: the API schema validates a present email with
 * .email(), so "" is rejected there. Until that schema accepts a clear,
 * blanking a saved email returns an explicit error here rather than
 * pretending the clear worked. The form reports whether an email was
 * saved via the hidden `hadEmail` field; customers with no email can
 * still save other fields with the email input blank.
 *
 * Notes are only sent when the form actually carries a notes field. The
 * edit form does not render one yet (the scalar-notes read is being
 * repaired in a separate lane), and omitting the key preserves whatever
 * notes are stored instead of blanking them.
 */
export type CustomerUpdatePayload = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  billingAddress?: string;
  notes?: string;
};

export function buildCustomerUpdatePayload(
  formData: FormData,
): { payload: CustomerUpdatePayload } | { error: string } {
  const field = (name: string) => String(formData.get(name) ?? "").trim();

  const name = field("name");
  if (!name) return { error: "Name is required." };

  const payload: CustomerUpdatePayload = { name };

  if (formData.has("email")) {
    const email = field("email");
    if (email) {
      payload.email = email;
    } else if (field("hadEmail") === "1") {
      return {
        error:
          "Email can't be cleared yet — enter a replacement email, or keep the saved one. Other fields were not saved.",
      };
    }
  }

  for (const key of ["phone", "address", "billingAddress", "notes"] as const) {
    if (formData.has(key)) payload[key] = field(key);
  }

  return { payload };
}
