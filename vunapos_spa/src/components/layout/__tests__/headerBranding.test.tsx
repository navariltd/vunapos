// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_POS_LOGO, resetPosBrandingForTests } from "../../../lib/branding";
import { Header } from "../Header";

vi.mock("../../../features/pos/hooks/useThemeSync", () => ({
  useThemeSync: vi.fn(),
}));

afterEach(() => {
  document.getElementById("vunapos-branding")?.remove();
  resetPosBrandingForTests();
});

it("uses the orange app logo and links directly to Desk", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetPosBrandingForTests();
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  try {
    await act(async () => root.render(<Header orderType="Sales Invoice" onOrderTypeChange={vi.fn()} />));
    const link = node.querySelector('a[aria-label="Go to Desk"]');
    expect(link?.getAttribute("href")).toBe("/desk");
    expect(link?.classList.contains("hidden")).toBe(true);
    expect(link?.classList.contains("sm:flex")).toBe(true);
    expect(link?.querySelector("img")?.getAttribute("src")).toBe(
      "/assets/vunapos/logo.png?v=orange",
    );
    expect(
      node.querySelector('button[aria-label="Open user profile"]'),
    ).not.toBeNull();
    const profile = node.querySelector('button[aria-label="Open user profile"]')!;
    expect(profile.className).not.toContain("hidden");
    const order = node.querySelector('select[aria-label="Order type"]')!;
    expect(order.compareDocumentPosition(profile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(node.querySelector('[title="Held invoices"]')).toBeNull();
    const openHeld = vi.fn();
    await act(async () => root.render(<Header orderType="Sales Invoice" onOrderTypeChange={vi.fn()} heldCount={3} onOpenHeld={openHeld} />));
    const held = node.querySelector<HTMLButtonElement>('[aria-label="Held invoices: 3"]')!;
    expect(held.textContent).toBe("Held3");
    expect(held.compareDocumentPosition(node.querySelector('select[aria-label="Order type"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => held.click());
    expect(openHeld).toHaveBeenCalledOnce();
    await act(async () => root.render(<Header heldCount={20} onOpenHeld={openHeld} />));
    expect(node.querySelector('[title="Held invoices"]')?.textContent).toBe("Held20+");
    const changeType = vi.fn();
    await act(async () => root.render(<Header onOrderTypeChange={changeType} />));
    expect(node.querySelector('select[aria-label="Order type"]')).toBeNull();
    expect(node.querySelector('[aria-label="Open user profile"]')).not.toBeNull();
    await act(async () => root.render(<Header orderType="Sales Order" onOrderTypeChange={changeType} />));
    expect(node.querySelector<HTMLSelectElement>('select[aria-label="Order type"]')?.value).toBe("Sales Order");
    expect(changeType).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});

it("renders custom POS logo and title from injected branding and falls back on error", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const script = document.createElement("script");
  script.type = "application/json";
  script.id = "vunapos-branding";
  script.textContent = JSON.stringify({
    title: "Navari Cafe",
    logo: "/files/navari.png?v=abc",
    favicon: "/files/navari.png?v=abc",
  });
  document.head.append(script);
  resetPosBrandingForTests();

  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  try {
    await act(async () => root.render(<Header />));
    const img = node.querySelector('a[aria-label="Go to Desk"] img');
    expect(img?.getAttribute("src")).toBe("/files/navari.png?v=abc");
    expect(img?.getAttribute("alt")).toBe("Navari Cafe");

    await act(async () => {
      img?.dispatchEvent(new Event("error"));
    });
    expect(img?.getAttribute("src")).toBe(DEFAULT_POS_LOGO);
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
