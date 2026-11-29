// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PinStartupGate } from "../components/PinStartupGate";
import { SalespersonPinLock } from "../components/SalespersonPinLock";
import { PosStartupLoading } from "../components/PosStartupLoading";

const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: () => ({ call: mocks.call }),
}));
let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});

it("defers selling effects until unlock and preserves them on later locks", async () => {
  const mounted = vi.fn();
  const unmounted = vi.fn();
  function SellingScreen() {
    useEffect(() => {
      mounted();
      return unmounted;
    }, []);
    return <input aria-label="Cart quantity" defaultValue="17" />;
  }
  async function render(locked: boolean) {
    await act(async () =>
      root.render(
        <PinStartupGate locked={locked} fallback={<span>Enter PIN</span>}>
          <SellingScreen />
        </PinStartupGate>
      )
    );
  }
  await render(true);
  expect(node.textContent).toBe("Enter PIN");
  expect(mounted).not.toHaveBeenCalled();
  await render(false);
  const input = node.querySelector("input");
  expect(mounted).toHaveBeenCalledOnce();
  await render(true);
  expect(node.querySelector("input")).toBe(input);
  expect(unmounted).not.toHaveBeenCalled();
});

it("mounts selling immediately when PIN is disabled", async () => {
  await act(async () =>
    root.render(
      <PinStartupGate locked={false}>
        <span>Items</span>
      </PinStartupGate>
    )
  );
  expect(node.textContent).toBe("Items");
});

it("shows loading feedback after unlock until the selling screen is ready", async () => {
  async function render(locked: boolean, ready: boolean) {
    await act(async () =>
      root.render(
        <PinStartupGate locked={locked} fallback={<span>Enter PIN</span>}>
          {ready ? <span>Items</span> : <PosStartupLoading />}
        </PinStartupGate>
      )
    );
  }
  await render(true, false);
  expect(node.textContent).toBe("Enter PIN");
  await render(false, false);
  expect(node.querySelector('[role="status"]')?.textContent).toBe(
    "Loading POS…"
  );
  await render(false, true);
  expect(node.textContent).toBe("Items");
  expect(node.querySelector('[role="status"]')).toBeNull();
});

it("enables Unlock when salesperson options arrive after mount", async () => {
  const onVerified = vi.fn();
  await act(async () =>
    root.render(
      <SalespersonPinLock
        enabled
        posProfile="Till"
        pinUsers={[]}
        onVerified={onVerified}
      />
    )
  );
  await act(async () =>
    root.render(
      <SalespersonPinLock
        enabled
        posProfile="Till"
        pinUsers={[
          {
            sales_person: "Waiter",
            display_name: "Waiter Name",
            role: "Salesperson",
          },
        ]}
        onVerified={onVerified}
      />
    )
  );
  expect(
    [...node.querySelectorAll("button")].find(
      (button) => button.textContent === "Unlock POS"
    )?.disabled
  ).toBe(false);
  const input = node.querySelector("input")!;
  expect(input.disabled).toBe(false);
  expect(document.activeElement).toBe(input);
  // No verification request is sent until the user submits their PIN.
  expect(mocks.call).not.toHaveBeenCalled();
});
