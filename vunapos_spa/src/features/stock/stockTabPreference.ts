import { getPosPagePath } from "../../lib/stores/navigationStore";
import { entriesPath, stockPath, submittedEntriesPath, submittedRequestsPath } from "./navigation";

type Access = { canReceive: boolean; canViewEntries: boolean; canViewRequests: boolean };

function allowedList(path: string | null, access: Access) {
  switch (path) {
    case entriesPath:
    case submittedEntriesPath:
      return access.canViewEntries;
    case stockPath("requests"):
    case submittedRequestsPath:
      return access.canViewRequests;
    case stockPath("transfers"):
      return access.canReceive;
    default:
      return false;
  }
}

export function resolveStockPath(path: string, key: string, access: Access) {
  if (path !== getPosPagePath("End Transit")) return path;
  try {
    const saved = localStorage.getItem(key);
    if (saved && allowedList(saved, access)) return saved;
  } catch { /* Browser storage is optional. */ }
  return path;
}

export function rememberStockList(path: string, key: string, access: Access) {
  if (!allowedList(path, access)) return;
  try {
    localStorage.setItem(key, path);
  } catch { /* Browser storage is optional. */ }
}
