// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RestaurantPinProvider } from "../components/RestaurantPinProvider";
import { useRestaurantPin, type RestaurantPinControl } from "../pinContext";
import type { BootstrapData } from "../../pos/types";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import { addMenuItem, newOrderDraft } from "../orderDraft";
import { useNavigationStore } from "../../../lib/stores/navigationStore";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  refresh: vi.fn(),
  expires: 1200,
  shiftReady: false,
  shiftMounted: vi.fn(),
}));
vi.mock("../../../app/PosOpeningGate", () => ({
  PosOpeningGate: ({ children }: { children: React.ReactNode }) => {
    useEffect(() => {
      mocks.shiftMounted();
    }, []);
    return mocks.shiftReady ? children : <p>Checking shift</p>;
  },
}));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: (method: string) => ({
    call: method.includes("refresh") ? mocks.refresh : mocks.post,
  }),
}));
vi.mock("../../pos/components/SalespersonPinLock", () => ({
  SalespersonPinLock: ({
    enabled,
    onVerified,
  }: {
    enabled: boolean;
    onVerified: (
      name: string,
      display: string,
      token: string,
      expiry: number
    ) => void;
  }) =>
    enabled ? (
      <button
        onClick={() =>
          onVerified("Waiter", "Waiter Name", "secret-token", mocks.expires)
        }
      >
        Verify PIN
      </button>
    ) : null,
}));
vi.mock("../../pos/components/ManagerPinDialog", () => ({
  ManagerPinDialog: ({
    isOpen,
    onApproved,
    onCancel,
  }: {
    isOpen: boolean;
    onApproved: (token: string) => void;
    onCancel: () => void;
  }) => {
    const value = useRestaurantPin();
    useEffect(() => {
      control = value;
    }, [value]);
    return isOpen ? (
      <div>
        <button onClick={() => onApproved("manager-token")}>
          Approve removal
        </button>
        <button onClick={onCancel}>Cancel removal</button>
      </div>
    ) : null;
  },
}));
let control: RestaurantPinControl;
function Consumer() {
  const value = useRestaurantPin();
  useEffect(() => {
    control = value;
  }, [value]);
  return <span>{value.identity?.name || "Locked"}</span>;
}
let node: HTMLDivElement;
let root: Root;
const bootstrap = {
  pos_profile: "Till",
  current_user: "waiter",
  enable_salesperson_pin: true,
  require_manager_pin_item_removal: true,
  pin_users: [],
} as BootstrapData;
beforeEach(() => {
  useNavigationStore.setState({ activePage: "Home" });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.expires = 1200;
  mocks.shiftReady = false;
  mocks.post.mockResolvedValue({
    message: { ok: true, data: { approved: true } },
  });
  useOrderDraftStore.setState({
    scope: null,
    draft: null,
    pendingPlacement: null,
    removalGuard: null,
    storageReadFailed: false,
    storageError: null,
  });
  sessionStorage.clear();
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
  vi.useRealTimers();
});
async function render(
  data = bootstrap,
  kitchenOnly = false,
  key = "waiter:Till",
  requireShift = false
) {
  await act(async () =>
    root.render(
      <RestaurantPinProvider
        key={key}
        bootstrap={data}
        kitchenOnly={kitchenOnly}
        requireShift={requireShift}
      >
        <Consumer />
      </RestaurantPinProvider>
    )
  );
}
async function click(text: string) {
  const button = [...node.querySelectorAll("button")].find(
    (row) => row.textContent === text
  )!;
  expect(button).toBeTruthy();
  await act(async () => button.click());
}
async function draft() {
  await act(async () => {
    useOrderDraftStore.getState().activateScope("waiter", "Till");
    useOrderDraftStore.getState().setDraft(
      addMenuItem(
        newOrderDraft({
          pos_profile: "Till",
          service_type: "Takeaway",
          idempotency_key: "round",
        }),
        { item_code: "Tea", item_name: "Tea" },
        () => "line-1"
      )
    );
  });
}

it("requires verification and keeps the token out of saved draft storage", async () => {
  await render();
  expect(node.querySelector("span")).toBeNull();
  expect(() => control.credentials()).toThrow("Verify");
  await click("Verify PIN");
  expect(node.querySelector("span")?.textContent).toBe("Waiter");
  expect(control.credentials()).toEqual({
    salesperson: "Waiter",
    salesperson_token: "secret-token",
  });
  await draft();
  expect(Object.values(sessionStorage).join("")).not.toContain("secret-token");
});
it("starts shift verification before PIN unlock without mounting the selling screen", async () => {
  await render(bootstrap, false, "waiter:Till", true);
  expect(mocks.shiftMounted).toHaveBeenCalledOnce();
  expect(node.textContent).toContain("Verify PIN");
  expect(node.querySelector("span")).toBeNull();
  await click("Verify PIN");
  expect(node.textContent).toContain("Checking shift");
  expect(node.querySelector("span")).toBeNull();
  mocks.shiftReady = true;
  await render(bootstrap, false, "waiter:Till", true);
  expect(node.querySelector("span")?.textContent).toBe("Waiter");
  expect(mocks.shiftMounted).toHaveBeenCalledOnce();
});
it("relocks after each successful sale only when configured", async () => {
  await render();
  await click("Verify PIN");
  await act(async () => control.completed());
  expect(control.identity?.name).toBe("Waiter");
  await render({ ...bootstrap, require_pin_before_every_sale: true });
  await act(async () => control.completed());
  expect(node.textContent).toContain("Verify PIN");
});
it("does not reuse verification across a user/profile change", async () => {
  await render();
  await click("Verify PIN");
  await render({ ...bootstrap, pos_profile: "Other" }, false, "waiter:Other");
  expect(control.identity).toBeNull();
});
it("expires PIN sessions automatically", async () => {
  vi.useFakeTimers();
  mocks.expires = 1;
  await render();
  await click("Verify PIN");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1001);
  });
  expect(control.identity).toBeNull();
});
it("does not ask kitchen-only staff or disabled profiles for salesperson PINs", async () => {
  await render(bootstrap, true);
  expect(node.textContent).not.toContain("Verify PIN");
  expect(control.credentials()).toEqual({});
  await render({ ...bootstrap, enable_salesperson_pin: false });
  expect(node.textContent).not.toContain("Verify PIN");
});

it("keeps kitchen viewing available but still verifies any selling action", async () => {
  useNavigationStore.setState({ activePage: "Kitchen" });
  await render();
  expect(node.textContent).not.toContain("Verify PIN");
  await act(async () => {
    expect(() => control.credentials()).toThrow("Verify");
  });
  expect(node.textContent).toContain("Verify PIN");
});
it("checks manager approval on the server before changing the cart", async () => {
  await render();
  await draft();
  await act(async () => useOrderDraftStore.getState().setDraft(null));
  expect(useOrderDraftStore.getState().draft?.unsent).toHaveLength(1);
  await click("Approve removal");
  expect(mocks.post).toHaveBeenCalledWith({
    pos_profile: "Till",
    manager_pin_token: "manager-token",
  });
  expect(useOrderDraftStore.getState().draft).toBeNull();
});
it("preserves items on rejected or cancelled manager approval", async () => {
  await render();
  await draft();
  await act(async () => useOrderDraftStore.getState().setDraft(null));
  await click("Cancel removal");
  expect(useOrderDraftStore.getState().draft?.unsent).toHaveLength(1);
  mocks.post.mockResolvedValue({
    message: {
      ok: false,
      errors: [{ code: "PIN_TOKEN_INVALID", message: "Approval expired" }],
    },
  });
  await act(async () => useOrderDraftStore.getState().setDraft(null));
  await click("Approve removal");
  expect(useOrderDraftStore.getState().draft?.unsent).toHaveLength(1);
});

it("does not remove items if approval arrives after the user cancelled", async () => {
  let finish!: (value: unknown) => void;
  mocks.post.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await render();
  await draft();
  await act(async () => useOrderDraftStore.getState().setDraft(null));
  await click("Approve removal");
  await click("Cancel removal");
  await act(async () =>
    finish({ message: { ok: true, data: { approved: true } } })
  );
  expect(useOrderDraftStore.getState().draft?.unsent).toHaveLength(1);
});

it("does not revive a consumed PIN session when an older refresh finishes", async () => {
  vi.useFakeTimers();
  mocks.expires = 60;
  let finish!: (value: unknown) => void;
  mocks.refresh.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await render({ ...bootstrap, require_pin_before_every_sale: true });
  await click("Verify PIN");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(mocks.refresh).toHaveBeenCalledOnce();
  await act(async () => control.completed());
  await act(async () =>
    finish({
      message: {
        ok: true,
        data: {
          salesperson: "Waiter",
          display_name: "Waiter Name",
          token: "rotated",
          expires_in: 1200,
        },
      },
    })
  );
  expect(control.identity).toBeNull();
});
