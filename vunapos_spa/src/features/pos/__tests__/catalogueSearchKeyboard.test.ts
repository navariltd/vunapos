// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dismissCatalogueSearchAfterAdd } from "../catalogueSearchKeyboard";

let search: HTMLInputElement;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  search = document.body.appendChild(document.createElement("input"));
  search.id = "item-search";
  search.value = "Milk";
  search.focus();
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

it("dismisses only on acceptance and leaves the search query intact for repeated adds", () => {
  const accepted = dismissCatalogueSearchAfterAdd();
  expect(document.activeElement).toBe(search); // A tap or an error alone does not dismiss.
  accepted();
  expect(document.activeElement).not.toBe(search);
  expect(search.value).toBe("Milk");
  search.focus();
  dismissCatalogueSearchAfterAdd()();
  expect(document.activeElement).not.toBe(search);
});
it("keeps desktop search focus and hardware-keyboard shortcuts", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  dismissCatalogueSearchAfterAdd()();
  expect(document.activeElement).toBe(search);
});
it("does not close an options field focused while an asynchronous add was running", async () => {
  const accepted = dismissCatalogueSearchAfterAdd();
  const quantity = document.body.appendChild(document.createElement("input"));
  quantity.focus();
  await Promise.resolve();
  accepted();
  expect(document.activeElement).toBe(quantity);
});
it("does not blur an unrelated field or a search from a replaced workspace", () => {
  const accepted = dismissCatalogueSearchAfterAdd();
  search.remove();
  const replacement = document.body.appendChild(document.createElement("input"));
  replacement.id = "item-search";
  replacement.focus();
  accepted();
  expect(document.activeElement).toBe(replacement);
  replacement.id = "customer-search";
  dismissCatalogueSearchAfterAdd()();
  expect(document.activeElement).toBe(replacement);
});
