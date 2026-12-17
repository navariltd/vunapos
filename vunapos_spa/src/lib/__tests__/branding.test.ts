// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_POS_LOGO,
  DEFAULT_POS_TITLE,
  applyDocumentBranding,
  getPosBranding,
  readPosBranding,
  resetPosBrandingForTests,
} from "../branding";

function injectBrandingScript(text: string): HTMLScriptElement {
  const script = document.createElement("script");
  script.type = "application/json";
  script.id = "vunapos-branding";
  script.textContent = text;
  document.head.append(script);
  return script;
}

afterEach(() => {
  document.getElementById("vunapos-branding")?.remove();
  document
    .querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')
    .forEach((el) => el.remove());
  document.title = "";
  resetPosBrandingForTests();
});

describe("POS branding", () => {
  it("returns defaults when no branding script element exists", () => {
    expect(readPosBranding()).toEqual({
      title: DEFAULT_POS_TITLE,
      logo: DEFAULT_POS_LOGO,
      favicon: DEFAULT_POS_LOGO,
    });
  });

  it("returns defaults when template placeholder is unrendered", () => {
    injectBrandingScript("{{ vunapos_branding_json }}");
    expect(readPosBranding()).toEqual({
      title: DEFAULT_POS_TITLE,
      logo: DEFAULT_POS_LOGO,
      favicon: DEFAULT_POS_LOGO,
    });
  });

  it("reads valid custom branding from JSON script element", () => {
    injectBrandingScript(
      JSON.stringify({
        title: "Navari Cafe",
        logo: "/files/navari.png?v=1234",
        favicon: "/files/navari-fav.png?v=5678",
      }),
    );
    expect(getPosBranding()).toEqual({
      title: "Navari Cafe",
      logo: "/files/navari.png?v=1234",
      favicon: "/files/navari-fav.png?v=5678",
    });
  });

  it("rejects protocol-relative and javascript URLs and falls back safely", () => {
    injectBrandingScript(
      JSON.stringify({
        title: "Navari Cafe",
        logo: "//evil.com/x.png",
        favicon: "javascript:alert(1)",
      }),
    );
    expect(readPosBranding()).toEqual({
      title: "Navari Cafe",
      logo: DEFAULT_POS_LOGO,
      favicon: DEFAULT_POS_LOGO,
    });
  });

  it("falls back favicon to resolved custom logo when favicon is blank or unsafe", () => {
    injectBrandingScript(
      JSON.stringify({
        title: "Navari Cafe",
        logo: "/files/navari.png?v=abc",
        favicon: "https://evil.com/fav.png",
      }),
    );
    expect(readPosBranding()).toEqual({
      title: "Navari Cafe",
      logo: "/files/navari.png?v=abc",
      favicon: "/files/navari.png?v=abc",
    });
  });

  it("applies title and updates icon and apple-touch-icon links", () => {
    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.type = "image/png";
    icon.href = DEFAULT_POS_LOGO;
    const apple = document.createElement("link");
    apple.rel = "apple-touch-icon";
    apple.href = DEFAULT_POS_LOGO;
    document.head.append(icon, apple);

    applyDocumentBranding({
      title: "Navari Cafe",
      logo: "/files/navari.png?v=1",
      favicon: "/files/navari-fav.webp?v=2",
    });

    expect(document.title).toBe("Navari Cafe");
    expect(icon.getAttribute("href")).toBe("/files/navari-fav.webp?v=2");
    expect(icon.hasAttribute("type")).toBe(false);
    expect(apple.getAttribute("href")).toBe("/files/navari-fav.webp?v=2");
  });
});
