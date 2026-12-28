// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ItemGroupSelector } from "../components/ItemGroupSelector";
import { HeaderModeSelector, WorkspaceHeaderMode } from "../../../components/layout/HeaderModeSelector";

let node: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); node = document.createElement("div"); document.body.append(node); root = createRoot(node); });
afterEach(async () => { await act(async () => root.unmount()); node.remove(); document.getElementById("workspace-header-mode")?.remove(); });
const options = [{ value: "Food", label: "Food" }, { value: "Drinks", label: "Drinks" }];
it("gives the desktop dropdown its own readable width without changing selection", async () => {
  const change = vi.fn();
  await act(async () => root.render(<ItemGroupSelector value="" options={options} onChange={change} />));
  const trigger = node.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')!;
  await act(async () => trigger.click());
  const search = node.querySelector<HTMLInputElement>('[aria-label="Search item groups"]')!;
  expect(search.parentElement?.parentElement?.style.width).toContain("320px");
  await act(async () => node.querySelector<HTMLButtonElement>('[role="option"][id$="-2"]')!.click());
  expect(change).toHaveBeenCalledWith("Drinks");
});
it("opens a searchable mobile sheet, selects a group and restores trigger focus", async () => {
  const change = vi.fn();
  await act(async () => root.render(<ItemGroupSelector value="" options={options} onChange={change} />));
  const trigger = node.querySelector<HTMLButtonElement>('[aria-label="Item groups: All Groups"]')!;
  await act(async () => trigger.click());
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector('[aria-label="Search item groups"]')).toBeTruthy();
  await act(async () => (Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(row => row.textContent === "Drinks")!).click());
  expect(change).toHaveBeenCalledWith("Drinks");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it("indicates the selected filter and clears it without changing the query", async () => {
  const change = vi.fn();
  await act(async () => root.render(<ItemGroupSelector value="Food" options={options} onChange={change} />));
  expect(node.querySelector('[aria-label="Item groups: Food"]')).toBeTruthy();
  await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="Clear item group: Food"]')!.click());
  expect(change).toHaveBeenCalledWith("");
});
it("uses the application header slot and disables service changes for locked visits", async () => {
  const target = document.createElement("span"); target.id = "workspace-header-mode"; document.body.append(target);
  const change = vi.fn();
  await act(async () => root.render(<WorkspaceHeaderMode><HeaderModeSelector label="Service mode" value="Dine In" options={[{ value: "Dine In", label: "Dine In" }, { value: "Takeaway", label: "Takeaway" }]} disabled onChange={change} /></WorkspaceHeaderMode>));
  expect(node.querySelector("select")).toBeNull();
  expect(target.querySelector("select")?.disabled).toBe(true);
  expect(target.querySelector("select")?.value).toBe("Dine In");
  expect(change).not.toHaveBeenCalled();
});
