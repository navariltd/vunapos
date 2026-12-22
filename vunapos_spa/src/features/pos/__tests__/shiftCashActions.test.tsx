// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ShiftCashActions } from "../components/ShiftCashActions";
import type { POSClosingPreviewDTO } from "../types";

const state = vi.hoisted(() => ({ loading: false, call: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: () => state,
  useFrappeGetCall: () => ({ data: { message: [] }, isLoading: false }),
}));
it("explains invalid handovers without recording and prevents dismissal while recording", async () => {
  const host = document.createElement("div"), root = createRoot(host);
  const props = {
    preview: { pos_profile: "Retail", opening_entry: "OPEN-1", payments: [{ mode_of_payment: "Cash", expected_amount: 100 }] } as POSClosingPreviewDTO,
    controls: { mode: "Cash", safe: "Safe", can_bank: true, bank: "Bank", requires_pin: true },
    currency: "KES", disabled: false, refresh: vi.fn(),
  };
  await act(async () => root.render(<ShiftCashActions {...props} />));
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Cash drop")!.click());
  expect(host.querySelector('[role="dialog"]')).toBeTruthy();
  const confirm = [...host.querySelectorAll("button")].find(b => b.textContent === "Confirm handover")!;
  expect(confirm.disabled).toBe(false);
  await act(async () => confirm.click());
  expect(host.textContent).toContain("Enter the receiver’s name.");
  expect(host.textContent).toContain("Enter the manager PIN.");
  expect(host.querySelectorAll('[aria-invalid="true"]')).toHaveLength(3);
  expect(state.call).not.toHaveBeenCalled();
  expect(host.querySelector('input[type="password"]')).toBeTruthy();
  state.loading = true;
  await act(async () => root.render(<ShiftCashActions {...props} />));
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(host.querySelector('[role="dialog"]')).toBeTruthy();
  expect(state.call).not.toHaveBeenCalled();
  state.loading = false;
  await act(async () => root.render(<ShiftCashActions {...props} />));
  await act(async () => (host.querySelector('[aria-label="Close"]') as HTMLButtonElement).click());
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => root.unmount());
});
