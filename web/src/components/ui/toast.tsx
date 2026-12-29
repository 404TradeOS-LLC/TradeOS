"use client";

// Code-first primitive (Dec 21, 2026, when Figma library search returned
// zero Sheet/Dialog/Toast/Tabs components), since reconciled Dec 27, 2026
// against the Figma TARGET specs built Dec 25/26 and published Dec 26
// (master xImUa9CYUjx3Cb3zTrkfnY; TARGET is not CANONICAL — canonization
// remains Billy's call). Built on @base-ui/react (already a dependency,
// same as Button) and styled only with existing design tokens
// (graphite/copper, --dur-*/--ease-* motion, 44px minimum targets).
// TARGET has no Action variant yet; viewport sits at z-60 above the
// Control Dock clearance (dropping only at min-[1900px]).

import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Toast viewport + provider. Mount <ToastProvider> once near the app root,
 * then call useToastManager().add({ title, description, type }) anywhere
 * below it. Types map to existing semantic tokens only; copper is the
 * default accent, never a new color. Toasts sit above the Control Dock
 * clearance token so they never hide under it: the dock is the primary
 * navigation below 1900px (390 and 1440 alike, app-nav.tsx), so the
 * clearance only drops at min-[1900px], matching the settings toast stack.
 */
function ToastList() {
  const { toasts } = ToastPrimitive.useToastManager();
  return toasts.map((toast) => (
    <ToastPrimitive.Root
      key={toast.id}
      toast={toast}
      data-slot="toast"
      className={cn(
        "pointer-events-auto relative flex w-full items-start gap-3 rounded-xl border border-border/70 bg-card p-4 text-card-foreground shadow-(--elev-4) outline-none transition duration-(--dur-3) ease-(--ease-emphasized) data-ending-style:translate-y-2 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0",
        toast.type === "success" && "border-success/40",
        toast.type === "error" && "border-destructive/40",
        toast.type === "warning" && "border-warning/40"
      )}
    >
      <span aria-hidden="true" className={cn("mt-1 size-2 shrink-0 rounded-full bg-primary", toast.type === "success" && "bg-success", toast.type === "error" && "bg-destructive", toast.type === "warning" && "bg-warning")} />
      <div className="min-w-0 flex-1">
        <ToastPrimitive.Title data-slot="toast-title" className="text-sm font-medium text-foreground" />
        <ToastPrimitive.Description data-slot="toast-description" className="text-sm text-muted-foreground" />
      </div>
      <ToastPrimitive.Close aria-label="Dismiss notification" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        <X className="size-4" aria-hidden="true" />
      </ToastPrimitive.Close>
    </ToastPrimitive.Root>
  ));
}

function ToastProvider({ children, ...props }: ComponentProps<typeof ToastPrimitive.Provider> & { children: ReactNode }) {
  return (
    <ToastPrimitive.Provider data-slot="toast-provider" {...props}>
      {children}
      <ToastPrimitive.Portal>
        <ToastPrimitive.Viewport
          data-slot="toast-viewport"
          className="pointer-events-none fixed right-4 bottom-[var(--control-dock-clearance)] z-[60] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 outline-none min-[1900px]:bottom-4"
        >
          <ToastList />
        </ToastPrimitive.Viewport>
      </ToastPrimitive.Portal>
    </ToastPrimitive.Provider>
  );
}

const useToastManager = ToastPrimitive.useToastManager;
export { ToastProvider, useToastManager };
