import { useId, useRef, useState } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { ValidatedField } from "../../components/ui/ValidatedField";
import type { AddressFormDTO } from "../pos/types";

type Field = AddressFormDTO["fields"][number];
const inputClass =
  "mt-1 block min-h-10 w-full rounded border border-outline-variant bg-surface px-3 py-2 disabled:opacity-60";
const locations = [
  "country",
  "vuna_territory",
  "vuna_county",
  "vuna_constituency",
  "vuna_town",
];
function filters(key: string, v: Record<string, string>) {
  if (key === "vuna_territory") return { is_group: 0 };
  if (key === "vuna_county")
    return {
      disabled: 0,
      ...(v.vuna_territory && { territory: v.vuna_territory }),
    };
  if (key === "vuna_constituency")
    return { disabled: 0, ...(v.vuna_county && { county: v.vuna_county }) };
  if (key === "vuna_town")
    return {
      disabled: 0,
      ...(v.vuna_constituency
        ? { constituency: v.vuna_constituency }
        : v.vuna_county && { county: v.vuna_county }),
    };
  return {};
}
function LinkInput({
  f,
  values,
  change,
  attempted,
}: {
  f: Field;
  values: Record<string, string>;
  change: (v: string) => void;
  attempted?: boolean;
}) {
  const id = useId();
  const [txt, search] = useState<string | null>(null);
  const queryFilters = JSON.stringify(filters(f.name, values));
  const { data, error, mutate } = useFrappeGetCall<{
    message: { value: string; label?: string }[];
  }>(
    "frappe.desk.search.search_link",
    {
      doctype: f.options,
      txt: txt || "",
      filters: queryFilters,
      reference_doctype: "Address",
      link_fieldname: f.name,
    },
    txt !== null && !f.readonly
      ? ["address-links", f.name, f.options, txt, queryFilters]
      : null,
    { keepPreviousData: false }
  );
  return (
    <div className="text-sm">
      <label htmlFor={id}>
        {f.label}
        {f.required && " *"}
      </label>
      <SearchSelect
        id={id}
        options={data?.message || []}
        value={values[f.name] || ""}
        disabled={f.readonly}
        validationError={attempted && f.required && !f.readonly && !values[f.name] ? `Select ${f.label}.` : undefined}
        clearable={!f.required}
        onQuery={search}
        onSelect={change}
        loading={!data && !error}
        error={!!error}
        retry={() => void mutate()}
        listLabel={f.label}
        placeholder={`Select ${f.label}`}
        searchLabel={`Search ${f.label}`}
        emptyLabel="No matches found."
      />
    </div>
  );
}
export function addressSections(fields: Field[]) {
  const sections: { name: string; label: string; columns: Field[][] }[] = [];
  let section = { name: "start", label: "", columns: [[] as Field[]] };
  let tab = "";
  sections.push(section);
  for (const f of fields) {
    if (f.type === "Section Break" || f.type === "Tab Break") {
      if (f.type === "Tab Break") tab = f.label;
      section = {
        name: f.name,
        label: [tab, f.type === "Section Break" ? f.label : ""]
          .filter(Boolean)
          .join(" · "),
        columns: [[]],
      };
      sections.push(section);
    } else if (f.type === "Column Break") section.columns.push([]);
    else section.columns[section.columns.length - 1].push(f);
  }
  return sections
    .map((s) => ({ ...s, columns: s.columns.filter((c) => c.length) }))
    .filter((s) => s.columns.length);
}
export function AddressFields({
  form,
  values,
  set,
  attempted,
}: {
  form: AddressFormDTO;
  values: Record<string, string>;
  set: (v: Record<string, string>) => void;
  attempted?: boolean;
}) {
  const [geoMessage, setGeoMessage] = useState("");
  const latestValues = useRef(values);
  function locate() {
    if (!navigator.geolocation) {
      setGeoMessage("Location is unavailable. Enter the coordinates instead.");
      return;
    }
    latestValues.current = values;
    setGeoMessage("Getting location…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const next = {
          ...latestValues.current,
          vuna_latitude: String(p.coords.latitude),
          vuna_longitude: String(p.coords.longitude),
        };
        set(next);
        setGeoMessage("Coordinates filled in. Save to keep this location.");
      },
      () =>
        setGeoMessage(
          "Could not get your location. Enter the coordinates instead."
        ),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }
  function update(f: Field, value: string) {
    if ((values[f.name] || "") === value) return;
    const next = { ...values, [f.name]: value };
    const index = locations.indexOf(f.name);
    if (index >= 0)
      for (const k of locations.slice(index + 1))
        if (form.fields.some((df) => df.name === k && !df.readonly))
          next[k] = "";
    latestValues.current = next;
    set(next);
  }
  return (
    <>
      {addressSections(form.fields).map((s) => (
        <fieldset
          key={s.name}
          className="min-w-0 border-t border-outline-variant pt-3"
        >
          {s.label && <legend className="pr-2 font-semibold">{s.label}</legend>}
          <div className="grid gap-4 sm:grid-flow-col sm:auto-cols-fr">
            {s.columns.map((column) => (
              <div key={column[0].name} className="min-w-0 space-y-3">
                {column.map((f) => {
                  if (f.type === "Device location")
                    return (
                      <div key={f.name}>
                        <button
                          className="min-h-10 rounded border border-outline-variant px-3"
                          type="button"
                          onClick={locate}
                        >
                          {f.label}
                        </button>
                        {geoMessage && (
                          <p role="status" className="text-sm">
                            {geoMessage}
                          </p>
                        )}
                      </div>
                    );
                  const value = values[f.name] || "";
                  if (f.type === "Link")
                    return (
                      <LinkInput
                        key={f.name}
                        f={f}
                        values={values}
                        attempted={attempted}
                        change={(v) => update(f, v)}
                      />
                    );
                  const common = {
                    className: inputClass,
                    disabled: f.readonly,
                    required: f.required,
                    value,
                    onChange: (e: { target: { value: string } }) =>
                      update(f, e.target.value),
                  };
                  return (
                    <label key={f.name} className="block text-sm">
                      {f.type === "Check" ? (
                        <>
                          <input
                            type="checkbox"
                            className="mr-2"
                            disabled={f.readonly}
                            checked={value === "1" || value === "True"}
                            onChange={(e) =>
                              update(f, e.target.checked ? "1" : "0")
                            }
                          />
                          {f.label}
                        </>
                      ) : (
                        <>
                          {f.label}
                          {f.required && " *"}
                          {f.type === "Duration" && " (seconds)"}
                          <ValidatedField>{f.type === "Select" ? (
                            <select {...common}>
                              <option value="" />
                              {(f.options || "")
                                .split("\n")
                                .filter(Boolean)
                                .map((o) => (
                                  <option key={o}>{o}</option>
                                ))}
                            </select>
                          ) : ["Text", "Small Text"].includes(f.type) ? (
                            <textarea {...common} />
                          ) : (
                            <input
                              {...common}
                              type={
                                f.type === "Time"
                                  ? "time"
                                  : ["Int", "Float", "Duration"].includes(
                                      f.type
                                    )
                                  ? "number"
                                  : f.options === "Email"
                                  ? "email"
                                  : f.options === "Phone"
                                  ? "tel"
                                  : "text"
                              }
                              step={f.type === "Int" ? 1 : "any"}
                            />
                          )}</ValidatedField>
                        </>
                      )}
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        </fieldset>
      ))}
    </>
  );
}
