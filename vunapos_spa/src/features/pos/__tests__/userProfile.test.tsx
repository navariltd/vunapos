// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { UserProfilePage } from "../components/UserProfilePage";
import type { BootstrapData } from "../types";
const setTheme = vi.hoisted(() => vi.fn());
vi.mock("../hooks/usePosSessionStatus", () => ({
  usePosSessionStatus: () => ({ session: { cashier_full_name: "QA Cashier" } }),
}));
vi.mock("../hooks/useThemeSync", () => ({
  useThemeSync: () => ({ setTheme }),
}));
vi.mock("../components/LogoutButton", () => ({
  LogoutButton: () => <button>Sign out</button>,
}));
it("keeps configuration readable and separates account actions from identity", async () => {
  const host = document.createElement("div"),
    root = createRoot(host);
  const close = vi.fn();
  const bootstrap = {
    current_user: "cashier@example.test",
    pos_profile: "Retail",
    warehouse: "A long warehouse name that must remain readable",
    company: "Company",
    default_customer: { customer_name: "Walk-in" },
  } as BootstrapData;
  await act(async () =>
    root.render(<UserProfilePage bootstrap={bootstrap} onCloseShift={close} />),
  );
  expect(host.querySelector("h2")?.textContent).toBe("QA Cashier");
  expect(host.textContent).not.toContain("VunaPOS cashier profile");
  expect(host.querySelector("#profile-configuration")?.textContent).toContain(bootstrap.warehouse);
  expect(host.querySelector("#profile-configuration")?.textContent).toContain("Walk-in");
  expect(host.querySelector("#profile-configuration")?.textContent).toContain("Workplace");
  expect(host.querySelector("#profile-configuration")?.textContent).toContain("Selling defaults");
  expect([...host.querySelectorAll("dt")].map(node=>node.textContent)).not.toContain("POS Profile");
  expect([...host.querySelectorAll("dt")].map(node=>node.textContent)).not.toContain("Company");
  expect([...host.querySelectorAll("dt")].filter(node=>node.textContent==="Default customer")).toHaveLength(1);
  const toggle = host.querySelector<HTMLButtonElement>('[aria-controls="profile-configuration"]')!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector("#profile-configuration")?.classList.contains("hidden")).toBe(true);
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(host.querySelector("#profile-configuration")?.classList.contains("hidden")).toBe(false);
  await act(async () => toggle.click());
  const buttons = [...host.querySelectorAll("button")];
  for (const label of ["Light", "Dark", "Auto"])
    await act(async () =>
      buttons.find((b) => b.textContent === label)!.click(),
    );
  expect(setTheme.mock.calls.map((c) => c[0])).toEqual([
    "light",
    "dark",
    "automatic",
  ]);
  await act(async () =>
    buttons.find((b) => b.textContent?.includes("Close shift"))!.click(),
  );
  expect(close).toHaveBeenCalledOnce();
  expect(
    buttons.find((b) => b.textContent === "Sign out")?.closest("section")
      ?.textContent,
  ).toContain("Account");
  await act(async () => root.unmount());
});
