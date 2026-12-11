import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RepackForm } from "../RepackForm";

const field = (name: string, label: string, required = false) => ({
  name,
  label,
  required,
  type: "Data",
  options: "",
  section: "",
  section_id: "main",
  tab_id: "details",
  tab: "Entry details",
  in_list_view: true,
  column: 0,
});
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: () => ({ call: vi.fn() }),
  useFrappeGetCall: (method: string) =>
    method.endsWith("stock_entry_form")
      ? {
          data: {
            message: {
              ok: true,
              data: {
                types: ["Repack"],
                warehouse: "Depot",
                header: [
                  {
                    ...field("items", "Materials"),
                    type: "Table",
                    options: "Stock Entry Detail",
                  },
                  {
                    ...field("custom_reason", "Breakdown reason"),
                    tab_id: "other",
                    tab: "Other information",
                  },
                ],
                row: [
                  field("item_code", "Item code", true),
                  field("qty", "Qty", true),
                ],
              },
            },
          },
        }
      : {},
}));

it("places the child grid in its metadata tab and shows column headings once for both rows", () => {
  const html = renderToStaticMarkup(
    <RepackForm profile="P" close={() => {}} />
  );
  expect(html).toContain("Materials");
  expect(html).toContain("Other information");
  expect(html).not.toContain("Breakdown reason");
  expect(
    html.match(/<thead>[\s\S]*?<\/thead>|<thead [\s\S]*?<\/thead>/)?.[0]
  ).toMatch(/Item code.*Qty/);
  expect(html.match(/scope="row"/g)).toHaveLength(2);
  expect(html).toContain("Save draft");
});
