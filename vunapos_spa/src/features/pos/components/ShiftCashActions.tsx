import { useState } from "react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../../components/ui/Button";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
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
  "block w-full rounded border border-outline-variant bg-surface p-2";

export function ShiftCashActions(props: Props) {
  const [action, setAction] = useState<"drop" | "deposit" | null>(null);
  const [message, setMessage] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        disabled={props.disabled}
        onClick={() => setAction("drop")}
      >
        Record cash drop
      </Button>
      {props.controls.can_bank && (
        <Button
          variant="ghost"
          disabled={props.disabled}
          onClick={() => setAction("deposit")}
        >
          Record bank deposit
        </Button>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {action && (
        <MovementDialog
          {...props}
          action={action}
          cancel={() => setAction(null)}
          done={(name) => {
            setMessage(
              action === "drop"
                ? `Cash drop recorded: ${name}`
                : `Bank deposit recorded: ${name}`
            );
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
    api + (banking ? "record_deposit" : "record_drop")
  );
  const list = useFrappeGetCall<{ message: Drop[] }>(
    api + "available_drops",
    { pos_profile: preview.pos_profile },
    banking ? ["cash-in-safe", preview.pos_profile] : null,
    { revalidateOnMount: true, dedupingInterval: 0 }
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
          "Unable to record the movement. Check the shift and retry."
      );
    }
  }
  return (
    <ConfirmDialog
      isOpen
      title={banking ? "Record bank deposit" : "Record cash drop"}
      description={
        banking
          ? `Select the handovers deposited together from ${controls.safe} into ${controls.bank}.`
          : `Hand cash from this drawer to ${controls.safe}. Available: ${money(
              max
            )}.`
      }
      confirmLabel={banking ? "Record deposit" : "Confirm handover"}
      loading={loading}
      onCancel={cancel}
      onConfirm={() => void submit()}
      confirmDisabled={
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
    >
      <div className="space-y-3 text-sm">
        {banking ? (
          <>
            <div className="max-h-56 overflow-auto">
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
                    className="flex gap-2 border-b border-outline-variant py-2"
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(row.name)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, row.name]
                            : selected.filter((n) => n !== row.name)
                        )
                      }
                    />
                    <span>
                      {row.name} · {row.pos_profile} · {row.cashier}
                      {row.bag_reference && ` · ${row.bag_reference}`}
                    </span>
                    <strong className="ml-auto">{money(row.amount)}</strong>
                  </label>
                ))
              )}
            </div>
            <p>
              Selected deposit:{" "}
              <strong>
                {money(
                  drops.reduce(
                    (total, row) =>
                      selected.includes(row.name)
                        ? total + Number(row.amount)
                        : total,
                    0
                  )
                )}
              </strong>
            </p>
          </>
        ) : (
          <>
            <label className="block">
              Amount
              <input
                className={inputClass}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label className="block">
              Received by
              <input
                className={inputClass}
                maxLength={140}
                value={receiver}
                onChange={(e) => setReceiver(e.target.value)}
              />
            </label>
          </>
        )}
        <label className="block">
          {banking ? "Bank slip reference" : "Bag reference (optional)"}
          <input
            className={inputClass}
            maxLength={140}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
        {!banking && controls.requires_pin && (
          <label className="block">
            Manager PIN
            <input
              className={inputClass}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="text-error">
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
