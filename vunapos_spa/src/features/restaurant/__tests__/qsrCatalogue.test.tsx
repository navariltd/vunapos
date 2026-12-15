import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ItemCard } from "../../pos/components/ItemCard";
import { ItemListRow } from "../../pos/components/ItemListRow";
import { VariantPickerDialog } from "../../pos/components/VariantPickerDialog";
import type { ItemDTO } from "../../pos/types";

const dish: ItemDTO = {
  item_code: "Tea",
  item_name: "Tea",
  actual_qty: 0,
  is_stock_item: 1,
  stock_uom: "Cup",
  uom: "Cup",
  is_qsr: true,
};

describe("contextual QSR catalogue", () => {
  it.each([true, false])("shows variant promotions before selection (QSR: %s)", (is_qsr) => {
    const html = renderToStaticMarkup(
      <VariantPickerDialog
        isOpen
        template={{ ...dish, has_variants: true }}
        variants={[
          { ...dish, is_qsr, rate: 156, price_list_rate: 260,
            pricing_rule: { kind: "price", discount_percentage: 40, rate: 156,
              preview_qty: 1, pricing_rules: ["Happy Hour"] } },
          { ...dish, is_qsr, item_code: "Tea-Single", rate: 220, price_list_rate: 220 },
        ]}
        onClose={() => {}}
        onSelect={() => {}}
      />
    );
    expect(html).toContain("260.00");
    expect(html).toContain("156.00");
    expect(html).toContain("220.00");
    expect(html.match(/40% off/g)).toHaveLength(1);
  });
  it("keeps operational pauses separate from stock and Sales Order stock bypass", () => {
    const paused = {
      ...dish,
      actual_qty: 100,
      ordering_paused: true,
      availability_reason: "Coffee machine being repaired",
    };
    for (const Component of [ItemCard, ItemListRow]) {
      const html = renderToStaticMarkup(
        <Component item={paused} ignoreStock onAdd={() => {}} />
      );
      expect(html).toContain("Coffee machine being repaired");
      expect(html).toContain('disabled=""');
    }
    const html = renderToStaticMarkup(
      <VariantPickerDialog
        isOpen
        ignoreStock
        template={{ ...dish, has_variants: true }}
        variants={[paused]}
        onClose={() => {}}
        onSelect={() => {}}
      />
    );
    expect(html).toContain("Coffee machine being repaired");
    expect(html).toContain('disabled=""');
  });
  it("shows QSR instead of finished-stock warnings in grid and list", () => {
    for (const Component of [ItemCard, ItemListRow]) {
      const html = renderToStaticMarkup(
        <Component item={dish} onAdd={() => {}} />
      );
      expect(html).toContain("QSR");
      expect(html).not.toContain("Out of stock");
      expect(html).not.toContain('disabled=""');
    }
  });
  it("still disables unavailable direct-sale stock items", () => {
    const html = renderToStaticMarkup(
      <ItemCard item={{ ...dish, is_qsr: false }} onAdd={() => {}} />
    );
    expect(html).toContain("Out of stock");
    expect(html).toContain('disabled=""');
  });
  it("labels available cartons and zero-stock negative-stock sales without changing orderability", () => {
    const item = { ...dish, is_qsr: false, stock_uom: "Each", sales_uom: "Cartons", conversion_factor: 12 };
    const card = (qty: number) => renderToStaticMarkup(
      <ItemCard item={{ ...item, actual_qty: qty, allow_negative_stock: true }} onAdd={() => {}} />
    );
    expect(card(276)).toContain("23 Cartons");
    expect(card(296280)).toContain("24.7K Cartons");
    expect(card(296280)).toContain("296,280 Each (24,690 Cartons)");
    expect(card(0)).toContain(">Out<");
    expect(card(0)).not.toContain('disabled=""');
    const qsr = renderToStaticMarkup(<ItemCard item={dish} onAdd={() => {}} />);
    expect(qsr).toContain("Recipe availability not confirmed");
    expect(qsr).not.toContain("0 Cup");
  });
  it("shows QSR in green only for a confirmed base recipe; shortages and pauses say Out", () => {
    const card = (available: boolean, paused = false) => renderToStaticMarkup(
      <ItemCard item={{ ...dish, recipe_available: available, ordering_paused: paused }} onAdd={() => {}} />
    );
    expect(card(true)).toContain(">QSR<");
    expect(card(true)).toContain("bg-success");
    expect(card(false)).toContain(">Out<");
    expect(card(true, true)).toContain(">Out<");
  });
  it("allows mapped variants without bypassing direct-sale variant stock", () => {
    const html = renderToStaticMarkup(
      <VariantPickerDialog
        isOpen
        template={{ ...dish, has_variants: true }}
        variants={[dish]}
        onClose={() => {}}
        onSelect={() => {}}
      />
    );
    expect(html).toContain("QSR · Made to order");
    expect(html).not.toContain('disabled=""');
  });
});
