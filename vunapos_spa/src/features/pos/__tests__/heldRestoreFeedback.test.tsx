// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { InvoicesPage } from "../components/InvoicesPage";

vi.mock("frappe-react-sdk", () => ({ useFrappeGetCall: () => ({}) }));
vi.mock("../components/CheckoutQueuePanel", () => ({ CheckoutQueuePanel: () => null }));
vi.mock("../components/SubmittedInvoiceHistory", () => ({
  SubmittedInvoiceHistory: ({ renderActions }: { renderActions: (row: {name: string}) => import("react").ReactNode }) => renderActions({ name: "DRAFT-1" }),
}));

it("shows opening feedback and blocks repeated draft actions until restore settles", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  localStorage.setItem("vunapos.invoices-tab", "issues");
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  let finish!: () => void;
  const restore = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  try {
    await act(async () => root.render(<InvoicesPage paymentModes={[]} heldLoading={false}
      heldInvoices={[{ name: "DRAFT-1", doctype: "Sales Invoice" }]}
      onBack={() => {}} onRestoreHeld={restore} onCheckoutHeld={restore}/>));
    await act(async () => { element.querySelector<HTMLButtonElement>('[aria-label="Edit DRAFT-1"]')!.click(); });
    const opening = element.querySelector<HTMLButtonElement>('[aria-label="Opening DRAFT-1"]')!;
    expect(opening.disabled).toBe(true);
    expect(opening.getAttribute("aria-busy")).toBe("true");
    expect(element.querySelector<HTMLButtonElement>('[aria-label="Checkout DRAFT-1"]')!.disabled).toBe(true);
    opening.click();
    expect(restore).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(element.querySelector<HTMLButtonElement>('[aria-label="Edit DRAFT-1"]')!.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    element.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
