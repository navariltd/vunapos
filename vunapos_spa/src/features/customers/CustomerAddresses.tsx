import { AddressFields } from "./AddressFields";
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
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useFrappePostCall(vunaMethods.saveCustomerAddress);
  const open = (row: CustomerAddressDTO | "new") => {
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
    <section className="rounded-lg border border-outline-variant p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Addresses</h3>
        {details.can_add_address && (
          <Button variant="ghost" size="sm" onClick={() => open("new")}>
            Add address
          </Button>
        )}
      </div>
      {rows.map((row) => (
        <div
          key={row.name}
          className="flex items-center justify-between gap-3 border-b border-outline-variant py-2 text-sm last:border-0"
        >
          <div>
            <strong>{row.address_type || row.address_title}</strong>
            {row.is_default ? " · Primary" : ""}
            <p>{row.formatted_address}</p>
          </div>
          {row.can_edit && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Edit ${row.name}`}
              onClick={() => open(row)}
            >
              Edit
            </Button>
          )}
        </div>
      ))}
      {!rows.length && (
        <p className="mt-3 text-sm text-on-surface-variant">
          {details.address
            ? [
                details.address.address_line1,
                details.address.address_line2,
                details.address.city,
                details.address.state,
                details.address.country,
              ]
                .filter(Boolean)
                .join(", ")
            : "No addresses available."}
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
            onSubmit={async (event) => {
              event.preventDefault();
              if (save.loading) return;
              const missingLink = form.fields.find(
                (f) =>
                  f.type === "Link" &&
                  f.required &&
                  !f.readonly &&
                  !values[f.name]
              );
              if (missingLink) {
                setError(`Select ${missingLink.label} before saving.`);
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
            <AddressFields form={form} values={values} set={setValues} />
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
