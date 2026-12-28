import type { ItemDTO } from "./types";

/** Display authoritative gross pricing when available; never calculate tax here. */
export function cataloguePrice(item: ItemDTO): number {
  const tax = item.item_tax;
  return tax?.tax_rate && tax.gross_rate != null && Number.isFinite(tax.gross_rate)
    ? tax.gross_rate : Number(item.rate || 0);
}
