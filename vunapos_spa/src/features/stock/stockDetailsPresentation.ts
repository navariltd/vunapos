export type StockItemRole = { s_warehouse?: string; t_warehouse?: string; is_finished_item?: number; is_scrap_item?: number };
export function stockDocumentDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-");
  return day ? `${day}/${month}/${year}` : value || "—";
}
export function stockItemHeading(purpose: string | undefined, row: StockItemRole) {
  if (purpose === "Manufacture" || purpose === "Repack") {
    if (row.is_scrap_item) return "Scrap / by-products";
    if (row.is_finished_item) return purpose === "Repack" ? "Produced items" : "Finished goods";
    return purpose === "Repack" ? "Consumed items" : "Consumed materials";
  }
  return ({ "Material Receipt": "Received items", "Material Issue": "Issued items", "Material Transfer": "Transferred items", "Material Transfer for Manufacture": "Materials to transfer" } as Record<string, string>)[purpose || ""] || "Items";
}
export function sharedWarehouse<T extends StockItemRole>(items: T[], field: "s_warehouse" | "t_warehouse") {
  const values = [...new Set(items.map(row => row[field]).filter(Boolean))];
  return values.length === 1 ? values[0] : undefined;
}
