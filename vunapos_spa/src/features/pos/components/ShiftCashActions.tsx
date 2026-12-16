import { useUiFeedbackStore } from "../stores/uiFeedbackStore";
import { useState } from "react";
import { Landmark, Vault } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../../components/ui/Button";
import { Sheet } from "../../../components/ui/Sheet";
import { MobileFieldLabel } from "../../../components/ui/MobileFieldLabel";
import { formatCurrency } from "../utils";
import { newId } from "../../restaurant/ids";
import type { POSClosingPreviewDTO } from "../types";

type Props = {
  preview: POSClosingPreviewDTO;
  controls: NonNullable<POSClosingPreviewDTO["cash_drop_controls"]>;
  currency?: string;
  refresh: () => void;
  disabled: boolean;
};
type Drop = {
  name: string;
  pos_profile: string;
  cashier: string;
  amount: number;
  bag_reference?: string;
};
const api = "vunapos.api.cash_drops.";
const inputClass =
  "block min-h-11 w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

export function ShiftCashActions(props: Props) {
  const [action, setAction] = useState<"drop" | "deposit" | null>(null);
  const showToast = useUiFeedbackStore((state) => state.showToast);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="tonal"
        className="min-w-0 flex-1 gap-2 md:flex-none"
        disabled={props.disabled}
        onClick={() => setAction("drop")}
      >
        <Vault className="size-4 shrink-0" aria-hidden />
        Cash drop
      </Button>
      {props.controls.can_bank && (
        <Button
          variant="tonal"
          className="min-w-0 flex-1 gap-2 md:flex-none"
          disabled={props.disabled}
          onClick={() => setAction("deposit")}
        >
          <Landmark className="size-4 shrink-0" aria-hidden />
          Bank deposit
        </Button>
      )}
      {action && (
        <MovementDialog
          {...props}
          action={action}
          cancel={() => setAction(null)}
          done={(name) => {
            showToast({
              type: "info",
              message:
                action === "drop"
                  ? `Cash drop recorded: ${name}`
                  : `Bank deposit recorded: ${name}`,
            });
            setAction(null);
            props.refresh();
          }}
        />
      )}
    </div>
  );
}

function MovementDialog({
  preview,
  controls,
  currency,
  disabled,
  action,
  cancel,
  done,
}: Props & {
  action: "drop" | "deposit";
  cancel: () => void;
  done: (name: string) => void;
}) {
  const banking = action === "deposit";
  const [key] = useState(() => newId());
  const [amount, setAmount] = useState("");
  const [receiver, setReceiver] = useState("");
  const [reference, setReference] = useState("");
  const [pin, setPin] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const { call, loading } = useFrappePostCall<{ message: string }>(
    api + (banking ? "record_deposit" : "record_drop"),
  );
  const list = useFrappeGetCall<{ message: Drop[] }>(
    api + "available_drops",
    { pos_profile: preview.pos_profile },
    banking ? ["cash-in-safe", preview.pos_profile] : null,
    { revalidateOnMount: true, dedupingInterval: 0 },
  );
  const drops = list.data?.message || [];
  const max =
    preview.payments.find((p) => p.mode_of_payment === controls.mode)
      ?.expected_amount ?? 0;
  const money = (n: number) => formatCurrency(n, currency);
  async function submit() {
    setError("");
    try {
      const result = await call({
        pos_profile: preview.pos_profile,
        request_id: key,
        ...(banking
          ? { drops: selected, reference }
          : {
              opening_entry: preview.opening_entry,
              amount,
              received_by: receiver,
              bag_reference: reference,
              pin,
            }),
      });
      done(result.message);
    } catch (err) {
      const problem = err as { exception?: string; message?: string };
      setError(
        problem?.exception?.split(": ").slice(1).join(": ") ||
          problem?.message ||
          "Unable to record the movement. Check the shift and retry.",
      );
    }
  }
  return (
    <Sheet
      isOpen
      title={banking ? "Bank deposit" : "Cash drop"}
      description={
        banking
          ? `Select the handovers deposited together from ${controls.safe} into ${controls.bank}.`
          : `Expected in drawer · ${money(max)}`
      }
      onClose={() => {
        if (!loading) cancel();
      }}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" disabled={loading} onClick={cancel}>
            Cancel
          </Button>
          <Button
            className="flex-1"
            disabled={
              loading ||
              disabled ||
              (banking
                ? !reference.trim() || !selected.length || Boolean(list.error)
                : !(
                    Number(amount) > 0 &&
                    Number(amount) <= max &&
                    receiver.trim() &&
                    (!controls.requires_pin || pin.trim())
                  ))
            }
            onClick={() => void submit()}
          >
            {loading
              ? "Recording…"
              : banking
                ? "Record deposit"
                : "Confirm handover"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        {banking ? (
          <>
            <div className="max-h-64 overflow-auto">
              <h3 className="mb-2 font-medium">Select handovers</h3>
              {list.error ? (
                <p role="alert">
                  Could not load cash drops. Close and try again.
                </p>
              ) : list.isLoading ? (
                <p>Loading cash drops…</p>
              ) : !drops.length ? (
                <p>No handovers waiting to be banked.</p>
              ) : (
                drops.map((row) => (
                  <label
                    key={row.name}
                    className={`flex items-start gap-3 border-b border-outline-variant p-3 ${selected.includes(row.name) ? "bg-primary/5" : ""}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 accent-primary"
                      disabled={loading}
                      checked={selected.includes(row.name)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, row.name]
                            : selected.filter((n) => n !== row.name),
                        )
                      }
                    />
                    <span>
                      {row.name} · {row.pos_profile} · {row.cashier}
                      {row.bag_reference && ` · ${row.bag_reference}`}
                    </span>
                    <strong className="ml-auto whitespace-nowrap tabular-nums">
                      {money(row.amount)}
                    </strong>
                  </label>
                ))
              )}
            </div>
            <p className="flex justify-between gap-3 rounded-lg bg-surface-container p-3 tabular-nums">
              Selected deposit:{" "}
              <strong>
                {money(
                  drops.reduce(
                    (total, row) =>
                      selected.includes(row.name)
                        ? total + Number(row.amount)
                        : total,
                    0,
                  ),
                )}
              </strong>
            </p>
          </>
        ) : (
          <>
            <MobileFieldLabel
              className="block"
              label={`Amount (${currency || ""})`}
            >
              <input
                disabled={loading}
                className={inputClass}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </MobileFieldLabel>
            <MobileFieldLabel className="block" label="Received by">
              <input
                disabled={loading}
                className={inputClass}
                maxLength={140}
                value={receiver}
                onChange={(e) => setReceiver(e.target.value)}
              />
            </MobileFieldLabel>
          </>
        )}
        <MobileFieldLabel
          className="block"
          label={banking ? "Bank slip reference" : "Bag reference (optional)"}
        >
          <input
            disabled={loading}
            className={inputClass}
            maxLength={140}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </MobileFieldLabel>
        {!banking && controls.requires_pin && (
          <MobileFieldLabel className="block" label="Manager PIN">
            <input
              disabled={loading}
              className={inputClass}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
            />
          </MobileFieldLabel>
        )}
        {error && (
          <p role="alert" className="text-error">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
