import { cn } from "@/lib/utils"

/**
 * Loading placeholder primitive (Figma Skeleton `1474:40552`, canonical
 * approved 2026-12-26). Token-only pulse block; composed skeletons
 * (document-detail, customer-portal) and route loading.tsx files build
 * their shapes from this instead of hand-rolling animate-pulse divs.
 * Decorative: the surrounding composed skeleton owns role="status" and
 * the sr-only label, so this renders aria-hidden by default.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted", className)}
      {...props}
    />
  )
}

export { Skeleton }
