import {
  customerDuplicateSearchTerms,
  findCustomerDuplicateMatches,
  isCustomerMatchLookupIncomplete,
  requiresSeparateCustomerConfirmation,
  type CustomerDuplicateInput,
} from "../../lib/customer-duplicate-matches.ts";
import type { Customer } from "../../lib/api";

export type CreateCustomerResult = {
  error?: string;
  customerInput?: CustomerDuplicateInput;
  customerMatches?: ReturnType<typeof findCustomerDuplicateMatches>;
  customerMatchLookupFailed?: boolean;
  // Shared form-action state: recordInvoicePaymentAction sets this when a
  // payment attempt's outcome could not be confirmed (see
  // invoice-payment-reconciliation.ts) so the form can tell an unconfirmed
  // outcome apart from a confirmed failure.
  unconfirmed?: boolean;
  // Shared form-action state: createSiteVisitAction sets this when the visit
  // saved but its photo upload failed, so the retry PATCHes the same visit
  // instead of creating a duplicate.
  savedSiteVisitId?: string;
} | undefined;

type CustomerCreateInput = CustomerDuplicateInput & {
  address: string;
  billingAddress: string;
  notes: string;
};

export type CreateCustomerDependencies = {
  getSessionToken: () => Promise<string | null>;
  listCustomers: (token: string, options: { query: string; limit: number }) => Promise<Customer[]>;
  createCustomer: (token: string, input: CustomerCreateInput) => Promise<Customer>;
  onCreated: (customer: Customer) => void;
  onError: (error: unknown) => string;
};

const CUSTOMER_MATCH_PAGE_LIMIT = 250;

export async function runCreateCustomerWorkflow(
  formData: FormData,
  dependencies: CreateCustomerDependencies,
): Promise<CreateCustomerResult> {
  const token = await dependencies.getSessionToken();
  const customerInput = {
    name: String(formData.get("name") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
    phone: String(formData.get("phone") ?? "").trim(),
  };
  const address = String(formData.get("address") ?? "").trim();
  const billingAddress = String(formData.get("billingAddress") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const intent = String(formData.get("intent") ?? "create");

  if (!customerInput.name) return { error: "Name is required.", customerInput };
  if (!token) return { error: "Sign in again before searching or creating a customer.", customerInput };

  const searchTerms = customerDuplicateSearchTerms(customerInput);
  const searchResults = await Promise.allSettled(
    searchTerms.map((query) => dependencies.listCustomers(token, { query, limit: CUSTOMER_MATCH_PAGE_LIMIT }))
  );
  const candidates = searchResults.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  const customerMatches = findCustomerDuplicateMatches(candidates, customerInput);
  const customerMatchLookupFailed = isCustomerMatchLookupIncomplete(searchResults, CUSTOMER_MATCH_PAGE_LIMIT);

  if (intent === "check") return { customerInput, customerMatches, customerMatchLookupFailed };
  if (customerMatchLookupFailed) {
    return {
      error: "Customer search is incomplete. Retry the search before creating this customer.",
      customerInput,
      customerMatches,
      customerMatchLookupFailed: true,
    };
  }
  if (intent !== "create-separate" && requiresSeparateCustomerConfirmation(customerMatches.length, false)) {
    return { customerInput, customerMatches, customerMatchLookupFailed };
  }

  let createdCustomer: Customer;
  try {
    createdCustomer = await dependencies.createCustomer(token, { ...customerInput, address, billingAddress, notes });
  } catch (error) {
    return { error: dependencies.onError(error), customerInput };
  }

  dependencies.onCreated(createdCustomer);
  return undefined;
}
