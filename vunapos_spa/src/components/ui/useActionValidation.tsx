import { useId, useRef, useState } from "react";

/** Feedback for action dialogs whose constraints already live in the caller. */
export function useActionValidation(errors: Record<string, string | undefined>) {
  const [attempted, setAttempted] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const id = useId();
  const field = (key: string) => ({
    "data-validation-key": key,
    "aria-invalid": attempted && !!errors[key],
    "aria-describedby": attempted && errors[key] ? `${id}-${key}` : undefined,
  });
  const message = (key: string) => attempted && errors[key]
    ? <span id={`${id}-${key}`} role="alert" className="mt-1 block text-xs text-error">{errors[key]}</span> : null;
  const validate = () => {
    setAttempted(true);
    const first = Object.keys(errors).find(key => errors[key]);
    if (!first) return true;
    requestAnimationFrame(() => {
      const target = Array.from(container.current?.querySelectorAll<HTMLElement>("[data-validation-key]") ?? [])
        .find(node => node.dataset.validationKey === first);
      target?.scrollIntoView?.({ block: "nearest" });
      target?.focus();
    });
    return false;
  };
  return { container, field, message, validate, reset: () => setAttempted(false) };
}
