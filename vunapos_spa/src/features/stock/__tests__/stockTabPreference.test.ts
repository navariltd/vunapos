// @vitest-environment jsdom
import { expect, it } from "vitest";
import { entriesPath, newRequestPath, stockPath, submittedEntriesPath, submittedRequestsPath } from "../navigation";
import { rememberStockList, resolveStockPath } from "../stockTabPreference";

const root = "/vunapos/stock-transfers";
const access = { canReceive: true, canViewEntries: true, canViewRequests: true };

it.each([entriesPath, submittedEntriesPath, stockPath("requests"), submittedRequestsPath, stockPath("transfers")])(
  "restores %s only on the Stock landing page and for the same scope", (list) => {
    rememberStockList(list, "P1", access);
    for (const direct of [stockPath("requests", "MR-1"), newRequestPath]) {
      expect(resolveStockPath(direct, "P1", access)).toBe(direct);
      rememberStockList(direct, "P1", access);
    }
    expect(resolveStockPath(root, "P1", access)).toBe(list);
    expect(resolveStockPath(root, "P2", access)).toBe(root);
    expect(resolveStockPath(root, "P1", { canReceive: false, canViewEntries: false, canViewRequests: false })).toBe(root);
  }
);
