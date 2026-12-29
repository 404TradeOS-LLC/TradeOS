"use client";

import type { ReactNode } from "react";

// Submit button for destructive / duplicating server-action forms that
// asks first. The form itself (and its server action + permission gates)
// stays server-owned; this only confirms intent before the submit, the
// same pattern ProjectDocumentDelete already uses for document deletes.
export function ConfirmSubmitButton({
  confirmMessage,
  className,
  children,
}: {
  confirmMessage: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      className={className}
      onClick={(event) => {
        if (!window.confirm(confirmMessage)) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </button>
  );
}
