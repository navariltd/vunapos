export const DEFAULT_POS_TITLE = "VunaPOS";
export const DEFAULT_POS_LOGO = "/assets/vunapos/logo.png?v=orange";
const MAX_TITLE_LENGTH = 80;

export type PosBranding = {
  title: string;
  logo: string;
  favicon: string;
};

let cachedBranding: PosBranding | null = null;

function isSafeLocalUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
  );
}

function normalizeTitle(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_POS_TITLE;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TITLE_LENGTH) {
    return DEFAULT_POS_TITLE;
  }
  return trimmed;
}

export function readPosBranding(
  doc: Document | undefined = typeof document === "undefined"
    ? undefined
    : document,
): PosBranding {
  const defaults: PosBranding = {
    title: DEFAULT_POS_TITLE,
    logo: DEFAULT_POS_LOGO,
    favicon: DEFAULT_POS_LOGO,
  };

  const el = doc?.getElementById("vunapos-branding");
  const raw = el?.textContent?.trim();
  if (!raw) {
    return defaults;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return defaults;
    }
    const record = parsed as Record<string, unknown>;
    const title = normalizeTitle(record.title);
    const logo = isSafeLocalUrl(record.logo) ? record.logo : DEFAULT_POS_LOGO;
    const favicon = isSafeLocalUrl(record.favicon) ? record.favicon : logo;
    return { title, logo, favicon };
  } catch {
    return defaults;
  }
}

export function getPosBranding(): PosBranding {
  if (!cachedBranding) {
    cachedBranding = readPosBranding();
  }
  return cachedBranding;
}

export function resetPosBrandingForTests(): void {
  cachedBranding = null;
}

export function applyDocumentBranding(
  branding: PosBranding,
  doc: Document | undefined = typeof document === "undefined"
    ? undefined
    : document,
): void {
  if (!doc) {
    return;
  }
  doc.title = branding.title;

  const iconLinks = doc.querySelectorAll<HTMLLinkElement>(
    'link[rel="icon"], link[rel="apple-touch-icon"]',
  );
  iconLinks.forEach((link) => {
    link.setAttribute("href", branding.favicon);
    if (link.getAttribute("rel") === "icon") {
      link.removeAttribute("type");
    }
  });
}
