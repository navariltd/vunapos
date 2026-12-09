import { Check } from "lucide-react";
import { KitchenNotes } from "./KitchenNotes";
import type { KitchenTicketDTO } from "../types";
import { kitchenDishGroups } from "../kitchenDishes";
import { KitchenLineProgress } from "./KitchenLineProgress";
import { KitchenLineActions } from "./KitchenActions";

const quantity = (value: number) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(value);

function Instruction({ note }: { note?: string | null }) {
  return note ? (
    <p className="mt-1 whitespace-pre-wrap border-s-2 border-amber-500 ps-2 text-sm font-medium text-on-surface">
      {note}
    </p>
  ) : null;
}

export function KitchenDishes({
  ticket,
  details = false,
  onUpdated,
  checklist,
}: {
  ticket: KitchenTicketDTO;
  details?: boolean;
  onUpdated?: () => void;
  checklist?: {
    checked: (line: KitchenTicketDTO["items"][number]) => boolean;
    toggle: (id: string) => void;
    enabled: (id: string) => boolean;
    saving: string | null;
  };
}) {
  return (
    <ul className={checklist ? "flex-1" : "flex-1 divide-y divide-outline-variant"}>
      {kitchenDishGroups(ticket.items).map(({ dish, addons, modifiers }) => (
        <li key={dish.line_id} className="py-1">
          <label className="flex min-h-11 items-center gap-2">
            {checklist && <span className="relative flex size-4 shrink-0 items-center justify-center">
              <input type="checkbox" className="peer sr-only"
              aria-label={`Prepared: ${dish.item_name}`} checked={checklist.checked(dish)}
              disabled={!checklist.enabled(dish.line_id)} onChange={() => checklist.toggle(dish.line_id)} />
              <span aria-hidden="true" className="absolute inset-0 rounded-full border border-outline peer-checked:border-secondary peer-checked:bg-secondary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2" />
              {checklist.checked(dish) && <Check aria-hidden="true" className="relative size-3 text-white" />}
            </span>}
            <span className={`text-base font-semibold ${checklist?.checked(dish) && !(ticket.status === "Ready" && Number(dish.ready_qty) > Number(dish.served_qty || 0)) ? "line-through text-on-surface-variant" : ""}`}>
              <span className="me-2 inline-block min-w-4 text-center text-sm tabular-nums">{quantity(dish.qty)}</span>
              {!["Nos", "Each", "Unit"].includes(dish.uom) && <small>{dish.uom} × </small>}{dish.item_name}
            </span>
          </label>
          <div className={checklist ? "pl-8" : ""}>
          <Instruction note={dish.note} />
          {dish.note_updated && <p className="font-semibold text-primary">Updated preparation notes</p>}
          {checklist?.saving === dish.line_id && <p role="status" className="text-xs">Saving…</p>}
          {ticket.status !== "Cancelled" && (!checklist || !!dish.cancelled_qty || !!dish.retired_qty || !!dish.rejected_qty ||
            (Number(dish.ready_qty) > 0 && !checklist.checked(dish))) ? (
            <KitchenLineProgress line={dish} />
          ) : null}
          {modifiers.length ? (
            <p className="mt-1 text-sm">
              {modifiers.map((choice) => choice.label).join(" · ")}
            </p>
          ) : null}
          {addons.length ? (
            <ul
              aria-label={`Add-ons for ${dish.item_name}`}
              className="mt-2 space-y-1 border-l-2 border-outline-variant pl-3"
            >
              {addons.map(({ line, label, note }) => (
                <li key={line.line_id} className="text-sm">
                  <p>
                    +{" "}
                    {line.qty !== dish.qty || line.uom !== dish.uom
                      ? `${quantity(line.qty)} ${line.uom} × `
                      : ""}
                    {label}
                  </p>
                  <Instruction note={note} />
                  {ticket.can_update_notes && onUpdated && <KitchenNotes ticket={ticket} lineId={line.line_id} refresh={onUpdated} />}
                  {details && line.work_order ? (
                    <p className="text-xs text-on-surface-variant">
                      Production: {line.work_order}
                    </p>
                  ) : null}
                  {details && line.uom !== line.stock_uom ? (
                    <p className="text-xs text-on-surface-variant">
                      {quantity(line.stock_qty)} {line.stock_uom}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {ticket.can_update_notes && onUpdated && <KitchenNotes ticket={ticket} lineId={dish.line_id} refresh={onUpdated} />}
          {details ? (
            <>
              {dish.work_order ? (
                <p className="mt-1 text-xs text-on-surface-variant">
                  Production: {dish.work_order}
                </p>
              ) : null}
              {dish.uom !== dish.stock_uom ? (
                <p className="text-xs text-on-surface-variant">
                  {quantity(dish.stock_qty)} {dish.stock_uom}
                </p>
              ) : null}
              {dish.temporary_routing ? (
                <p className="text-xs text-on-surface-variant">
                  Temporary station selection
                </p>
              ) : null}
            </>
          ) : null}
          {!checklist && <KitchenLineActions line={dish} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
