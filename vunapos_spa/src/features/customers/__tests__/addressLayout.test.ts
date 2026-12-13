import { expect, it } from "vitest";
import { addressSections } from "../AddressFields";

it("keeps Desk column and field order without displaying empty sections", () => {
  const field = (type: string, name: string) => ({ type, name, label: name });
  const sections = addressSections([
    field("Section Break", "Address"),
    field("Data", "Street"),
    field("Data", "Town"),
    field("Column Break", "col"),
    field("Data", "Phone"),
    field("Section Break", "Reference"),
    field("Section Break", "Delivery"),
    field("Time", "From"),
  ]);
  expect(
    sections.map((s) => [s.label, s.columns.map((c) => c.map((f) => f.name))])
  ).toEqual([
    ["Address", [["Street", "Town"], ["Phone"]]],
    ["Delivery", [["From"]]],
  ]);
});
