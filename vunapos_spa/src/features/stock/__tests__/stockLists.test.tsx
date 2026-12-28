// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StockTransactionList } from "../StockTransactionList";

const api = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], pages: new Map<string, unknown>() }));
vi.mock("frappe-react-sdk", () => ({ useFrappeGetCall: (_method: string, args: Record<string, unknown>) => {
  api.calls.push(args);
  const key = JSON.stringify(args);
  if (!api.pages.has(key)) {
    const rows = args.query ? [{ name: "FILTERED", display_status: "Draft" }] : args.start === 0
      ? Array.from({ length: 21 }, (_, i) => ({ name: "MR-" + i, display_status: "Draft", transaction_date: "2026-12-17" }))
      : [{ name: "MR-20", display_status: "Draft" }];
    api.pages.set(key, { message: { ok: true, data: rows } });
  }
  return { data: api.pages.get(key), mutate: vi.fn() };
} }));
let intersect: (() => void) | undefined;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  api.calls.length = 0; api.pages.clear(); sessionStorage.clear();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { intersect = () => callback([{ isIntersecting: true }]); }
    observe() {} disconnect() {}
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
it("appends the next page without losing rows and resets server search to the first page", async () => {
  await act(async () => root.render(<StockTransactionList profile="P" kind="requests"/>));
  expect(host.querySelectorAll("tbody tr")).toHaveLength(20);
  expect(host.textContent).not.toContain("Previous");
  await act(async () => intersect?.());
  expect(host.querySelectorAll("tbody tr")).toHaveLength(21);
  expect(api.calls.at(-1)?.start).toBe(20);
  const input = host.querySelector<HTMLInputElement>('[aria-label="Search transactions"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "FILTERED");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(api.calls.at(-1)).toMatchObject({ start: 0, query: "FILTERED", docstatus: "0" });
  expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(host.textContent).not.toContain("MR-0");
});
it("applies transfer filters only after Apply, preserving receipt filter values", async () => {
  await act(async () => root.render(<StockTransactionList profile="P" kind="transfers"/>));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Filters"]')!.click());
  const select = host.querySelector("select")!;
  await act(async () => { select.value = "partial"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(api.calls.at(-1)?.progress).toBe("");
  const apply = [...host.querySelectorAll("button")].find(button => button.textContent === "Apply")!;
  await act(async () => apply.click());
  expect(api.calls.at(-1)).toMatchObject({ start: 0, progress: "partial" });
});
