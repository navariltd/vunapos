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
    await act(async () => root.render(<Header />));
    const link = node.querySelector('a[aria-label="Go to Desk"]');
    expect(link?.getAttribute("href")).toBe("/desk");
    expect(link?.querySelector("img")?.getAttribute("src")).toBe(
      "/assets/vunapos/logo.png?v=orange",
    );
    expect(
      node.querySelector('button[aria-label="Open user profile"]'),
    ).not.toBeNull();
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
