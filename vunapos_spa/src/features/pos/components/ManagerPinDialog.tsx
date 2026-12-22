import { useId, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";

import { Button } from "../../../components/ui/Button";
import { useOverlayViewport } from "../../../components/ui/useOverlayViewport";
import {
  VunaApiError,
  vunaMethods,
  verifyManagerPin,
} from "../../../services/vunaApi";

type ManagerPinDialogProps = {
  isOpen: boolean;
  posProfile?: string;
  onCancel: () => void;
  onApproved: (token: string) => void;
  action?: "item_removal" | "order_cancel" | "kiosk_exit";
};

const COPY = {
  item_removal: { description: "Enter a manager PIN to remove items from the cart.", approve: "Approve removal" },
  order_cancel: { description: "Enter a manager PIN to cancel the whole placed order.", approve: "Approve cancellation" },
  kiosk_exit: { description: "Enter a manager PIN to leave the kiosk and sign out.", approve: "Leave kiosk" },
};

export function ManagerPinDialog({
  isOpen,
  posProfile,
  onCancel,
  onApproved,
  action = "item_removal",
}: ManagerPinDialogProps) {
  const viewportRef = useOverlayViewport(isOpen);
  const call = useFrappePostCall(vunaMethods.verifyManagerPin);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const errorId = useId();
  const pinInvalid = attempted && !/^\d{4,6}$/.test(pin);
  if (!isOpen) return null;

  const verify = async () => {
    if (submitting.current) return;
    setAttempted(true);
    if (!/^\d{4,6}$/.test(pin)) {
      pinRef.current?.focus();
      return;
    }
    if (!posProfile) return;
    submitting.current = true;
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await verifyManagerPin(call.call, {
        pos_profile: posProfile,
        pin,
        action,
      });
      setPin("");
      setAttempted(false);
      onApproved(result.token);
    } catch (reason) {
      setError(
        reason instanceof VunaApiError
          ? reason.message
          : "Manager PIN verification failed."
      );
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div
      ref={viewportRef}
      className="fixed inset-x-0 top-[var(--overlay-top,0px)] z-[85] flex h-[var(--overlay-height,100dvh)] items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-full w-full max-w-sm overflow-y-auto overscroll-contain rounded-xl border border-outline-variant bg-surface p-5 shadow-xl">
        <h2 className="text-lg font-semibold text-on-surface">
          Manager approval required
        </h2>
        <p className="mt-1 text-sm text-on-surface-variant">{COPY[action].description}</p>
        <input
          ref={pinRef}
          aria-label="Manager PIN"
          aria-invalid={pinInvalid}
          aria-describedby={pinInvalid ? errorId : undefined}
          autoFocus
          type="password"
          inputMode="numeric"
          maxLength={6}
          className="mt-5 h-12 w-full rounded-md border border-outline-variant bg-surface-container-low px-3 text-center text-xl tracking-[0.35em] text-on-surface outline-none focus:border-primary aria-invalid:border-error"
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
          onKeyDown={(event) => {
            if (event.key === "Enter") void verify();
          }}
          disabled={isSubmitting}
        />
        {pinInvalid ? <p id={errorId} className="mt-2 text-sm text-error">Enter a 4 to 6 digit manager PIN.</p> : null}
        {error ? (
          <p className="mt-3 rounded-md bg-error-container px-3 py-2 text-sm text-on-error-container">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button onClick={() => void verify()} disabled={isSubmitting || !posProfile}>
            {isSubmitting ? "Verifying…" : COPY[action].approve}
          </Button>
        </div>
      </div>
    </div>
  );
}
