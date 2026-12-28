// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerSelector } from "../components/CustomerSelector";

const state = vi.hoisted(() => ({
  error: undefined as string | undefined,
  retry: vi.fn(),
}));
vi.mock("../hooks/useCustomerSearch", () => ({
  useCustomerSearch: () => ({
    customers: state.error
      ? []
      : [{ customer: "C-1", customer_name: "Acme", mobile_no: "0700000000" }],
    isLoading: false,
    error: state.error,
    search: state.retry,
  }),
}));
vi.mock("../components/CustomerCreateSheet", () => ({
  CustomerCreateSheet: () => null,
}));

describe("shared customer selector", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onSelect = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    state.error = undefined;
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root.render(<CustomerSelector allowCreate={false} onSelect={onSelect} />),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  function input() {
    return container.querySelector<HTMLInputElement>('[role="combobox"]')!;
  }
  function key(value: string) {
    act(() =>
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: value, bubbles: true }),
      ),
    );
  }

  it("uses a single input and supports keyboard selection without changing the customer on open", () => {
    act(() => input().focus());
    expect(container.querySelectorAll("input")).toHaveLength(1);
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(onSelect).not.toHaveBeenCalled();
    key("ArrowDown");
    key("Enter");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "C-1" }),
    );
    expect(input().getAttribute("aria-expanded")).toBe("false");
  });
  it("dismisses with Escape or an outside tap without choosing a result", () => {
    act(() => input().focus());
    key("Escape");
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    act(() => input().click());
    act(() =>
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    );
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("shows retry rather than a misleading empty result on search failure", () => {
    state.error = "Connection unavailable";
    act(() => input().focus());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Connection unavailable",
    );
    expect(container.textContent).not.toContain("No customers found");
    act(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Retry")!
        .click(),
    );
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("retains desktop upward placement when there is too little room below", () => {
    vi.stubGlobal("innerWidth", 1024);
    vi.stubGlobal("innerHeight", 300);
    vi.spyOn(container.firstElementChild!, "getBoundingClientRect").mockReturnValue({ top: 200, bottom: 244 } as DOMRect);
    act(() => input().focus());
    const popover = container.querySelector('[role="listbox"]')!.parentElement!;
    expect(popover.className).toContain("bottom-full");
    expect(popover.style.maxHeight).toBe("184px");
  });

  it("scrolls the search field up on phones and keeps results below it", () => {
    vi.stubGlobal("innerWidth", 360);
    vi.stubGlobal("innerHeight", 300);
    container.style.overflowY = "auto";
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({ top: 48, bottom: 300 } as DOMRect);
    vi.spyOn(container.firstElementChild!, "getBoundingClientRect").mockImplementation(() => ({ top: 200 - container.scrollTop, bottom: 244 - container.scrollTop } as DOMRect));
    act(() => input().focus());
    expect(container.scrollTop).toBe(136);
    const popover = container.querySelector('[role="listbox"]')!.parentElement!;
    expect(popover.className).toContain("top-full");
    expect(popover.style.maxHeight).toBe("176px");
  });
});
