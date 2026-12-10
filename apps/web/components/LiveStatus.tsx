import type { ReactNode } from 'react';

/**
 * A polite live region for a status message (#1945). The region is in the page from the start,
 * since one inserted along with its text is often not read (#1838), but it holds no element
 * while there's nothing to say: an empty `role="status"` or paragraph is noise a screen reader
 * can land on. `className` styles the message, so an empty region takes no space.
 */
export default function LiveStatus({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return (
    <div aria-live="polite" aria-atomic="true">
      {children ? <p className={className}>{children}</p> : null}
    </div>
  );
}
