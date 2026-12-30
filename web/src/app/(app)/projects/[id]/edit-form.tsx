"use client";

import { useActionState, useState } from "react";
import { updateProjectAction } from "@/app/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { Textarea } from "@/components/ui/textarea";
import type { Customer, Project } from "@/lib/api";

export function EditProjectForm({
  project,
  customers,
}: {
  project: Project & { customer: Customer | null };
  customers: Customer[];
}) {
  const [state, formAction, isPending] = useActionState(updateProjectAction, undefined);
  // The picker is controlled and only submits customerId when the selection
  // actually changes. A linked customer missing from the list (e.g.
  // soft-deleted — listCustomers excludes them) must never be silently
  // unlinked by an unrelated edit: with no change the field is omitted and
  // the server leaves the link alone. An explicit "No customer linked" pick
  // submits "" and unlinks.
  const initialCustomerId = project.customerId ?? "";
  const [customerId, setCustomerId] = useState(initialCustomerId);
  const linkedCustomerMissing =
    Boolean(project.customerId) && !customers.some((customer) => customer.id === project.customerId);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="projectId" value={project.id} />
      {customerId !== initialCustomerId && <input type="hidden" name="customerId" value={customerId} />}
      <div className="flex flex-col gap-2">
        <Label htmlFor="name">Project name</Label>
        <Input id="name" name="name" defaultValue={project.name} required />
      </div>
      <SelectField
        label="Customer"
        id="customerId"
        value={customerId}
        onChange={(event) => setCustomerId(event.target.value)}
        hint="Link the customer for this job — scheduling, field jobs, and invoices need a linked customer."
      >
        <option value="">No customer linked</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.email ? `${customer.name} — ${customer.email}` : customer.name}
          </option>
        ))}
        {linkedCustomerMissing && (
          <option value={project.customerId ?? ""} disabled>
            {project.customer ? `${project.customer.name} (unavailable)` : "Previously linked customer (unavailable)"}
          </option>
        )}
      </SelectField>
      <div className="flex flex-col gap-2">
        <Label htmlFor="jobType">Job type</Label>
        <Input id="jobType" name="jobType" defaultValue={project.jobType ?? ""} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="siteAddress">Site address</Label>
        <Input id="siteAddress" name="siteAddress" defaultValue={project.siteAddress ?? ""} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="simpleScope">Simple scope</Label>
        <Textarea id="simpleScope" name="simpleScope" rows={5} defaultValue={project.simpleScope ?? ""} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="budgetAmount">Budget ($)</Label>
          <Input id="budgetAmount" name="budgetAmount" inputMode="decimal" placeholder="12500" defaultValue={project.budgetAmount ?? ""} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="timeline">Timeline</Label>
          <Input id="timeline" name="timeline" placeholder="Spring 2026" defaultValue={project.timeline ?? ""} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="source">Lead source</Label>
          <Input id="source" name="source" placeholder="Referral" defaultValue={project.source ?? ""} />
        </div>
      </div>
      {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <Button type="submit" disabled={isPending}>
        {isPending ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}
