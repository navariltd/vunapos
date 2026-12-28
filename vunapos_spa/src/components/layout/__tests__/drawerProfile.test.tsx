// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { NavigationMenu } from "../MobileNavigation";

it("uses the active POS profile as the drawer heading and responds to changes", async () => {
  vi.stubGlobal("matchMedia", () => ({addEventListener: vi.fn(), removeEventListener: vi.fn()}));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NavigationMenu posProfile="Ruiru Depot" mode="Retail" />));
    expect(host.querySelector("dialog strong")?.textContent).toBe("Ruiru Depot");
    await act(async () => root.render(<NavigationMenu posProfile="Cafe with a long profile name" mode="Restaurant" />));
    expect(host.querySelector("dialog strong")?.textContent).toBe("Cafe with a long profile name");
    await act(async () => root.render(<NavigationMenu mode="Retail" />));
    expect(host.querySelector("dialog strong")?.textContent).toBe("POS Profile");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
