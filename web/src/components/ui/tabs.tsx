"use client";

// Code-first primitive (Dec 21, 2026, when Figma library search returned
// zero Sheet/Dialog/Toast/Tabs components), since reconciled Dec 27, 2026
// against the Figma TARGET specs built Dec 25/26 and published Dec 26
// (master xImUa9CYUjx3Cb3zTrkfnY; TARGET is not CANONICAL — canonization
// remains Billy's call). Built on @base-ui/react (already a dependency,
// same as Button) and styled only with existing design tokens
// (graphite/copper, --dur-*/--ease-* motion, 44px minimum targets).
// TARGET State=Disabled is muted at 50% opacity and removed from the
// tab order (Base UI disabled semantics + disabled:opacity-50).

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

function Tabs({ className, ...props }: ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-3", className)} {...props} />;
}
function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List data-slot="tabs-list" className={cn("relative inline-flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-muted p-1", className)} {...props} />;
}
function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Tab>) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn("inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-active:border-primary data-active:bg-card data-active:text-foreground data-active:shadow-(--elev-1)", className)}
      {...props}
    />
  );
}
function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Panel>) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn("outline-none focus-visible:ring-3 focus-visible:ring-ring/50", className)} {...props} />;
}
export { Tabs, TabsList, TabsTrigger, TabsContent };
