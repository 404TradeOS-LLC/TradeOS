"use client";

import { useActionState } from "react";
import { updateCustomerAction } from "@/app/actions/customers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Customer } from "@/lib/api";

export function EditCustomerForm({ customer }: { customer: Customer }) {
  const [state, formAction, isPending] = useActionState(updateCustomerAction, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="customerId" value={customer.id} />
      {/* Lets the action tell "clearing a saved email" (not supported by
          the API yet, explicit error) from "no email saved" (blank is fine). */}
      <input type="hidden" name="hadEmail" value={customer.email ? "1" : "0"} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="customer-edit-name">Name</Label>
        <Input id="customer-edit-name" name="name" defaultValue={customer.name} required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="customer-edit-email">Email</Label>
        <Input id="customer-edit-email" name="email" type="email" defaultValue={customer.email ?? ""} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="customer-edit-phone">Phone</Label>
        <Input id="customer-edit-phone" name="phone" defaultValue={customer.phone ?? ""} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="customer-edit-address">Address</Label>
        <Input id="customer-edit-address" name="address" defaultValue={customer.address ?? ""} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="customer-edit-billingAddress">Billing address</Label>
        <Input id="customer-edit-billingAddress" name="billingAddress" defaultValue={customer.billingAddress ?? ""} />
      </div>
      <p className="text-xs text-muted-foreground">
        Clearing phone, address, or billing address removes the saved value. Saving returns you to this customer.
      </p>
      {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <Button type="submit" disabled={isPending}>
        {isPending ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}
