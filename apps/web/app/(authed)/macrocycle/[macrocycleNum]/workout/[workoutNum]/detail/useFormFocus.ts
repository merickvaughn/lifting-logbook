import { useEffect, useRef } from 'react';

/**
 * Keeps keyboard focus on a form that a button opens in its own place (#2472). The button and the
 * form replace each other, and the submit button is disabled while the write runs, and each of
 * those drops focus to the page's body. So opening the form moves focus to the form, which also
 * scrolls it into view on a phone, closing it moves focus to the button that opens it, and a failed
 * write moves it back to the submit button.
 */
export function useFormFocus(open: boolean, error: string | null) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) formRef.current?.focus();
    else if (wasOpen.current) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (error) submitRef.current?.focus();
  }, [error]);

  return { triggerRef, formRef, submitRef };
}
