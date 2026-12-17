import { describe, expect, it } from "vitest";
import { cataloguePrice } from "../cataloguePrice";
import type { ItemDTO } from "../types";
describe("catalogue price contract shared with native", () => {
  it.each([
    [undefined, 100], [{ tax_rate: 16, gross_rate: 116 }, 116],
    [{ tax_rate: 16, gross_rate: 100, inclusive: true }, 100],
    [{ tax_rate: 0, gross_rate: 100 }, 100], [{ tax_rate: 16 }, 100],
    [{ tax_rate: 16, gross_rate: Number.NaN }, 100], [{ tax_rate: 16, gross_rate: 0 }, 0],
  ])("uses authoritative tax data %j without recalculation", (item_tax, expected) => {
    expect(cataloguePrice({ item_code: "ITEM", item_name: "Item", rate: 100, item_tax } as ItemDTO)).toBe(expected);
  });
});
