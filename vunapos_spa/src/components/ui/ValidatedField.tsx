import { cloneElement, useId, useState, type ReactElement, type ChangeEvent, type InvalidEvent, type HTMLAttributes } from "react";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Props = HTMLAttributes<Control> & { value?: unknown; required?: boolean; disabled?: boolean; onChange?: (event: ChangeEvent<Control>) => void };

/** Presents the control's existing HTML constraints; does not invent validation rules. */
export function ValidatedField({ children }: { children: ReactElement<Props> }) {
  const id = useId();
  const [message, setMessage] = useState("");
  const [invalidValue, setInvalidValue] = useState<unknown>();
  const error = !children.props.disabled && invalidValue === children.props.value ? message : "";
  return <span className="block min-w-0">
    {cloneElement(children, {
      "aria-invalid": error ? true : undefined,
      "aria-describedby": [children.props["aria-describedby"], error ? id : ""].filter(Boolean).join(" ") || undefined,
      className: `${children.props.className || ""} ${error ? "!border-error focus:!border-error focus:!outline-error" : ""}`,
      onInvalid: (event: InvalidEvent<Control>) => {
        children.props.onInvalid?.(event);
        setInvalidValue(event.currentTarget.value);
        setMessage(event.currentTarget.validity.valueMissing ? "This field is required." : event.currentTarget.validationMessage);
        // Reveal collapsed native sections before the browser focuses the invalid input.
        let parent = event.currentTarget.parentElement;
        while (parent) {
          if (parent instanceof HTMLDetailsElement) parent.open = true;
          parent = parent.parentElement;
        }
      },
      onChange: (event: ChangeEvent<Control>) => {
        if (message) {
          setInvalidValue(event.currentTarget.value);
          setMessage(event.currentTarget.validity.valid ? "" : event.currentTarget.validity.valueMissing ? "This field is required." : event.currentTarget.validationMessage);
        }
        children.props.onChange?.(event);
      },
    })}
    {error && <span id={id} role="alert" className="mt-1 block text-xs text-error">{error}</span>}
  </span>;
}
