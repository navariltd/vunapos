import { useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useFrappePostCall } from "frappe-react-sdk";

import { Button } from "../../../components/ui/Button";
import { SearchSelect } from "../../../components/ui/SearchSelect";
import {
  ShiftFrame,
  ShiftProfileField,
  ShiftDialog,
  ShiftMoneyInput,
  ShiftBalanceCard,
  ShiftBalanceList,
} from "./ShiftFrame";
import type { ModeOfPaymentDTO, POSProfileOptionDTO } from "../types";

type PaymentMethod = ModeOfPaymentDTO & { type: string };

function classifyPaymentMode(modeOfPayment: string): PaymentMethod["type"] {
  const name = modeOfPayment.toLowerCase();
  if (name.includes("cash")) {
    return "Cash";
  }
  if (name.includes("bank")) {
    return "Bank";
  }
  return "General";
}

type PosOpeningEntryDialogProps = {
  currency?: string;
  cashier?: string;
  posProfile: string;
  profileReady?: boolean;
  profiles: POSProfileOptionDTO[];
  onPosProfileChange?: (profile: string) => Promise<void>;
  profileSwitching?: boolean;
  modesOfPayment: ModeOfPaymentDTO[];
  onSuccess?: () => void;
};

export function PosOpeningEntryDialog(props: PosOpeningEntryDialogProps) {
  const create = useFrappePostCall(
    "vunapos.api.pos_entry.create_opening_entry",
  );
  return <OpeningShiftForm {...props} createEntry={create.call} />;
}

export function OpeningShiftForm({
  createEntry,
  embedded = false,
  cashier,
  currency,
  posProfile,
  profileReady = true,
  profiles,
  onPosProfileChange,
  profileSwitching = false,
  modesOfPayment,
  onSuccess,
}: PosOpeningEntryDialogProps & {
  createEntry: (args: {
    pos_profile: string;
    opening_balance: { mode_of_payment: string; opening_amount: number }[];
  }) => Promise<unknown>;
  embedded?: boolean;
}) {
  const [step, setStep] = useState<"form" | "creating" | "success">("form");
  const [error, setError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const invalidAmount = (mode: string) => {
    const value = Number(openingAmounts[mode] || 0);
    return !Number.isFinite(value) || value < 0;
  };
  const [openingAmounts, setOpeningAmounts] = useState<Record<string, string>>(
    {},
  );

  const paymentMethods = useMemo<PaymentMethod[]>(
    () =>
      modesOfPayment.map((mode) => ({
        ...mode,
        type: mode.type || classifyPaymentMode(mode.mode_of_payment),
      })),
    [modesOfPayment],
  );

  async function handleProfileChange(profile: string) {
    setAttempted(false);
    setOpeningAmounts({});
    setError("");
    try {
      await onPosProfileChange?.(profile);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load the selected POS Profile",
      );
    }
  }

  async function handleCreate() {
    if (step !== "form" || profileSwitching) return;
    setAttempted(true);
    if (paymentMethods.some(method => invalidAmount(method.mode_of_payment))) {
      requestAnimationFrame(() => {
        const first = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        first?.scrollIntoView?.({block:"center"});
        first?.focus();
      });
      return;
    }
    if (!profileReady) {
      setError(
        "The selected POS Profile could not be loaded. Select it again or choose another profile.",
      );
      return;
    }
    if (!paymentMethods.length) {
      setError("No payment modes are configured for this POS Profile.");
      return;
    }
    setError("");
    setStep("creating");
    try {
      const openingBalance = paymentMethods.map((method) => ({
        mode_of_payment: method.mode_of_payment,
        opening_amount: Number(openingAmounts[method.mode_of_payment] || 0),
      }));
      if (
        openingBalance.some(
          (row) =>
            !Number.isFinite(row.opening_amount) || row.opening_amount < 0,
        )
      )
        throw new Error("Enter a valid opening balance for each payment mode.");
      await createEntry({
        pos_profile: posProfile,
        opening_balance: openingBalance,
      });
      setStep("success");
      if (onSuccess) window.setTimeout(onSuccess, 1000);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to create POS opening entry",
      );
      setStep("form");
    }
  }

  return (
    <ShiftDialog label="Open your shift" embedded={embedded}>
      <ShiftFrame
        title="Open your shift"
        description="Confirm your opening balances to start selling."
        hideMobileDescription
        cashier={cashier}
        stickyFooter
        compact
        footer={
          step === "form" && (
            <Button
              className="shift-action w-full"
              disabled={
                !paymentMethods.length || !profileReady || profileSwitching
              }
              onClick={handleCreate}
            >
              Start shift
            </Button>
          )
        }
      >
        {step === "form" ? (
          <div ref={fields} className="space-y-5">
            {profiles.length > 1 ? (
              <ShiftProfileField controlId="opening-pos-profile" value={posProfile}>
                <SearchSelect
                  id="opening-pos-profile"
                  popover
                  placeholder="Select a POS profile"
                  searchLabel="Search POS profiles"
                  listLabel="Assigned POS profiles"
                  emptyLabel="No matching profiles"
                  options={profiles.map((profile) => ({
                    value: profile.name,
                    description: profile.is_default ? "Default" : undefined,
                  }))}
                  value={posProfile}
                  disabled={profileSwitching}
                  onSelect={(name) => {
                    if (name !== posProfile || !profileReady)
                      void handleProfileChange(name);
                  }}
                />
              </ShiftProfileField>
            ) : (
              <ShiftProfileField value={posProfile} />
            )}
            <section>
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
                <h2 className="font-semibold">Opening balances</h2>
                {profileSwitching && (
                  <span
                    role="status"
                    className="text-xs text-on-surface-variant"
                  >
                    Loading profile…
                  </span>
                )}
              </div>
              <ShiftBalanceList>
                {paymentMethods.length ? (
                  paymentMethods.map((method) => (
                    <ShiftBalanceCard
                      key={method.mode_of_payment}
                      name={method.mode_of_payment}
                      type={method.type}
                    >
                      <ShiftMoneyInput
                        fill
                        currency={currency}
                        aria-label={method.mode_of_payment + " opening balance"}
                        aria-invalid={attempted && invalidAmount(method.mode_of_payment) || undefined}
                        aria-describedby={attempted && invalidAmount(method.mode_of_payment) ? `opening-${encodeURIComponent(method.mode_of_payment)}-error` : undefined}
                        type="number"
                        min="0"
                        placeholder="0.00"
                        value={openingAmounts[method.mode_of_payment] ?? ""}
                        onChange={(event) =>
                          setOpeningAmounts((prev) => ({
                            ...prev,
                            [method.mode_of_payment]: event.target.value,
                          }))
                        }
                      />
                      {attempted && invalidAmount(method.mode_of_payment) && <p id={`opening-${encodeURIComponent(method.mode_of_payment)}-error`} role="alert" className="text-xs text-error">Enter a valid opening balance of zero or more.</p>}
                    </ShiftBalanceCard>
                  ))
                ) : (
                  <p className="rounded-md bg-surface-container-low p-3 text-sm text-on-surface-variant">
                    {profileSwitching || !profileReady
                      ? "Loading configured payment modes..."
                      : "No payment methods are configured for this profile."}
                  </p>
                )}
              </ShiftBalanceList>
            </section>

            {error ? (
              <div
                role="alert"
                className="flex gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container"
              >
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                {error}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === "creating" ? (
          <div className="py-10 text-center text-sm text-on-surface-variant">
            Creating POS session...
          </div>
        ) : null}

        {step === "success" ? (
          <div className="py-10 text-center">
            <CheckCircle2
              className="mx-auto size-10 text-secondary"
              aria-hidden="true"
            />
            <h3 className="mt-3 text-sm font-semibold text-on-surface">
              POS session started
            </h3>
          </div>
        ) : null}
      </ShiftFrame>
    </ShiftDialog>
  );
}
