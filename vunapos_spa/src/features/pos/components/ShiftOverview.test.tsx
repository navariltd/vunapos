// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ShiftOverview } from "./ShiftOverview";
import type { POSClosingPreviewDTO } from "../types";

it("keeps a failed shift preview visible and prevents closing, even with missing invoice rows", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const close = vi.fn();
  const preview = { opening_entry: "OPEN-1", can_close: false, checkout_blockers: [{ name: "INV-1", doctype: "Sales Invoice", status: "Failed", error: "Selected batch is unavailable" }] } as POSClosingPreviewDTO;
  await act(async () => root.render(<ShiftOverview profile="Counter" preview={preview} loading={false} disabled={false} onRefresh={vi.fn()} onClose={close} onBack={vi.fn()} />));
  expect(host.textContent).toContain("Sales needing attention");
  expect(host.textContent).toContain("INV-1");
  expect(host.textContent).toContain("Selected batch is unavailable");
  expect(host.textContent).toContain("Grand total");
  for (const button of host.querySelectorAll("button")) {
    if (button.textContent === "Close shift") expect(button.disabled).toBe(true);
  }
  expect(close).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
