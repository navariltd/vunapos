// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SalespersonPinLock } from "../components/SalespersonPinLock";

vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: () => ({ call: vi.fn() }),
}));
let node: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
  await act(async () =>
    root.render(
      <SalespersonPinLock
        enabled
        posProfile="Till"
        onVerified={vi.fn()}
        pinUsers={[
          ...Array.from({ length: 20 }, (_, index) => ({
            sales_person: `SP-${index}`,
            display_name: `Waiter ${index}`,
            role: "Salesperson" as const,
          })),
          {
            sales_person: "Manager",
            display_name: "Manager Only",
            role: "Manager",
          },
        ]}
      />
    )
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});
async function open() {
  await act(async () =>
    node.querySelector<HTMLButtonElement>("#salesperson-pin-user")!.click()
  );
  return node.querySelector<HTMLInputElement>('[role="combobox"]')!;
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(input: HTMLInputElement, value: string) {
  await act(async () =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: value, bubbles: true })
    )
  );
}
it("searches twenty salespeople by display name or ID without offering managers", async () => {
  const input = await open();
  expect(document.activeElement).toBe(input);
  expect(node.querySelectorAll('[role="option"]')).toHaveLength(20);
  await type(input, "wAiTeR 19");
  expect(node.querySelectorAll('[role="option"]')).toHaveLength(1);
  expect(node.querySelector('[role="option"]')?.textContent).toContain(
    "Waiter 19"
  );
  await type(input, "SP-17");
  await act(async () =>
    node.querySelector<HTMLButtonElement>('[role="option"]')!.click()
  );
  expect(node.querySelector("#salesperson-pin-user")?.textContent).toBe(
    "Waiter 17"
  );
  expect(document.activeElement).toBe(node.querySelector("#salesperson-pin"));
});
it("supports keyboard selection and clears the previous person's PIN", async () => {
  await type(node.querySelector<HTMLInputElement>("#salesperson-pin")!, "1234");
  const input = await open();
  await key(input, "ArrowDown");
  await key(input, "Enter");
  expect(node.querySelector("#salesperson-pin-user")?.textContent).toBe(
    "Waiter 1"
  );
  expect(node.querySelector<HTMLInputElement>("#salesperson-pin")!.value).toBe(
    ""
  );
});
it("handles no matches, Escape and outside clicks without changing selection", async () => {
  const input = await open();
  await type(input, "Nobody");
  expect(node.querySelector('[role="status"]')?.textContent).toBe(
    "No salespeople found."
  );
  await key(input, "Enter");
  expect(node.querySelector('[role="combobox"]')).not.toBeNull();
  await key(input, "Escape");
  expect(document.activeElement).toBe(
    node.querySelector("#salesperson-pin-user")
  );
  await open();
  await act(async () =>
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
  );
  expect(node.querySelector('[role="combobox"]')).toBeNull();
  expect(node.querySelector("#salesperson-pin-user")?.textContent).toBe(
    "Waiter 0"
  );
});
