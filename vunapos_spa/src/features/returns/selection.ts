import type { Item } from "./ReturnRequests";

export function returnSelectionIssue(
  items: Item[],
  qty: string[],
  serials: string[],
) {
  if (!qty.some((value) => Number(value) > 0))
    return "Select at least one item to return.";
  for (const [i, item] of items.entries()) {
    const value = Number(qty[i] || 0);
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > item.requested_return_qty
    )
      return `Enter a quantity within the available amount for ${item.item_name}.`;
    if (value > 0 && item.serial_no) {
      const allowed = new Set(item.serial_no.split(/\s+/).filter(Boolean));
      const selected = (serials[i] || "").split(/\s+/).filter(Boolean);
      if (
        new Set(selected).size !== selected.length ||
        selected.some((serial) => !allowed.has(serial)) ||
        selected.length !== value * (item.conversion_factor || 1)
      )
        return `Select the matching serial numbers for ${item.item_name}.`;
    }
  }
  return "";
}
