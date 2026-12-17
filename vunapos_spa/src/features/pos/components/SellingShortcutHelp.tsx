import { useContext, useId, useRef } from "react";
import { UnitShortcutContext } from "../unitShortcutContext";
import { Keyboard } from "lucide-react";

export function SellingShortcutHelp({ checkout, actions }: { checkout: boolean; actions?: [string, string][] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const unitKey = useContext(UnitShortcutContext);
  const groups = [
    { label: "Catalogue", rows: [
      ["F2", "Focus item search"],
      ["↑ / ↓", "Move through available results"],
      ["Enter", "Add or configure the highlighted item"],
      ["Esc", "Return from a result to search"],
    ] },
    { label: "Cart", rows: [
      ["F4", "Edit the last added item’s quantity"],
      ...(unitKey !== "Disabled" ? [[unitKey, "Change the last added item’s unit"]] : []),
      ["Enter", "Apply the quantity"],
      ["Esc", "Discard the quantity edit"],
      ...(actions ?? [
        ...(checkout ? [["F8", "Open checkout for review"], ["Shift + F8", "Hold the current sale"]] : []),
        ["Shift + Delete", checkout ? "Review clearing the cart" : "Review clearing unplaced items"],
      ]),
    ] },
  ];
  return (
    <>
      <button type="button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts"
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
        className="hidden size-11 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container hover:text-on-surface min-[600px]:inline-flex">
        <Keyboard aria-hidden="true" className="size-4" />
      </button>
      <dialog ref={dialog} aria-labelledby={title}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) {
            event.currentTarget.close();
          }
        }}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[min(24rem,92vw)] overflow-y-auto rounded-lg border border-outline-variant bg-surface p-5 text-on-surface shadow-lg backdrop:bg-black/40">
        <div className="flex items-center justify-between gap-3">
          <h2 id={title} className="font-semibold">Keyboard shortcuts</h2>
          <button type="button" onClick={() => dialog.current?.close()} className="rounded-md px-3 py-2 text-sm hover:bg-surface-container">Close</button>
        </div>
        {groups.map(({ label, rows }) => (
          <section key={label} className="mt-4 border-t border-outline-variant pt-3">
            <h3 className="mb-2 text-xs font-semibold text-on-surface-variant">{label}</h3>
            <dl>{rows.map(([key, action]) => (
              <div key={action} className="flex items-center justify-between gap-3 py-1 text-sm">
                <dt>{action}</dt><dd><kbd className="whitespace-nowrap rounded border border-outline-variant bg-surface-container-low px-1.5 text-xs">{key}</kbd></dd>
              </div>
            ))}</dl>
          </section>
        ))}
      </dialog>
    </>
  );
}
