"use client";

// Code-first primitive (Dec 21, 2026, when Figma library search returned
// zero Sheet/Dialog/Toast/Tabs components), since reconciled Dec 27, 2026
// against the Figma TARGET specs built Dec 25/26 and published Dec 26
// (master xImUa9CYUjx3Cb3zTrkfnY; TARGET is not CANONICAL — canonization
// remains Billy's call). Built on @base-ui/react (already a dependency,
// same as Button) and styled only with existing design tokens
// (graphite/copper, --dur-*/--ease-* motion, 44px minimum targets).
// TARGET side is left/right only; bottom-anchored sheets use the
// separately shipped BottomSheet, which this does not duplicate.

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { DialogBackdrop, DialogPortal } from "./dialog";

/** Side sheet. For bottom-anchored mobile sheets use BottomSheet instead. */
function Sheet(props: ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="sheet" {...props} />;
}
function SheetTrigger(props: ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}
function SheetClose(props: ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="sheet-close" {...props} />;
}
const sideClasses = {
  right: "inset-y-0 right-0 h-full w-[calc(100%-2rem)] max-w-md border-l data-ending-style:translate-x-full data-starting-style:translate-x-full",
  left: "inset-y-0 left-0 h-full w-[calc(100%-2rem)] max-w-md border-r data-ending-style:-translate-x-full data-starting-style:-translate-x-full",
} as const;
function SheetContent({ className, children, side = "right", showCloseButton = true, ...props }: ComponentProps<typeof DialogPrimitive.Popup> & { side?: keyof typeof sideClasses; showCloseButton?: boolean }) {
  return (
    <DialogPortal>
      <DialogBackdrop />
      <DialogPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        className={cn("fixed z-50 flex flex-col gap-4 overflow-y-auto border-border/70 bg-card px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] text-card-foreground shadow-(--elev-4) outline-none transition-transform duration-(--dur-3) ease-(--ease-emphasized)", sideClasses[side], className)}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <DialogPrimitive.Close aria-label="Close sheet" className="absolute top-2 right-2 inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            <X className="size-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}
function SheetTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="sheet-title" className={cn("pr-10 font-heading text-base font-semibold text-foreground", className)} {...props} />;
}
function SheetDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description data-slot="sheet-description" className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetTitle, SheetDescription };
