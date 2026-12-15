// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Till } from "./Till";

it("opens, resumes, browses and closes the server shift with the entered count", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const envelope = (data: unknown) => ({ message: { ok: true, data } });
  const mode = {
    mode_of_payment: "Cash",
    expected_amount: 1000,
    difference: 0,
  };
  let open = false;
  let opens = 0;
  let root = createRoot(host);
  const invoke = vi.fn(async (command, args) => {
    if (command === "sign_in") return;
    switch (args.method.split(".").pop()) {
      case "get_pos_profiles_for_user":
        return envelope([
          { name: "Pilot", currency: "KES", modes_of_payment: [mode] },
        ]);
      case "get_pos_session_status":
        return envelope({
          session: {
            ready: open,
            opening_entry: open ? "OPEN-1" : null,
            status: open ? "OPEN" : "OPENING_REQUIRED",
          },
        });
      case "create_opening_entry":
        expect(args.params.opening_balance).toEqual([
          { mode_of_payment: "Cash", opening_amount: 1000 },
        ]);
        opens++;
        open = true;
        return { message: { success: true } };
      case "search_items":
        return envelope([
          { item_code: "TEA", item_name: "Tea", rate: 25, stock_uom: "Unit", sales_uom: "Box" },
        ]);
      case "resolve_barcode":
        expect(args.params.pos_profile).toBe("Pilot");
        if (args.params.barcode === "UNKNOWN")
          return {
            message: { ok: false, errors: [{ message: "Unknown barcode" }] },
          };
        return envelope({
          item_code: "TEA",
          item_name: "Tea",
          rate: 25,
          uom: "Box",
        });
      case "get_preview":
        return envelope({
          opening_entry: "OPEN-1",
          invoice_count: 0,
          payments: [mode],
        });
      case "close_session":
        expect(args.params).toEqual({
          pos_profile: "Pilot",
          opening_entry: "OPEN-1",
          closing_balances: [{ mode_of_payment: "Cash", closing_amount: 1000 }],
        });
        open = false;
        return envelope({
          name: "CLOSE-1",
          status: "Submitted",
          payments: [mode],
        });
      default:
        throw new Error("Unexpected operation");
    }
  });
  window.__TAURI__ = {
    core: {
      invoke: invoke as NonNullable<Window["__TAURI__"]>["core"]["invoke"],
    },
  };
  async function submit() {
    await act(async () => {
      host
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
  }
  async function launch() {
    await act(async () => root.render(<Till />));
    await click("Access earlier pilot baskets");
    const address = host.querySelector<HTMLInputElement>("input[type=url]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(address, "https://pilot.example");
      address.dispatchEvent(new Event("input", { bubbles: true }));
    });
    host.querySelector<HTMLInputElement>("[name=user]")!.value = "cashier";
    host.querySelector<HTMLInputElement>("[name=password]")!.value = "test";
    await submit();
  }
  async function enter(selector: string, value: string) {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function click(label: string, parent: ParentNode = host) {
    const button = Array.from(parent.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label,
    );
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }
  try {
    await launch();
    await enter("input[type=number]", "1000");
    await click("Start shift");
    await act(async () => root.unmount());
    root = createRoot(host);
    await launch();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    expect(host.textContent).toContain("TEA · Box");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Add Tea"]')!.click(),
    );
    async function scan(barcode: string) {
      await enter("#item-search", barcode);
      await act(async () => {
        host
          .querySelector("#item-search")!
          .dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
          );
      });
    }
    await scan("TEA-001");
    await scan("UNKNOWN");
    expect(host.textContent).toContain("Unknown barcode");
    expect(
      host.querySelector<HTMLInputElement>('[aria-label="Tea quantity"]')!
        .value,
    ).toBe("2");
    await act(async () => root.unmount());
    root = createRoot(host);
    await launch();
    expect(
      host.querySelector<HTMLInputElement>('[aria-label="Tea quantity"]')!
        .value,
    ).toBe("2");
    expect(
      Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent === "Close shift",
      )?.disabled,
    ).toBe(true);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Increase Tea"]')!
        .click(),
    );
    expect(
      host.querySelector<HTMLInputElement>('[aria-label="Tea quantity"]')!
        .value,
    ).toBe("3");
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Remove Tea"]')!
        .click(),
    );
    expect(opens).toBe(1);
    await act(async () =>
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "Close shift")!
        .click(),
    );
    expect(host.querySelector('[aria-label="Cash counted amount"]')).toBeNull();
    await click("Close shift");
    await enter('[aria-label="Cash counted amount"]', "1000");
    await click("Close shift", host.querySelector("dialog")!);
    expect(host.textContent).toContain("CLOSE-1");
    expect(host.textContent).toContain("Cash variance: KES 0");
    expect(host.textContent).toContain("Start shift");
  } finally {
    await act(async () => root.unmount());
    delete window.__TAURI__;
    localStorage.clear();
  }
});


it("opens the selling workspace with the remembered site and no launcher password", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.setItem("till-site", "https://shop.example");
  const host = document.createElement("div");
  const root = createRoot(host);
  const invoke = vi.fn().mockResolvedValue(undefined);
  window.__TAURI__ = { core: { invoke } };
  try {
    await act(async () => root.render(<Till />));
    expect(host.querySelector("input[type=password]")).toBeNull();
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(invoke).toHaveBeenCalledWith("open_selling", { site: "https://shop.example" });
  } finally {
    await act(async () => root.unmount());
    localStorage.clear();
    delete window.__TAURI__;
  }
});
