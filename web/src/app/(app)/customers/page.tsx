import { redirect } from "next/navigation";

// Dec 27 pages audit §8: Customers and CRM were two nav entries for one
// job. The directory now lives on the CRM landing (/crm#customers), so
// this route only forwards old links/bookmarks there. Customer detail
// (/customers/[id]) and create (/customers/new) are unchanged.
export default function CustomersPage() {
  redirect("/crm#customers");
}
