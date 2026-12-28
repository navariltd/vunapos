import { useId, useRef, useState } from "react";
import { Layers, X, Check } from "lucide-react";
import { createPortal } from "react-dom";
import { SearchSelect } from "../../../components/ui/SearchSelect";
import { Sheet } from "../../../components/ui/Sheet";

export type ItemGroupFilter = { value: string; options: { value: string; label: string }[]; onChange: (value: string) => void };
export function ItemGroupSelector({ value, options, onChange }: ItemGroupFilter) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rows = [{ value: "", label: "All Groups" }, ...options.filter(row => row.value)];
  const active = rows.find(row => row.value === value)?.label || value;
  const close = () => { setOpen(false); trigger.current?.focus(); };
  return <div className="flex shrink-0 items-center gap-1">
    <div className="hidden items-center gap-2 text-sm min-[600px]:flex">
      <label htmlFor={id} className="text-on-surface-variant">Group</label>
      <div className="w-40 [&>div]:mt-0"><SearchSelect id={id} options={rows} value={value} onSelect={onChange}
        placeholder="All Groups" searchLabel="Search item groups" listLabel="Item groups" emptyLabel="No matching groups" popover popoverWidth={320} /></div>
    </div>
    <button ref={trigger} type="button" aria-label={`Item groups: ${active}`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setQuery(""); setOpen(true); }}
      className={`relative grid size-11 place-items-center rounded-lg border min-[600px]:hidden ${value ? "border-primary bg-primary-container text-primary" : "border-outline-variant bg-surface text-on-surface-variant"}`}>
      <Layers className="size-5" />{value && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />}
    </button>
    {value && <button type="button" aria-label={`Clear item group: ${active}`} onClick={() => onChange("")}
      className="grid size-11 place-items-center rounded-lg text-primary hover:bg-primary-container"><X className="size-4" /></button>}
    {open && createPortal(<Sheet isOpen title="Item groups" onClose={close}>
      <input autoFocus aria-label="Search item groups" placeholder="Search item groups" value={query} onChange={event => setQuery(event.target.value)}
        className="mb-2 h-11 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm focus:outline-primary" />
      {!rows.some(row => row.label.toLocaleLowerCase().includes(query.toLocaleLowerCase())) && <p className="p-3 text-sm text-on-surface-variant">No matching groups</p>}
      <div role="listbox" aria-label="Item groups">{rows.filter(row => row.label.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(row =>
        <button key={row.value} type="button" role="option" aria-selected={row.value === value}
          className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-outline-variant px-2 text-left text-sm"
          onClick={() => { onChange(row.value); close(); }}>{row.label}{row.value === value && <Check className="size-4 text-primary" />}</button>)}</div>
    </Sheet>, document.body)}
  </div>;
}
