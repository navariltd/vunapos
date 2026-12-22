import { AddressFields } from "./AddressFields";
import { Plus, Pencil } from "lucide-react";
import { useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { unwrapVunaResponse, vunaMethods } from "../../services/vunaApi";
import type { CustomerAddressDTO, CustomerDetailsDTO } from "../pos/types";

export function CustomerAddresses({
  details,
  profile,
  refresh,
}: {
  details: CustomerDetailsDTO;
  profile?: string;
  refresh: () => void;
}) {
  const [editing, setEditing] = useState<CustomerAddressDTO | "new" | null>(
    null
  );
  const [error, setError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useFrappePostCall(vunaMethods.saveCustomerAddress);
  const open = (row: CustomerAddressDTO | "new") => {
    setAttempted(false);
    setValues(
      (row === "new" ? details.new_address_form : row.form)?.values || {}
    );
    setError("");
    setEditing(row);
  };
  const current = editing && editing !== "new" ? editing : null;
  const rows = details.addresses || [];
  const form = current ? current.form : details.new_address_form;
  return (
    <section className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Addresses</h3>
        {details.can_add_address && (
          <Button variant="outline" size="sm" className="min-h-11 shrink-0 gap-2" onClick={() => open("new")}>
            <Plus size={16} aria-hidden />
            Add address
          </Button>
        )}
      </div>
      {rows.map((row) => (
        <div
          key={row.name}
          className="flex items-center justify-between gap-3 border-b border-outline-variant py-2 text-sm last:border-0"
        >
          <div className="min-w-0 break-words">
            <strong>{row.address_type || row.address_title || row.name}</strong>
            <p>{row.formatted_address}</p>
          </div>
          {row.can_edit && (
            <Button
              variant="tonal"
              size="sm"
              className="min-h-11 shrink-0 gap-2"
              aria-label={`Edit ${row.name}`}
              onClick={() => open(row)}
            >
              <Pencil size={16} aria-hidden /> Edit
            </Button>
          )}
        </div>
      ))}
      {!rows.length && (
        <p className="mt-3 text-sm text-on-surface-variant">
          No addresses available.
        </p>
      )}
      {editing && form && (
        <Sheet
          size="wide"
          isOpen
          title={current ? "Edit address" : "Add address"}
          description={details.customer.customer_name}
          onClose={() => {
            if (!save.loading) setEditing(null);
          }}
        >
          <form
            className="grid gap-3"
            onInvalidCapture={() => setAttempted(true)}
            onSubmit={async (event) => {
              event.preventDefault();
              if (save.loading) return;
              setAttempted(true);
              const missingLink = form.fields.find(
                (f) =>
                  f.type === "Link" &&
                  f.required &&
                  !f.readonly &&
                  !values[f.name]
              );
              if (missingLink) {
                setError(`Select ${missingLink.label} before saving.`);
                const element = event.currentTarget;
                requestAnimationFrame(() => {
                  const first = element.querySelector<HTMLElement>('[aria-invalid="true"]');
                  first?.scrollIntoView?.({ block: "center" });
                  first?.focus();
                });
                return;
              }
              const changed = Object.fromEntries(
                form.fields
                  .filter(
                    (f) =>
                      !f.readonly &&
                      f.name in values &&
                      (current
                        ? values[f.name] !== form.values[f.name]
                        : values[f.name] !== "")
                  )
                  .map((f) => [f.name, values[f.name]])
              );
              setError("");
              try {
                unwrapVunaResponse(
                  await save.call({
                    pos_profile: profile,
                    customer: details.customer.customer,
                    values: changed,
                    ...(current
                      ? { name: current.name, modified: current.modified }
                      : {}),
                  })
                );
                setEditing(null);
                refresh();
              } catch (err) {
                setError(
                  err instanceof Error
                    ? err.message
                    : "Could not save the address. Refresh and try again."
                );
              }
            }}
          >
            <AddressFields form={form} values={values} set={setValues} attempted={attempted} />
            {error && (
              <p role="alert" className="text-sm text-error">
                {error}
              </p>
            )}
            <Button type="submit" disabled={save.loading}>
              {save.loading ? "Saving…" : "Save address"}
            </Button>
          </form>
        </Sheet>
      )}
    </section>
  );
}
