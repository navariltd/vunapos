// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "../AppShell";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { useOverlayViewport } from "../../ui/useOverlayViewport";

vi.mock("../Header", () => ({ Header: () => <header>Header</header> }));
vi.mock("../Sidebar", () => ({ Sidebar: () => null, BottomNav: () => null }));
vi.mock("../MobileNavigation", () => ({ NavigationMenu: () => null }));
afterEach(() => vi.unstubAllGlobals());

it("scopes the shared restaurant palette without changing the retail shell", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<AppShell mode="Restaurant"><section>Orders</section></AppShell>));
    expect(host.querySelector("main")?.closest(".restaurant-theme")).not.toBeNull();
    await act(() => root.render(<AppShell mode="Retail"><section>Selling</section></AppShell>));
    expect(host.querySelector(".restaurant-theme")).toBeNull();
  } finally { await act(() => root.unmount()); host.remove(); }
});

it("constrains shared pages without adding a competing outer scroller", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<AppShell><section>Shared page</section></AppShell>));
    const main = host.querySelector("main")!;
    expect(main.className.split(" ")).toEqual(expect.arrayContaining(["flex", "flex-col", "min-h-0", "overflow-hidden"]));
  } finally { await act(() => root.unmount()); host.remove(); }
});

it("keeps long confirmation descriptions inside the scroll body", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<ConfirmDialog isOpen title="Confirm" description={"Long validation detail ".repeat(100)} onCancel={() => {}} onConfirm={() => {}} />));
    const description = host.querySelector("#confirm-dialog-description")!;
    expect(description.closest(".overflow-y-auto")).not.toBeNull();
    expect([...host.querySelectorAll("button")].find(button => button.textContent === "Confirm")?.closest(".overflow-y-auto")).toBeNull();
  } finally { await act(() => root.unmount()); host.remove(); }
});

it("tracks keyboard viewport changes and cleans up listeners", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const viewport = Object.assign(new EventTarget(), { height: 650, offsetTop: 0 });
  vi.stubGlobal("visualViewport", viewport);
  function Overlay() { const ref = useOverlayViewport(true); return <div ref={ref}>Dialog</div>; }
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<Overlay />));
    const panel = host.firstElementChild as HTMLElement;
    viewport.height = 320; viewport.offsetTop = 30;
    viewport.dispatchEvent(new Event("resize"));
    expect(panel.style.getPropertyValue("--overlay-height")).toBe("320px");
    expect(panel.style.getPropertyValue("--overlay-top")).toBe("30px");
    await act(() => root.unmount());
    viewport.height = 200; viewport.dispatchEvent(new Event("resize"));
    expect(panel.style.getPropertyValue("--overlay-height")).toBe("320px");
  } finally { host.remove(); }
});
